import test from 'node:test';
import assert from 'node:assert/strict';
import { fold, plainText, searchText, queryTerms, findRanges, segments, snippet, matchesAll } from '../extension/lib/search.js';
import { fakeSyncArea, makeDevice, as } from './helpers/fake-chrome.js';
import * as store from '../extension/lib/store.js';

// ---- pure functions -------------------------------------------------------------------------

test('fold: case, accents, curly quotes and dashes all compare equal', () => {
  assert.equal(fold('Café CRÈME naïve'), 'cafe creme naive');
  assert.equal(fold('Don\u2019t \u201cquote\u201d \u2014 me'), 'don\'t "quote" - me');
  assert.equal(fold('Straße'), 'straße'.normalize('NFKD').replace(/\p{M}/gu, ''));
  assert.equal(fold(''), '');
  assert.equal(fold(null), '');
});

test('plainText: drops tags, scripts and styles; decodes XML, numeric and common HTML entities', () => {
  const html = '<p>Fish &amp; chips&nbsp;&mdash; it&rsquo;s &#8220;great&#8221;&hellip;</p><script>var secret = 1;</script><style>.x{}</style><!-- note --><b>bold</b>';
  assert.equal(plainText(html), 'Fish & chips \u2014 it\u2019s \u201cgreat\u201d\u2026 bold');
  assert.equal(plainText('<p>a</p><p>b</p>'), 'a b', 'block tags must not glue words together');
  assert.equal(plainText('&constructor; &unknown;'), '&constructor; &unknown;', 'unknown entities stay as written');
  assert.ok(!plainText('<script>alert(1)</script>x').includes('alert'));
});

test('queryTerms: words, "quoted phrases", repeats and blanks', () => {
  assert.deepEqual(queryTerms('  Solar   PANELS '), ['solar', 'panels']);
  assert.deepEqual(queryTerms('"rate cut" bank'), ['rate cut', 'bank']);
  assert.deepEqual(queryTerms('\u201cs\u00e9curit\u00e9 sociale\u201d'), ['securite sociale']);
  assert.deepEqual(queryTerms('tax Tax TAX'), ['tax']);
  assert.deepEqual(queryTerms('   '), []);
  assert.deepEqual(queryTerms('""'), []);
});

test('matching is AND across terms, and substrings count ("sync" finds "syncing")', () => {
  const hay = searchText('Syncing your feeds', '<p>Encrypted &amp; private</p>');
  assert.ok(matchesAll(hay, queryTerms('sync private')));
  assert.ok(matchesAll(hay, queryTerms('"your feeds"')));
  assert.ok(!matchesAll(hay, queryTerms('sync banana')));
  assert.ok(!matchesAll(hay, queryTerms('"feeds your"')));
});

test('findRanges maps back to the original text, even through accents', () => {
  const t = 'Le Café de Flore, café au lait';
  const r = findRanges(t, queryTerms('cafe'));
  assert.deepEqual(r.map(([a, b]) => t.slice(a, b)), ['Café', 'café']);
  // decomposed accents (e + combining acute) are one visible letter but two code units:
  // the highlight must cover the accent too, or it would be split from its letter
  const d = 'Cafe\u0301 noir';
  assert.deepEqual(findRanges(d, ['cafe']).map(([a, b]) => d.slice(a, b)), ['Cafe\u0301']);
});

test('the plain-ASCII fast path gives exactly the same results as the full path', () => {
  const ascii = 'Rate CUTS: the Bank says "rates" will fall -- 100% sure? [x]';
  // force the slow path by adding one non-ASCII character at the end, then compare positions
  const slow = ascii + '\u00e9';
  assert.equal(fold(ascii), fold(slow).slice(0, -1));
  const t = queryTerms('rate bank');
  assert.deepEqual(findRanges(ascii, t), findRanges(slow, t));
  assert.deepEqual(segments(ascii, t).map((p) => p.text).join(''), ascii);
  for (let c = 0; c < 128; c++) assert.equal(fold(String.fromCharCode(c)), fold(String.fromCharCode(c) + '\u00e9').slice(0, -1), `char ${c}`);
});

test('findRanges merges overlapping and touching matches', () => {
  assert.deepEqual(findRanges('foobar', ['foo', 'oba', 'bar']), [[0, 6]]);
  assert.deepEqual(findRanges('aaaa', ['aa']), [[0, 4]]);
  assert.deepEqual(findRanges('x', []), []);
});

test('segments rebuild the exact original text, with hits marked', () => {
  const text = 'Rate cuts: the Bank says rates will fall. RATE watchers agree.';
  const parts = segments(text, queryTerms('rate'));
  assert.equal(parts.map((p) => p.text).join(''), text);
  assert.deepEqual(parts.filter((p) => p.hit).map((p) => p.text), ['Rate', 'rate', 'RATE']);
  assert.deepEqual(segments('nothing here', ['zzz']), [{ text: 'nothing here', hit: false }]);
});

test('snippet: centred on the first match, cut at word edges, marked with ellipses', () => {
  const words = Array.from({ length: 120 }, (_, i) => `word${i}`).join(' ');
  const text = `${words} the needle is here ${words}`;
  const s = snippet(text, ['needle'], 40);
  assert.ok(s.includes('needle'));
  assert.ok(s.startsWith('…') && s.endsWith('…'));
  assert.ok(s.length < 110, `${s.length} chars`);
  assert.ok(!/…\S*\d…/.test(s.slice(0, 3)), 'should not start mid-word');
  // no match in the body (the title matched): show the start of the text
  assert.ok(snippet(text, ['absent'], 40).startsWith('word0 word1'));
  assert.equal(snippet('short text', ['short']), 'short text');
  assert.equal(snippet('', ['x']), '');
});

// ---- through the store, as the reader uses it ------------------------------------------------

const DAY = 86400000;
const NOW = Date.now();
const A = 'https://a.example/feed', B = 'https://b.example/feed';

async function seed() {
  await store.addFeed({ url: A, title: 'Alpha', kind: 'news' });
  await store.addFeed({ url: B, title: 'Beta', kind: 'blog' });
  await store.saveArticles(A, 'Alpha', [
    { id: 'a1', title: 'Solar panels get cheaper', date: NOW - 1 * DAY, html: '<p>Prices fell again.</p>' },
    { id: 'a2', title: 'Election night', date: NOW - 3 * DAY, html: '<p>The caf&eacute; on Main St stayed open; solar-powered lights.</p>' },
    { id: 'a3', title: 'Weather', date: NOW - 5 * DAY, html: '<p>Rain. <script>solar</script></p>' },
  ]);
  await store.saveArticles(B, 'Beta', [
    { id: 'b1', title: 'Why I don\u2019t own a car', date: NOW - 2 * DAY, html: '<p>Mostly I cycle. It&rsquo;s solar season too.</p>' },
    { id: 'b2', title: 'Old post about SOLAR', date: NOW - 40 * DAY, html: '' },
  ]);
}

test('search covers every feed, titles and body text, newest first, with a total', async () => {
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    await seed();
    const r = await store.searchArticles('solar');
    assert.deepEqual(r.items.map((a) => a.title), ['Solar panels get cheaper', 'Why I don\u2019t own a car', 'Election night', 'Old post about SOLAR']);
    assert.equal(r.total, 4);
    assert.deepEqual(r.terms, ['solar']);
    assert.ok(!r.items.some((a) => a.title === 'Weather'), 'text inside <script> must not match');
    assert.deepEqual([...new Set(r.items.map((a) => a.feed))].sort(), [A, B]);
    for (let i = 1; i < r.items.length; i++) assert.ok(r.items[i - 1].sortDate >= r.items[i].sortDate);
  });
});

test('search: accents, entities and curly quotes in the article match plain typing', async () => {
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    await seed();
    assert.deepEqual((await store.searchArticles('cafe')).items.map((a) => a.title), ['Election night']);
    assert.deepEqual((await store.searchArticles("don't")).items.map((a) => a.title), ['Why I don\u2019t own a car']);
    assert.deepEqual((await store.searchArticles("it's solar")).items.map((a) => a.title), ['Why I don\u2019t own a car']);
    assert.deepEqual((await store.searchArticles('"main st"')).items.map((a) => a.title), ['Election night']);
    assert.equal((await store.searchArticles('solar banana')).total, 0);
    assert.equal((await store.searchArticles('   ')).total, 0);
  });
});

test('search: limit keeps the newest and reports the full total; read and starred state come along', async () => {
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    await seed();
    const [first] = (await store.searchArticles('solar')).items;
    await store.setRead(first.id, true);
    await store.setStar(first.id, true);
    const r = await store.searchArticles('solar', { limit: 2 });
    assert.equal(r.items.length, 2);
    assert.equal(r.total, 4);
    assert.equal(r.items[0].title, 'Solar panels get cheaper');
    assert.equal(r.items[0].read, true);
    assert.equal(r.items[0].starred, true);
  });
});

test('search works offline: every network call failing changes nothing', async () => {
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    await seed();
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    assert.equal((await store.searchArticles('solar')).total, 4);
  });
});

// A database exactly as version 1 of the extension left it: one 'articles' store, search text
// lower-cased but not folded, entities left raw, no heads, no texts.
async function makeVersion1Database() {
  const r = indexedDB.open('feed-resurrection', 1);
  r.onupgradeneeded = () => {
    const d = r.result;
    d.createObjectStore('feeds', { keyPath: 'url' });
    d.createObjectStore('articles', { keyPath: 'id' }).createIndex('feed', 'feed');
    d.createObjectStore('meta', { keyPath: 'key' });
  };
  const d = await new Promise((res) => { r.onsuccess = () => res(r.result); });
  const tx = d.transaction(['feeds', 'articles'], 'readwrite');
  tx.objectStore('feeds').put({ url: A, title: 'Alpha', kind: 'news', folder: '', lastFetched: NOW, lastError: '' });
  const old = [
    { id: 'v1a', title: 'Election night', date: NOW - 3 * DAY, html: '<p>The caf&eacute; stayed open; solar lights.</p>' },
    { id: 'v1b', title: 'Pixel heavy', date: NOW - 4 * DAY, html: '<img src="x.gif" width="1" height="1">'.repeat(4) },
  ];
  for (const o of old) tx.objectStore('articles').put({ ...o, feed: A, source: 'Alpha', link: '', sortDate: o.date, search: `${o.title} ${o.html}`.toLowerCase() });
  await new Promise((res) => { tx.oncomplete = res; });
  d.close();
}

test('upgrading from version 1: old articles get their small rows and search text once, and are found', async () => {
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    await makeVersion1Database();
    // the first call opens the database at version 2 and migrates it
    const r = await store.searchArticles('cafe');
    assert.deepEqual(r.items.map((a) => a.title), ['Election night']);
    assert.equal(r.items[0].html, '<p>The caf&eacute; stayed open; solar lights.</p>', 'search results carry the body for snippets');
    assert.equal((await store.listArticles()).length, 2);
    assert.equal(await store.upgradeSearchIndex(), 0, 'migration already wrote current search text');
    // the tracking-pixel count was computed during migration, so scoring needs no HTML
    const byFeed = await store.articlesByFeed();
    assert.deepEqual(byFeed.get(A).map((x) => x.px).sort(), [0, 4]);
  });
});

test('list rows are small (no HTML); the full article is read on demand', async () => {
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    await seed();
    const rows = await store.listArticles({ limit: 100 });
    assert.equal(rows.length, 5);
    assert.ok(rows.every((a) => a.html === undefined), 'list rows must not carry article HTML');
    assert.ok(rows.every((a) => typeof a.px === 'number'));
    const full = await store.getArticle(rows.find((a) => a.title === 'Election night').id);
    assert.match(full.html, /caf&eacute;/);
    assert.equal((await store.listArticles({ limit: 1, withBody: true }))[0].html, '<p>Prices fell again.</p>');
    assert.equal(await store.getArticle('nope'), null);
  });
});

test('another page (or the background worker) saving articles is seen through the generation number', async () => {
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    await seed();
    assert.equal((await store.searchArticles('zeppelin')).total, 0); // this page's caches are now warm
    assert.equal((await store.unreadCounts())[B], 2);
    // another page: a separate copy of the module, with its own database handle and caches
    const other = await import('../extension/lib/store.js?another-page');
    other._resetDb();
    await other.saveArticles(B, 'Beta', [{ id: 'b9', title: 'Zeppelin returns', date: NOW, html: '' }]);
    // this page never cleared anything, yet sees the new article
    assert.equal((await store.searchArticles('zeppelin')).total, 1);
    assert.equal((await store.listArticles())[0].title, 'Zeppelin returns');
    assert.equal((await store.unreadCounts())[B], 3);
  });
});

test('the reader searches all feeds and highlights with <mark>, never innerHTML', async () => {
  const { readFile } = await import('node:fs/promises');
  const js = await readFile(new URL('../extension/reader/reader.js', import.meta.url), 'utf8');
  const hl = await readFile(new URL('../extension/lib/highlight.js', import.meta.url), 'utf8');
  assert.match(js, /if \(q\) \{\s*\/\/ Search looks across every feed[\s\S]*?searchArticles\(q, \{ limit: listLimit \}\)/);
  assert.match(js, /highlightTree\(body, terms\)/);
  assert.match(js, /markText\(a\.title, terms\)/);
  assert.ok(!/innerHTML/.test(hl) && !/innerHTML/.test(js), 'highlighting must not build HTML strings');
});

test('the reader drops search highlights when the search is cleared, and defines narrow() before any use', async () => {
  const { readFile } = await import('node:fs/promises');
  const js = await readFile(new URL('../extension/reader/reader.js', import.meta.url), 'utf8');
  assert.match(js, /if \(terms\.length\) clearMarks\(\$\('detail'\)\)/);
  const def = js.indexOf('const narrow =');
  assert.ok(def > -1 && def < js.indexOf('narrow()'), 'narrow() is used before it is defined');
  assert.ok(def < js.indexOf('chrome.storage.onChanged'), 'a start-up error above narrow() would leave it undefined');
});
