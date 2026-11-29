import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed } from '../extension/lib/feed.js';
import { assessAll, DAY } from '../extension/lib/health.js';
import { importOpml, exportOpml } from '../extension/lib/opml.js';
import { generateKeyBytes, shortHash } from '../extension/lib/crypto.js';
import { writeSync, readSync, emptyState } from '../extension/lib/sync.js';
import { fakeSyncArea, makeDevice, as } from './helpers/fake-chrome.js';
import * as store from '../extension/lib/store.js';
import * as syncer from '../extension/lib/syncer.js';
import { refreshFeed } from '../extension/lib/refresh.js';
import { fetchFeed } from '../extension/lib/fetcher.js';

const NOW = Date.UTC(2026, 10, 28, 12);

// ============================================================================================
// Malformed feeds
// ============================================================================================

test('malformed: not XML at all, HTML pages, JSON and empty input are refused with a plain reason', () => {
  for (const junk of ['', '   ', 'hello world', '{"items": []}', '<html><head><title>x</title></head><body><p>hi</p></body></html>', '<?xml version="1.0"?><note>hi</note>']) {
    assert.throws(() => parseFeed(junk), /Not a feed/, JSON.stringify(junk.slice(0, 20)));
  }
});

test('malformed: unclosed tags, stray closers and truncated files still yield the items that are there', () => {
  const truncated = `<rss><channel><title>Cut</title>
    <item><title>One</title><link>https://x.example/1</link><pubDate>Tue, 03 Mar 2026 10:00:00 GMT</pubDate></item>
    <item><title>Two</title><link>https://x.example/2</link><pubDate>Tue, 03 Mar 2026 11:00:00 GMT`;
  const f = parseFeed(truncated);
  assert.equal(f.title, 'Cut');
  assert.equal(f.items.length, 2);
  assert.equal(f.items[0].title, 'One');

  const stray = `<rss><channel><title>S</title></b></i><item><title>Ok</title><description><p>unclosed <b>bold</description></item></channel></rss>`;
  const s = parseFeed(stray);
  assert.equal(s.items.length, 1);
  assert.equal(s.items[0].title, 'Ok');
});

test('malformed: missing dates, garbage dates and missing titles never crash, sort or score', () => {
  const xml = `<rss><channel><title>Messy</title>
    <item><link>https://m.example/no-title</link><pubDate>Tue, 03 Mar 2026 10:00:00 GMT</pubDate></item>
    <item><title>No date</title><link>https://m.example/no-date</link></item>
    <item><title>Bad date</title><pubDate>sometime last week</pubDate></item>
    <item><title></title><description>empty title</description><pubDate>2026-03-04T00:00:00Z</pubDate></item>
    <item><title>Year zero</title><pubDate>Mon, 01 Jan 0001 00:00:00 GMT</pubDate></item>
  </channel></rss>`;
  const f = parseFeed(xml);
  assert.equal(f.items.length, 5);
  assert.equal(f.items[0].title, '(untitled)');
  assert.equal(f.items[3].title, '(untitled)');
  assert.equal(f.items[1].date, null);
  assert.equal(f.items[2].date, null);
  assert.equal(f.items[4].date, null, 'an implausible year must not count as a real date');
  // every item still has some identity, so it can be saved and marked read
  assert.ok(f.items.every((i) => i.id && i.id.length > 0));
  assert.equal(new Set(f.items.map((i) => i.id)).size, 5, 'ids collide');
  // undated items sort last, and scoring uses only the real dates
  const sorted = [...f.items].sort((a, b) => (b.date ?? -Infinity) - (a.date ?? -Infinity));
  assert.deepEqual(sorted.slice(0, 2).map((i) => i.date), [Date.UTC(2026, 2, 4), Date.UTC(2026, 2, 3, 10)]);
  const all = assessAll(f, Date.UTC(2026, 2, 5));
  assert.equal(all.measure.days, 1);
  assert.equal(all.byKind.blog.verdict, 'healthy');
});

test('malformed: a feed with no dates anywhere gets a verdict and an honest freshness line', () => {
  const f = parseFeed('<rss><channel><title>T</title><item><title>a</title></item><item><title>b</title></item></channel></rss>');
  const all = assessAll(f, NOW);
  assert.match(all.byKind.blog.freshness, /doesn't date its posts/);
  assert.equal(typeof all.byKind.blog.score, 'number');
});

test('malformed: an empty feed is judged dead, not "not enough data"', () => {
  const all = assessAll(parseFeed('<rss><channel><title>Empty</title></channel></rss>'), NOW);
  assert.equal(all.byKind.news.alive.state, 'dead');
  assert.match(all.byKind.news.summary, /no posts/);
  assert.ok(!/not enough/i.test(all.byKind.news.summary));
});

test('malformed: entities, BOM, CDATA with markup, odd namespaces and uppercase tags', () => {
  const xml = `\uFEFF<?xml version="1.0"?><RSS version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><CHANNEL><TITLE>Caf&#233; &amp; Co &mdash;</TITLE>
    <ITEM><TITLE>Fish &amp; chips &#x2603;</TITLE><dc:date>2026-03-03T10:00:00Z</dc:date>
    <DESCRIPTION><![CDATA[<p>Hello <b>world</b> ]] not the end</p>]]></DESCRIPTION></ITEM></CHANNEL></RSS>`;
  const f = parseFeed(xml);
  assert.equal(f.title, 'Café & Co &mdash;'); // unknown named entity left as written, not dropped
  assert.equal(f.items[0].title, 'Fish & chips ☃');
  assert.equal(f.items[0].date, Date.UTC(2026, 2, 3, 10));
  assert.equal(f.items[0].html, '<p>Hello <b>world</b> ]] not the end</p>');
});

test('malformed: relative and missing links resolve against the feed address or stay empty', () => {
  const f = parseFeed('<rss><channel><title>R</title><item><title>a</title><link>/posts/a</link></item><item><title>b</title></item></channel></rss>', 'https://r.example/blog/feed.xml');
  assert.equal(f.items[0].link, 'https://r.example/posts/a');
  assert.equal(f.items[1].link, '');
});

test('malformed: an HTML page that advertises its feed is followed once; one that does not is refused plainly', async () => {
  const page = '<!doctype html><html><head><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head><body>blog</body></html>';
  const feed = '<rss><channel><title>Found</title><item><title>x</title></item></channel></rss>';
  const seen = [];
  globalThis.fetch = async (url) => { seen.push(url); return { ok: true, status: 200, url, text: async () => (url.endsWith('/feed.xml') ? feed : page) }; };
  const r = await fetchFeed('https://site.example/');
  assert.equal(r.feed.title, 'Found');
  assert.equal(r.url, 'https://site.example/feed.xml');
  assert.deepEqual(seen, ['https://site.example/', 'https://site.example/feed.xml']);

  globalThis.fetch = async (url) => ({ ok: true, status: 200, url, text: async () => '<!doctype html><html><body>no feed here</body></html>' });
  await assert.rejects(() => fetchFeed('https://plain.example/'), /a web page, not a feed.*link marked RSS/);
});

// ============================================================================================
// A very large feed
// ============================================================================================

function bigFeed(n, { perDay = 50 } = {}) {
  const items = [];
  for (let i = 0; i < n; i++) {
    const t = new Date(NOW - (i * DAY) / perDay).toUTCString();
    items.push(`<item><title>Story ${i}</title><guid>big-${i}</guid><link>https://big.example/${i}</link><pubDate>${t}</pubDate><description>&lt;p&gt;${'word '.repeat(60)}&lt;/p&gt;&lt;img src="https://t.example/p.gif" width="1" height="1"&gt;</description></item>`);
  }
  return `<rss><channel><title>Big</title>${items.join('\n')}</channel></rss>`;
}

test('large feed: 2,000 items (~1 MB) parse and score in well under the 5-second budget', () => {
  const xml = bigFeed(2000);
  assert.ok(xml.length > 900000, `${xml.length} bytes`);
  const t0 = performance.now();
  const f = parseFeed(xml);
  const all = assessAll(f, NOW);
  const ms = performance.now() - t0;
  assert.equal(f.items.length, 2000);
  assert.ok(ms < 2000, `took ${Math.round(ms)} ms`);
  assert.equal(all.measure.pixels, 2000);
  assert.ok(Math.abs(all.measure.perDay - 50) < 1, `perDay ${all.measure.perDay}`);
  assert.equal(all.byKind.news.heavy, false); // 50/day is the news line, not over it
  assert.equal(all.byKind.blog.heavy, true);
});

test('large feed: a 600-item feed is kept whole; 1,200 keeps the newest 1,000 plus anything starred', async () => {
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    const url = 'https://big.example/feed';
    await store.addFeed({ url, title: 'Big', kind: 'news' });
    const f = parseFeed(bigFeed(1200));
    await store.saveArticles(url, 'Big', f.items.slice(600)); // the 600 oldest first
    assert.equal((await store.listArticles({ feed: url, limit: 100000 })).length, 600, 'a 600-item feed must be kept whole');
    const oldest = (await store.listArticles({ feed: url, limit: 100000 })).at(-1);
    await store.setStar(oldest.id, true);
    await store.saveArticles(url, 'Big', f.items.slice(0, 600)); // then 600 newer
    const kept = await store.listArticles({ feed: url, limit: 100000 });
    assert.equal(kept.length, 1001);
    assert.equal(kept[0].title, 'Story 0');
    assert.ok(kept.some((a) => a.id === oldest.id && a.starred), 'a starred article was deleted to save space');
    // the deleted ones are gone from every store, so they can't turn up in a search
    assert.equal((await store.searchArticles('"story 1100"')).total, 0);
    assert.equal((await store.searchArticles('"story 999"')).total, 1);
  });
});

test('large feed: a 9 MB response is refused with a plain reason instead of hanging the reader', async () => {
  globalThis.fetch = async (url) => ({ ok: true, status: 200, url, text: async () => 'x'.repeat(9 * 1024 * 1024) });
  await assert.rejects(() => fetchFeed('https://huge.example/feed'), /larger than 8 MB/);
});

// ============================================================================================
// OPML import: duplicates and bad URLs
// ============================================================================================

test('OPML: duplicates across folders, whitespace, and case-only host differences import once', () => {
  const opml = `<opml version="2.0"><body>
    <outline text="Tech"><outline text="A" xmlUrl="https://a.example/feed"/></outline>
    <outline text="News"><outline text="A again" xmlUrl="  https://a.example/feed  "/></outline>
    <outline text="A upper" xmlUrl="https://A.EXAMPLE/feed"/>
    <outline text="B" xmlUrl="https://b.example/feed"/>
    <outline text="B with fragment" xmlUrl="https://b.example/feed#top"/>
  </body></opml>`;
  const out = importOpml(opml);
  assert.deepEqual(out.map((f) => [f.url, f.folder]), [['https://a.example/feed', 'Tech'], ['https://b.example/feed', '']]);
});

test('OPML: bad URLs are skipped and counted, never imported', () => {
  const opml = `<opml version="1.0"><body>
    <outline text="js" xmlUrl="javascript:alert(1)"/>
    <outline text="data" xmlUrl="data:text/xml,&lt;rss/&gt;"/>
    <outline text="file" xmlUrl="file:///etc/passwd"/>
    <outline text="relative" xmlUrl="/feed.xml"/>
    <outline text="spaces" xmlUrl="not a url at all"/>
    <outline text="empty" xmlUrl=""/>
    <outline text="host-less" xmlUrl="https://"/>
    <outline text="good" xmlUrl="http://ok.example/rss"/>
  </body></opml>`;
  const out = importOpml(opml, { report: true });
  assert.deepEqual(out.feeds.map((f) => f.url), ['http://ok.example/rss']);
  assert.equal(out.skipped, 6); // the empty one is a folder-like outline, not a bad feed
});

test('OPML: export then import round-trips awkward titles and folders exactly', () => {
  const feeds = [
    { url: 'https://q.example/feed?a=1&b=2', title: '<Tags> & "quotes" \'apostrophes\'', folder: 'R&D <lab>' },
    { url: 'https://u.example/feed', title: 'Ünïcødé ✓', folder: '' },
  ];
  assert.deepEqual(importOpml(exportOpml(feeds)), feeds);
});

test('OPML: subscribing from an import skips feeds the user already has', async () => {
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    await store.addFeed({ url: 'https://a.example/feed', title: 'Mine', kind: 'news', folder: 'Keep' });
    const r = await store.subscribeAll(importOpml('<opml><body><outline text="A" xmlUrl="https://a.example/feed"/><outline text="C" xmlUrl="https://c.example/feed"/></body></opml>'));
    assert.deepEqual(r, { added: 1, existing: 1 });
    const feeds = await store.listFeeds();
    assert.equal(feeds.length, 2);
    assert.equal(feeds.find((f) => f.url === 'https://a.example/feed').folder, 'Keep', 'import overwrote the user\'s own settings');
  });
});

// ============================================================================================
// Sync quota exhaustion
// ============================================================================================

async function stateWith(feeds, marks) {
  const s = emptyState();
  s.updated = 1;
  for (let i = 0; i < feeds; i++) s.feeds.push({ url: `https://f${i}.example/feed`, title: `F${i}`, kind: 'blog', folder: '' });
  for (let i = 0; i < marks; i++) s.marks.push([await shortHash(`m${i}`), i % 3 ? 1 : 0, 29000000 + i]);
  return s;
}

test('quota: when Chrome refuses every write, the failure is loud and the last good copy survives', async () => {
  const key = generateKeyBytes();
  const area = fakeSyncArea();
  assert.equal((await writeSync(area, await stateWith(10, 100), key)).ok, true);
  const good = structuredClone(area.data);
  // from now on Chrome rejects every write as over quota
  const realSet = area.set.bind(area);
  let attempts = 0;
  area.set = async (items) => {
    if (Object.keys(items).some((k) => !(k in good) || items[k] !== good[k])) { attempts++; throw new Error('QUOTA_BYTES quota exceeded'); }
    return realSet(items); // restoring the previous copy is allowed
  };
  const r = await writeSync(area, await stateWith(12, 200), key);
  assert.equal(r.ok, false);
  assert.match(r.message, /Sync failed/);
  assert.match(r.message, /safe on this device/);
  for (const k of Object.keys(good)) assert.equal(area.data[k], good[k], 'the last synced copy was damaged');
  assert.equal((await readSync(area, key)).feeds.length, 10);
  assert.ok(attempts > 1, 'it should try to shrink and retry before giving up');
});

test('quota: shrinking keeps every feed and drops only the oldest marks, newest-first survival', async () => {
  const key = generateKeyBytes();
  const area = fakeSyncArea();
  const s = await stateWith(60, 20000);
  const r = await writeSync(area, s, key);
  assert.equal(r.ok, true);
  assert.ok(r.droppedMarks > 0 && r.droppedMarks < 20000, `dropped ${r.droppedMarks}`);
  const back = await readSync(area, key);
  assert.equal(back.feeds.length, 60);
  assert.deepEqual(back.marks.at(-1), s.marks.at(-1));
  assert.deepEqual(back.marks[0], s.marks[r.droppedMarks]);
});

test('quota: the shrink is reported to the user in the settings status, not hidden', async () => {
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    for (let i = 0; i < 30; i++) await store.addFeed({ url: `https://f${i}.example/feed`, title: `F${i}`, kind: 'blog' });
    const items = [];
    for (let i = 0; i < 300; i++) items.push({ id: `x${i}`, title: `t${i}`, date: NOW - i * 60000, html: '' });
    for (let f = 0; f < 30; f++) await store.saveArticles(`https://f${f}.example/feed`, `F${f}`, items);
    await store.markAllRead((await store.listArticles({ limit: 100000 })).map((a) => a.id));
    // Chrome reports the store full sooner than our own budget expects (here: a 30 KB quota)
    chrome.storage.sync = fakeSyncArea({ quota: 30000 });
    const r = await syncer.pushNow();
    assert.equal(r.ok, true, r.message);
    const status = await syncer.getStatus();
    assert.match(status.message, /nearly full/);
    assert.match(status.message, /feed list is intact/);
    assert.ok(status.droppedMarks > 0);
    // and locally nothing was lost
    assert.equal((await store.listArticles({ unread: true, limit: 100000 })).length, 0);
  });
});

test('quota: a feed list too big for sync is refused, nothing is half-written, and local feeds are untouched', async () => {
  const key = generateKeyBytes();
  const area = fakeSyncArea();
  const s = emptyState();
  // random hex does not compress, so this really is too big (about 2,000 x 140 bytes)
  const hex = (n) => Buffer.from(crypto.getRandomValues(new Uint8Array(n))).toString('hex');
  for (let i = 0; i < 2000; i++) s.feeds.push({ url: `https://${hex(24)}.example/${hex(12)}`, title: hex(16), kind: 'blog', folder: '' });
  const r = await writeSync(area, s, key);
  assert.equal(r.ok, false);
  assert.match(r.message, /too large/);
  assert.deepEqual(area.data, {});
  assert.equal(s.feeds.length, 2000);
});

// ============================================================================================
// Offline reading
// ============================================================================================

test('offline: an article fetched yesterday is still there, readable, searchable and markable with no network', async () => {
  const dev = makeDevice(fakeSyncArea());
  const url = 'https://yesterday.example/feed';
  await as(dev, async () => {
    // yesterday, online
    globalThis.fetch = async (u) => ({ ok: true, status: 200, url: u, text: async () => `<rss><channel><title>Yesterday</title><item><title>Saved for the train</title><guid>y1</guid><link>https://yesterday.example/1</link><pubDate>${new Date(Date.now() - DAY).toUTCString()}</pubDate><description>&lt;p&gt;The full &lt;b&gt;body&lt;/b&gt; of the article.&lt;/p&gt;</description></item></channel></rss>` });
    await store.addFeed({ url, title: 'Yesterday', kind: 'blog' });
    await refreshFeed((await store.listFeeds())[0]);

    // today, offline: every fetch fails the way Chrome fails it
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    const r = await refreshFeed((await store.listFeeds())[0]);
    assert.match(r.error, /Couldn't reach that site/);

    const [a] = await store.listArticles();
    assert.equal(a.title, 'Saved for the train');
    // the reader reads the body when the article is opened; it comes from disk, not the network
    assert.equal((await store.getArticle(a.id)).html, '<p>The full <b>body</b> of the article.</p>');
    assert.equal(a.link, 'https://yesterday.example/1');
    assert.equal((await store.listArticles({ query: 'full body' })).length, 1);
    await store.setRead(a.id, true);
    assert.equal((await store.listArticles({ unread: true })).length, 0);
    // the failed refresh is recorded on the feed in plain words, and nothing was deleted
    const feed = (await store.listFeeds())[0];
    assert.match(feed.lastError, /Couldn't reach that site/);
    assert.equal((await store.listArticles()).length, 1);
  });
});

test('offline: sync failing for lack of network never touches local data', async () => {
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    await store.addFeed({ url: 'https://o.example/feed', title: 'O', kind: 'blog' });
    chrome.storage.sync = { get: async () => { throw new Error('network is offline'); }, set: async () => { throw new Error('network is offline'); }, remove: async () => {} };
    const r = await syncer.pushNow();
    assert.equal(r.ok, false);
    assert.match(r.message, /safe on this device/);
    assert.equal((await store.listFeeds()).length, 1);
  });
});
