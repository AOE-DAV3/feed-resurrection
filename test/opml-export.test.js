import test from 'node:test';
import assert from 'node:assert/strict';
import { exportOpml, importOpml, opmlFileName, FR_NS } from '../extension/lib/opml.js';
import { parseXml, child, children } from '../extension/lib/xml.js';
import { fakeSyncArea, makeDevice, as } from './helpers/fake-chrome.js';
import * as store from '../extension/lib/store.js';

const NOW = Date.UTC(2026, 10, 29, 9, 30);

test('export is valid OPML 2.0: head with title and date, body outlines with the standard attributes', () => {
  const xml = exportOpml([{ url: 'https://a.example/feed', title: 'A', folder: '', kind: 'news', siteUrl: 'https://a.example/' }], { now: NOW });
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  const opml = child(parseXml(xml), 'opml');
  assert.equal(opml.attrs.version, '2.0');
  assert.equal(opml.attrs['xmlns:fr'], FR_NS);
  const head = child(opml, 'head');
  assert.equal(child(head, 'title').text, 'Feed Resurrection subscriptions');
  assert.equal(child(head, 'datecreated').text, 'Sun, 29 Nov 2026 09:30:00 GMT');
  const [o] = children(child(opml, 'body'), 'outline');
  assert.deepEqual(o.attrs, { type: 'rss', text: 'A', title: 'A', xmlurl: 'https://a.example/feed', htmlurl: 'https://a.example/', 'fr:kind': 'news' });
});

test('export then import keeps every feed, title, folder and kind', () => {
  const feeds = [
    { url: 'https://n.example/rss', title: 'News One', folder: 'Daily', kind: 'news' },
    { url: 'https://p.example/pod', title: 'A Podcast', folder: 'Daily', kind: 'podcast' },
    { url: 'https://b.example/feed', title: 'Blog & "quotes" <tags>', folder: '', kind: 'blog' },
    { url: 'https://l.example/feed', title: 'Letter', folder: 'R&D', kind: 'newsletter' },
  ];
  const back = importOpml(exportOpml(feeds, { now: NOW }));
  const key = (f) => f.url;
  assert.deepEqual([...back].sort((a, b) => key(a).localeCompare(key(b))), [...feeds].sort((a, b) => key(a).localeCompare(key(b))));
});

test('export survives hostile titles: control characters are dropped, newlines kept as character references', () => {
  const xml = exportOpml([{ url: 'https://x.example/f?a=1&b=2', title: 'Bad\u0000\u0007 title\nwith line', folder: 'F\u001b', kind: 'blog' }], { now: NOW });
  assert.ok(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(xml), 'XML 1.0 forbids these characters');
  const [f] = importOpml(xml);
  assert.equal(f.title, 'Bad title\nwith line');
  assert.equal(f.url, 'https://x.example/f?a=1&b=2');
  assert.equal(f.folder, 'F');
});

test('an unknown or missing kind is left out rather than guessed', () => {
  const xml = exportOpml([{ url: 'https://u.example/f', title: 'U', folder: '', kind: 'zine' }], { now: NOW });
  assert.ok(!xml.includes('fr:kind'));
  assert.deepEqual(importOpml(xml), [{ url: 'https://u.example/f', title: 'U', folder: '' }]);
  const foreign = '<opml version="2.0"><body><outline text="F" xmlUrl="https://f.example/feed" fr:kind="banana"/></body></opml>';
  assert.equal(importOpml(foreign)[0].kind, undefined);
});

test('the file name carries the date', () => {
  assert.equal(opmlFileName(NOW), 'feed-resurrection-2026-11-29.opml');
});

test('moving computers: export from one, import into a fresh one, nothing lost', async () => {
  let xml;
  const a = makeDevice(fakeSyncArea());
  await as(a, async () => {
    await store.addFeed({ url: 'https://one.example/feed', title: 'One', kind: 'news', folder: 'Morning', siteUrl: 'https://one.example/' });
    await store.addFeed({ url: 'https://two.example/feed', title: 'Two', kind: 'podcast', folder: '' });
    await store.addFeed({ url: 'https://three.example/feed', title: 'Three', kind: 'newsletter', folder: 'Morning' });
    xml = exportOpml(await store.listFeeds(), { now: NOW });
  });
  const b = makeDevice(fakeSyncArea());
  await as(b, async () => {
    const r = await store.subscribeAll(importOpml(xml), (f) => f.kind || 'blog');
    assert.deepEqual(r, { added: 3, existing: 0 });
    const row = (f) => [f.url, f.title, f.kind, f.folder];
    assert.deepEqual((await store.listFeeds()).map(row), [
      ['https://one.example/feed', 'One', 'news', 'Morning'],
      ['https://three.example/feed', 'Three', 'newsletter', 'Morning'],
      ['https://two.example/feed', 'Two', 'podcast', ''],
    ]);
  });
});

test('one click from the reader and from settings, sharing one export flow', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(await read('extension/reader/reader.html'), /<button id="export-opml" type="button"[^>]*>Export feeds \(OPML\)<\/button>/);
  assert.match(await read('extension/reader/reader.js'), /exportSubscriptions\(\)/);
  assert.match(await read('extension/options/options.js'), /exportSubscriptions\(\)/);
  assert.match(await read('extension/options/options.js'), /f\.kind \|\| guessKind/);
  const flow = await read('extension/lib/exportflow.js');
  assert.match(flow, /You have no feeds to export yet/);
});

test('exporting with no feeds says so and saves no empty file', async () => {
  const { exportSubscriptions } = await import('../extension/lib/exportflow.js');
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    let clicked = 0;
    globalThis.document = { createElement: () => ({ click: () => clicked++, remove() {} }), body: { append() {} } };
    try {
      const r = await exportSubscriptions(NOW);
      assert.deepEqual(r, { count: 0, message: 'You have no feeds to export yet.' });
      assert.equal(clicked, 0);
    } finally {
      delete globalThis.document;
    }
  });
});
