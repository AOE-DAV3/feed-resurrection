import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DIRECTORY, VERIFIED, allDirectoryFeeds } from '../extension/lib/directory.js';
import { CANDIDATES } from '../scripts/directory-candidates.mjs';
import { KINDS } from '../extension/lib/health.js';
import { fakeSyncArea, makeDevice, as } from './helpers/fake-chrome.js';
import * as store from '../extension/lib/store.js';
import { refreshFeed } from '../extension/lib/refresh.js';

test('topics: News, Technology, Science, Design and more, each with at least three feeds', () => {
  const topics = DIRECTORY.map((t) => t.topic);
  for (const t of ['News', 'Technology', 'Science', 'Design']) assert.ok(topics.includes(t), `missing ${t}`);
  assert.ok(topics.length >= 5);
  for (const t of DIRECTORY) assert.ok(t.feeds.length >= 3, `${t.topic} has ${t.feeds.length}`);
});

test('every entry: a name, a one-line description, an https feed address, a valid kind; no feed listed twice', () => {
  const all = allDirectoryFeeds();
  assert.equal(new Set(all.map((f) => f.url)).size, all.length);
  assert.equal(new Set(all.map((f) => f.name)).size, all.length);
  for (const f of all) {
    assert.ok(f.name && f.name.length <= 40, f.name);
    assert.ok(f.about && f.about.length <= 90 && !/\n/.test(f.about) && /\.$/.test(f.about), `${f.name}: "${f.about}"`);
    assert.match(f.url, /^https:\/\/[^/]+\//);
    assert.ok(KINDS.includes(f.kind), `${f.name}: ${f.kind}`);
  }
});

test('only verified feeds are listed: each matches its candidate and records what the check found', () => {
  assert.match(VERIFIED.on, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(VERIFIED.runs >= 1);
  assert.match(VERIFIED.lastRun, /^https:\/\/github\.com\/AOE-DAV3\/feed-resurrection\/actions\/runs\/\d+$/);
  for (const f of allDirectoryFeeds()) {
    const c = CANDIDATES.find((x) => x.url === f.url);
    assert.ok(c, `${f.name} isn't a checked candidate`);
    assert.equal(c.name, f.name);
    assert.ok(f.checked && f.checked.items > 0, `${f.name} has no check result`);
    assert.match(f.checked.title, c.expect, `${f.name}: the checked feed title doesn't match the publisher`);
  }
  // the ones that failed a check, or barely post, were left out
  const listed = new Set(allDirectoryFeeds().map((f) => f.url));
  for (const u of ['https://www.theguardian.com/world/rss', 'https://news.ycombinator.com/rss', 'https://www.nature.com/nature.rss', 'https://alistapart.com/main/feed/', 'https://waitbutwhy.com/feed']) {
    assert.ok(!listed.has(u), `${u} should not be listed`);
  }
});

test('one tap: adding a directory feed subscribes with its kind and fetches its articles', async () => {
  await as(makeDevice(fakeSyncArea()), async () => {
    const f = allDirectoryFeeds().find((x) => x.kind === 'podcast');
    globalThis.fetch = async (url) => ({ ok: true, status: 200, url, headers: { get: () => 'application/rss+xml' }, text: async () => `<rss><channel><title>${f.name}</title><item><title>Ep 1</title><guid>e1</guid><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>` });
    await store.addFeed({ url: f.url, title: f.name, kind: f.kind });
    const r = await refreshFeed((await store.listFeeds())[0]);
    assert.equal(r.added, 1);
    const [feed] = await store.listFeeds();
    assert.deepEqual([feed.url, feed.title, feed.kind], [f.url, f.name, 'podcast']);
  });
});

test('the reader: Browse feeds, the welcome screen points to it, an Add button per feed, already-followed shown', async () => {
  const js = await readFile(new URL('../extension/reader/reader.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../extension/reader/reader.html', import.meta.url), 'utf8');
  assert.match(html, /<button id="browse" type="button">Browse feeds<\/button>/);
  assert.match(html, /<section id="directory-panel" class="panel" aria-labelledby="directory-title" hidden><\/section>/);
  assert.match(js, /onclick: \(\) => openDirectory\(\) \}, 'Browse starter feeds'\)/);
  assert.match(js, /'aria-label': following\.has\(f\.url\) \? `\$\{f\.name\}: added` : `Add \$\{f\.name\}`/);
  assert.match(js, /status\.textContent = r\.error \? `Added, but it couldn't be fetched just now\. \$\{r\.error\} It will try again on the next refresh\.`/);
  assert.match(js, /if \(location\.hash === '#directory'\)/);
});

test('a weekly workflow re-checks the published directory', async () => {
  const wf = await readFile(new URL('../.github/workflows/check-directory.yml', import.meta.url), 'utf8');
  assert.match(wf, /schedule:\s*\n\s*- cron:/);
  assert.match(wf, /run: node scripts\/check-directory\.mjs\n/);
});

test('no page passes a plain array to the DOM\'s append() (it would add the text "[object HTMLElement]")', async () => {
  const { readdir } = await import('node:fs/promises');
  const root = new URL('../extension/', import.meta.url);
  const files = [];
  for (const d of ['reader', 'popup', 'options', 'dashboard', 'lib']) for (const f of await readdir(new URL(d + '/', root))) if (f.endsWith('.js')) files.push(`${d}/${f}`);
  for (const f of files) {
    const js = await readFile(new URL(f, root), 'utf8');
    // an argument of .append(...) that is itself "something.map(...)" must be spread: ...something.map(
    for (const m of js.matchAll(/\.append\(([\s\S]*?)\);\n/g)) {
      const bad = /(?:^|\n)\s*(?!\.\.\.)([A-Za-z_$][\w$]*\.map\()/.exec(m[1]) || /^\s*([A-Za-z_$][\w$]*\.map\()/.exec(m[1]);
      assert.ok(!bad, `${f}: array passed to append(): ${bad?.[1]}`);
    }
  }
});
