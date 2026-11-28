import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SNAPSHOTS } from '../demo/data/snapshots.js';
import { parseFeed } from '../extension/lib/feed.js';
import { assessAll } from '../extension/lib/health.js';
import { trimFeedXml } from '../scripts/snapshot-feeds.mjs';

const parsed = SNAPSHOTS.feeds.map((s) => ({ s, feed: parseFeed(s.xml, s.url) }));

test('every snapshot parses and has dated articles', () => {
  assert.deepEqual(SNAPSHOTS.feeds.map((s) => s.id), ['bbc', 'verge', 'wbw']);
  for (const { s, feed } of parsed) {
    assert.ok(feed.items.length > 0, s.name);
    assert.ok(feed.items.every((i) => typeof i.date === 'number'), `${s.name} has an undated item`);
  }
});

test('snapshots are judged as of capture time, so they do not age into "dead" on the page', () => {
  for (const { s, feed } of parsed) {
    const all = assessAll(feed, s.fetchedAt);
    assert.notEqual(all.byKind[s.kind].verdict, 'poor', `${s.name} as ${s.kind}: ${all.byKind[s.kind].summary}`);
  }
});

test('merged timeline is strictly newest-first and mixes feeds by time, across date formats', () => {
  const bbc = parsed[0].feed, verge = parsed[1].feed;
  // the two feeds write dates differently (RFC 822 vs ISO with offsets)
  assert.match(bbc.items[0].dateRaw, /GMT$/);
  assert.match(verge.items[0].dateRaw, /[+-]\d\d:\d\d$|Z$/);
  const rows = [...bbc.items.map((i) => ({ ...i, f: 'bbc' })), ...verge.items.map((i) => ({ ...i, f: 'verge' }))];
  rows.sort((a, b) => (b.date ?? -Infinity) - (a.date ?? -Infinity));
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].date >= rows[i].date, 'not newest-first');
  const first10 = new Set(rows.slice(0, 10).map((r) => r.f));
  assert.equal(first10.size, 2, 'feeds are grouped instead of interleaved');
  // and the raw-text sort would have been wrong
  const byText = [...rows].sort((a, b) => (a.dateRaw < b.dateRaw ? 1 : -1)).map((r) => r.title).join();
  assert.notEqual(byText, rows.map((r) => r.title).join());
});

test('trimFeedXml keeps header, N items and footer; stays parseable', () => {
  const xml = `<rss><channel><title>T</title>${'<item><title>x</title><pubDate>Tue, 03 Mar 2026 10:00:00 GMT</pubDate></item>'.repeat(50)}</channel></rss>`;
  const t = trimFeedXml(xml, 20);
  assert.equal(parseFeed(t).items.length, 20);
  assert.equal(parseFeed(t).title, 'T');
});

test('demo page order: problem, checker, dead, two ways, video, install', async () => {
  const html = await readFile(new URL('../demo/index.html', import.meta.url), 'utf8');
  const ids = ['id="problem"', 'id="checker"', 'id="dead"', 'id="two-ways"', 'id="video"', 'id="install"'].map((s) => html.indexOf(s));
  assert.ok(ids.every((i) => i > -1));
  assert.deepEqual([...ids].sort((a, b) => a - b), ids);
  // nothing video- or install-shaped before the checker
  const before = html.slice(0, ids[1]);
  assert.ok(!/<video|download|Load unpacked/i.test(before));
  assert.match(html, /Paste any feed\. Get a health score in 5 seconds\./);
  assert.match(html, /Feed Resurrection brings them back\./);
  assert.match(html, /Illustrative mock-up/);
  assert.match(html, /demo-video\.mp4/);
  assert.match(html, /The extension fetches feeds directly from source — no proxy, no server, no tracking\./);
});

test('cut features are absent everywhere in the product', async () => {
  const { readdir } = await import('node:fs/promises');
  const walk = async (d) => (await Promise.all((await readdir(d, { withFileTypes: true })).map((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`])))).flat();
  const root = new URL('..', import.meta.url).pathname;
  const files = [...(await walk(`${root}extension`)), ...(await walk(`${root}demo`))].filter((f) => /\.(js|html|css|vtt|json)$/.test(f) && !f.endsWith('snapshots.js'));
  for (const f of files) {
    const text = await readFile(f, 'utf8');
    assert.ok(!/duplicate|coming soon|ad detection|read[- ]rate/i.test(text), `${f} mentions a cut feature`);
  }
});

test('no <video> element ships in the page; it is only added by script when the file exists', async () => {
  const html = await readFile(new URL('../demo/index.html', import.meta.url), 'utf8');
  const js = await readFile(new URL('../demo/demo.js', import.meta.url), 'utf8');
  assert.ok(!/<video/i.test(html), 'static <video> would show "Unable to play media" when the file is missing');
  assert.match(html, /id="video-fallback"[^>]*>/);
  assert.ok(!/id="video-fallback"[^>]*hidden/.test(html), 'fallback list must be visible by default');
  assert.match(js, /method: 'HEAD'/);
  assert.match(js, /createElement|el\('video'/);
});

test('repo root index.html sends visitors to demo/', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /http-equiv="refresh" content="0; url=demo\/"/);
  assert.match(html, /location\.replace\('demo\/'/);
  assert.match(html, /<a href="demo\/">/);
});
