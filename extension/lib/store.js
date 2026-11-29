// Local storage in IndexedDB. Everything the reader needs is saved here, so it all works offline.
//
// Layout (version 2), so that no screen has to read every article's HTML:
//   feeds     one row per subscribed feed
//   articles  the full article: HTML, author, enclosure. Read one at a time, when an article is opened.
//   heads     a small row per article (title, source, date, tracking-pixel count). Lists, counts and
//             health scores use only these, and each page keeps them in memory.
//   texts     the folded search text per article. Read only when searching, then kept in memory.
//   meta      folders, read marks, stars; plus a generation number that goes up whenever articles are
//             added or removed, so every page (and the background worker) knows when its copy is stale.
import { shortHash } from './crypto.js';
import { emptyState, nowMinutes, mergeMarks } from './sync.js';
import { searchText, queryTerms, matchesAll, SEARCH_VERSION } from './search.js';
import { countTrackingPixels } from './health.js';

const DB_NAME = 'feed-resurrection';
const DB_VERSION = 2;
const LAYOUT = 2;
const KEEP_PER_FEED = 1000; // per feed, newest first; starred articles are always kept
let dbp;
let headCache = null; // { gen, rows (newest first), byId }
let textCache = null; // { gen, map: id -> folded text }

const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const txDone = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });

const headOf = (a) => ({ id: a.id, feed: a.feed, source: a.source, title: a.title, link: a.link, date: a.date ?? null, sortDate: a.sortDate, px: countTrackingPixels(a.html) });
const textOf = (a) => ({ id: a.id, feed: a.feed, search: searchText(a.title, a.html), sv: SEARCH_VERSION });

/** Articles saved before layout 2 get their heads and search texts built once. */
async function migrate(d) {
  const tx0 = d.transaction(['meta'], 'readonly');
  const layout = await reqP(tx0.objectStore('meta').get('layout'));
  if (layout && layout.n >= LAYOUT) return;
  const tx = d.transaction(['articles', 'heads', 'texts', 'meta'], 'readwrite');
  const done = txDone(tx);
  const all = await reqP(tx.objectStore('articles').getAll());
  for (const a of all) {
    tx.objectStore('heads').put(headOf(a));
    tx.objectStore('texts').put(textOf(a));
  }
  tx.objectStore('meta').put({ key: 'layout', n: LAYOUT });
  tx.objectStore('meta').put({ key: 'sv', n: SEARCH_VERSION });
  tx.objectStore('meta').put({ key: 'gen', n: Date.now() });
  await done;
}

function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, DB_VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        const has = (n) => d.objectStoreNames.contains(n);
        if (!has('feeds')) d.createObjectStore('feeds', { keyPath: 'url' });
        if (!has('articles')) d.createObjectStore('articles', { keyPath: 'id' }).createIndex('feed', 'feed');
        if (!has('meta')) d.createObjectStore('meta', { keyPath: 'key' });
        if (!has('heads')) d.createObjectStore('heads', { keyPath: 'id' }).createIndex('feed', 'feed');
        if (!has('texts')) d.createObjectStore('texts', { keyPath: 'id' }).createIndex('feed', 'feed');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    }).then(async (d) => { await migrate(d); return d; });
  }
  return dbp;
}

async function run(stores, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(stores, mode);
    let out;
    Promise.resolve(fn(tx)).then((v) => (out = v), reject);
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

// ---- meta: folders, read marks, stars, last structural change -------------------------------

async function getMeta() {
  const m = await run(['meta'], 'readonly', (tx) => req(tx.objectStore('meta').get('state')));
  const meta = m || { key: 'state', folders: [], marks: {}, starred: [], updated: 0 };
  if (!meta.marks) meta.marks = {};
  if (meta.read) { // older shape: a plain list of read hashes
    for (const h of meta.read) if (!meta.marks[h]) meta.marks[h] = [1, 1];
    delete meta.read;
  }
  return meta;
}

const readSet = (meta) => new Set(Object.entries(meta.marks).filter(([, v]) => v[0] === 1).map(([h]) => h));
const marksToList = (marks) => Object.entries(marks).map(([h, [v, t]]) => [h, v, t]).sort((a, b) => a[2] - b[2]);
const listToMarks = (list) => Object.fromEntries(list.map(([h, v, t]) => [h, [v, t]]));

/** Test hook: forget the open database handle (and caches) so a different (fake) database can be used. */
export function _resetDb() { dbp = undefined; headCache = null; textCache = null; textLoad = null; }

// ---- generation and in-memory copies ----------------------------------------------------------

async function readGen() {
  const g = await run(['meta'], 'readonly', (tx) => req(tx.objectStore('meta').get('gen')));
  return g ? g.n : 0;
}

/** Bump the generation inside a write transaction that already includes 'meta'. */
async function bumpGen(tx) {
  const m = tx.objectStore('meta');
  const g = await req(m.get('gen'));
  m.put({ key: 'gen', n: (g ? g.n : 0) + 1 });
}

/** Every article's small head row, newest first. Re-read only when the generation has moved. */
async function getHeads() {
  const gen = await readGen();
  if (headCache && headCache.gen === gen) return headCache;
  const rows = await run(['heads'], 'readonly', (tx) => req(tx.objectStore('heads').getAll()));
  rows.sort((a, b) => b.sortDate - a.sortDate);
  headCache = { gen, rows, byId: new Map(rows.map((h) => [h.id, h])) };
  return headCache;
}

/**
 * Every article's search text. Read one feed at a time, each in its own small transaction, so a
 * large library never blocks the page in one long piece of work (the page stays responsive in between).
 */
let textLoad = null;
async function getTexts() {
  const gen = await readGen();
  if (textCache && textCache.gen === gen) return textCache;
  if (textLoad && textLoad.gen === gen) return textLoad.promise;
  const promise = (async () => {
    const feeds = [...new Set((await getHeads()).rows.map((h) => h.feed))];
    const map = new Map();
    for (const f of feeds) {
      const rows = await run(['texts'], 'readonly', (tx) => req(tx.objectStore('texts').index('feed').getAll(f)));
      for (const t of rows) map.set(t.id, t.search);
    }
    textCache = { gen, map };
    return textCache;
  })();
  textLoad = { gen, promise };
  return promise;
}

/** Load what search needs ahead of time (call when the page is idle), so the first search is quick. */
export async function warmSearch() {
  await getTexts();
}

/** Date of the newest saved article of a feed, or null if none are saved. */
export async function latestDate(feedUrl) {
  const dates = (await getHeads()).rows.filter((h) => h.feed === feedUrl && typeof h.date === 'number').map((h) => h.date);
  return dates.length ? Math.max(...dates) : null;
}

async function putMeta(m) {
  await run(['meta'], 'readwrite', (tx) => req(tx.objectStore('meta').put(m)));
}

// ---- feeds ----------------------------------------------------------------------------------

export async function listFeeds() {
  const feeds = await run(['feeds'], 'readonly', (tx) => req(tx.objectStore('feeds').getAll()));
  return feeds.sort((a, b) => (a.title || a.url).localeCompare(b.title || b.url));
}

export async function addFeed({ url, title = '', kind = 'blog', folder = '', siteUrl = '' }) {
  const m = await getMeta();
  if (folder && !m.folders.includes(folder)) m.folders.push(folder);
  m.updated = Date.now();
  await putMeta(m);
  await run(['feeds'], 'readwrite', (tx) => req(tx.objectStore('feeds').put({ url, title, kind, folder, siteUrl, lastFetched: 0, lastError: '' })));
}

/**
 * Subscribe to a list of feeds (from an OPML import). Feeds the user already follows are left exactly
 * as they are: their kind, folder and title are the user's choices, not the file's.
 */
export async function subscribeAll(list, kindFor = () => 'blog') {
  const have = new Set((await listFeeds()).map((f) => f.url));
  let added = 0, existing = 0;
  for (const f of list) {
    if (have.has(f.url)) { existing++; continue; }
    await addFeed({ url: f.url, title: f.title || '', folder: f.folder || '', kind: kindFor(f) });
    have.add(f.url);
    added++;
  }
  return { added, existing };
}

export async function updateFeed(url, patch) {
  const m = await getMeta();
  const cur = (await listFeeds()).find((f) => f.url === url);
  if (!cur) return;
  if (patch.folder && !m.folders.includes(patch.folder)) m.folders.push(patch.folder);
  if ('kind' in patch || 'folder' in patch || 'title' in patch) m.updated = Date.now();
  await putMeta(m);
  await run(['feeds'], 'readwrite', (tx) => req(tx.objectStore('feeds').put({ ...cur, ...patch })));
}

export async function removeFeed(url) {
  const m = await getMeta();
  m.updated = Date.now();
  await putMeta(m);
  await run(['feeds', ...ARTICLE_STORES], 'readwrite', async (tx) => {
    tx.objectStore('feeds').delete(url);
    await deleteFeedArticles(tx, url);
  });
}

const ARTICLE_STORES = ['articles', 'heads', 'texts', 'meta'];

/** Inside a transaction over ARTICLE_STORES: remove every saved article of a feed. */
async function deleteFeedArticles(tx, url) {
  const ids = new Set([
    ...(await req(tx.objectStore('heads').index('feed').getAllKeys(url))),
    ...(await req(tx.objectStore('articles').index('feed').getAllKeys(url))),
  ]);
  for (const id of ids) for (const s of ['articles', 'heads', 'texts']) tx.objectStore(s).delete(id);
  if (ids.size) await bumpGen(tx);
}

export async function addFolder(name) {
  const m = await getMeta();
  if (name && !m.folders.includes(name)) {
    m.folders.push(name);
    m.updated = Date.now();
    await putMeta(m);
  }
}

export async function listFolders() {
  return (await getMeta()).folders;
}

// ---- articles -------------------------------------------------------------------------------

/** Save parsed items. Existing articles are kept as they are. Returns how many were new. */
export async function saveArticles(feedUrl, feedTitle, items) {
  const now = Date.now();
  const rows = [];
  for (const it of items) {
    const id = await shortHash(`${feedUrl}|${it.id}`);
    rows.push({
      id, feed: feedUrl, source: feedTitle, title: it.title, link: it.link,
      date: it.date ?? null, sortDate: it.date ?? now,
      html: it.html, author: it.author, enclosure: it.enclosure, fetchedAt: now,
    });
  }
  const heads = rows.map(headOf);
  const texts = rows.map(textOf);
  const meta = await getMeta();
  const starred = new Set(meta.starred);
  return run(ARTICLE_STORES, 'readwrite', async (tx) => {
    const H = tx.objectStore('heads');
    let added = 0;
    for (let i = 0; i < rows.length; i++) {
      if (await req(H.get(rows[i].id))) continue;
      tx.objectStore('articles').put(rows[i]);
      H.put(heads[i]);
      tx.objectStore('texts').put(texts[i]);
      added++;
    }
    // Keep storage bounded: newest KEEP_PER_FEED per feed, plus anything starred.
    const mine = await req(H.index('feed').getAll(feedUrl));
    mine.sort((x, y) => y.sortDate - x.sortDate);
    let pruned = 0;
    for (const old of mine.slice(KEEP_PER_FEED)) {
      if (starred.has(old.id)) continue;
      for (const st of ['articles', 'heads', 'texts']) tx.objectStore(st).delete(old.id);
      pruned++;
    }
    if (added || pruned) await bumpGen(tx);
    return added;
  });
}

/** One full article (HTML, author, enclosure), with its read and starred state. */
export async function getArticle(id) {
  const [a, meta] = await Promise.all([run(['articles'], 'readonly', (tx) => req(tx.objectStore('articles').get(id))), getMeta()]);
  if (!a) return null;
  return { ...a, read: readSet(meta).has(id), starred: meta.starred.includes(id) };
}

async function withBodies(items) {
  if (!items.length) return items;
  const full = await run(['articles'], 'readonly', (tx) => Promise.all(items.map((h) => req(tx.objectStore('articles').get(h.id)))));
  return items.map((h, i) => ({ ...full[i], ...h }));
}

/**
 * Articles for a list, newest first: small rows without HTML (add { withBody: true } to include it).
 * Filters: one feed, one folder, unread only, starred only, a search query.
 */
export async function listArticles({ feed, folder, unread, starred, query, limit = 500, withBody = false } = {}) {
  const [{ rows }, meta, feeds] = await Promise.all([getHeads(), getMeta(), folder ? listFeeds() : null]);
  const read = readSet(meta);
  const stars = new Set(meta.starred);
  const inFolder = folder ? new Set(feeds.filter((f) => f.folder === folder).map((f) => f.url)) : null;
  const terms = queryTerms(query);
  const texts = terms.length ? (await getTexts()).map : null;
  const out = [];
  for (const h of rows) {
    if (feed && h.feed !== feed) continue;
    if (inFolder && !inFolder.has(h.feed)) continue;
    if (unread && read.has(h.id)) continue;
    if (starred && !stars.has(h.id)) continue;
    if (texts && !matchesAll(texts.get(h.id) || '', terms)) continue;
    out.push({ ...h, read: read.has(h.id), starred: stars.has(h.id) });
    if (out.length >= limit) break;
  }
  return withBody ? withBodies(out) : out;
}

/**
 * Search every saved article in every feed: titles and text, newest first, no network needed.
 * Returns the newest `limit` matches (with their HTML, for snippets) and how many matched in total.
 */
export async function searchArticles(query, { limit = 500 } = {}) {
  const terms = queryTerms(query);
  if (!terms.length) return { items: [], total: 0, terms };
  const [{ rows }, { map }, meta] = await Promise.all([getHeads(), getTexts(), getMeta()]);
  const read = readSet(meta);
  const stars = new Set(meta.starred);
  const hits = [];
  let total = 0;
  for (const h of rows) {
    if (!matchesAll(map.get(h.id) || '', terms)) continue;
    total++;
    if (hits.length < limit) hits.push({ ...h, read: read.has(h.id), starred: stars.has(h.id) });
  }
  return { items: await withBodies(hits), total, terms };
}

/** Rebuild search texts made by an older search version. Cheap when nothing needs doing. */
export async function upgradeSearchIndex() {
  const v = await run(['meta'], 'readonly', (tx) => req(tx.objectStore('meta').get('sv')));
  if (v && v.n === SEARCH_VERSION) return 0;
  return run(ARTICLE_STORES, 'readwrite', async (tx) => {
    const texts = await req(tx.objectStore('texts').getAll());
    let n = 0;
    for (const t of texts) {
      if (t.sv === SEARCH_VERSION) continue;
      const a = await req(tx.objectStore('articles').get(t.id));
      if (a) { tx.objectStore('texts').put(textOf(a)); n++; }
    }
    tx.objectStore('meta').put({ key: 'sv', n: SEARCH_VERSION });
    if (n) await bumpGen(tx);
    return n;
  });
}

/** Every saved article's date and tracking-pixel count, grouped by feed. For scoring all feeds at once. */
export async function articlesByFeed() {
  const map = new Map();
  for (const h of (await getHeads()).rows) {
    if (!map.has(h.feed)) map.set(h.feed, []);
    map.get(h.feed).push({ date: h.date, px: h.px });
  }
  return map;
}

export async function setRead(id, value) {
  const m = await getMeta();
  const cur = m.marks[id];
  if (cur ? cur[0] === (value ? 1 : 0) : !value) return; // nothing changed
  // strictly newer than this article's previous mark, even within the same minute
  m.marks[id] = [value ? 1 : 0, Math.max(nowMinutes(), cur ? cur[1] + 1 : 0)];
  await putMeta(m);
}

export async function markAllRead(ids) {
  const m = await getMeta();
  const t = nowMinutes();
  for (const id of ids) if (!m.marks[id] || m.marks[id][0] !== 1) m.marks[id] = [1, t];
  await putMeta(m);
}

export async function setStar(id, value) {
  const m = await getMeta();
  const has = m.starred.includes(id);
  if (value && !has) m.starred.push(id);
  if (!value && has) m.starred = m.starred.filter((x) => x !== id);
  m.updated = Date.now();
  await putMeta(m);
}

export async function unreadCounts() {
  const [{ rows }, meta] = await Promise.all([getHeads(), getMeta()]);
  const read = readSet(meta);
  const counts = {};
  for (const h of rows) if (!read.has(h.id)) counts[h.feed] = (counts[h.feed] || 0) + 1;
  return counts;
}

// ---- sync state in and out ------------------------------------------------------------------

export async function getSyncState() {
  const [feeds, m] = await Promise.all([listFeeds(), getMeta()]);
  return { feeds, folders: m.folders, marks: marksToList(m.marks), starred: m.starred, updated: m.updated };
}

/** Make local feeds match a merged state. Articles of feeds that disappeared are removed. */
export async function applySyncState(state) {
  const have = await listFeeds();
  const wanted = new Map(state.feeds.map((f) => [f.url, f]));
  for (const f of have) if (!wanted.has(f.url)) {
    await run(['feeds', ...ARTICLE_STORES], 'readwrite', async (tx) => {
      tx.objectStore('feeds').delete(f.url);
      await deleteFeedArticles(tx, f.url);
    });
  }
  const haveMap = new Map(have.map((f) => [f.url, f]));
  await run(['feeds'], 'readwrite', async (tx) => {
    for (const f of state.feeds) {
      const cur = haveMap.get(f.url);
      tx.objectStore('feeds').put({ siteUrl: '', lastFetched: 0, lastError: '', ...cur, url: f.url, title: f.title || cur?.title || '', kind: f.kind, folder: f.folder });
    }
  });
  await putMeta({ key: 'state', folders: state.folders, marks: listToMarks(state.marks), starred: state.starred, updated: state.updated });
}

// ---- backup ---------------------------------------------------------------------------------

export async function exportEverything() {
  const state = await getSyncState();
  const articles = await run(['articles'], 'readonly', (tx) => req(tx.objectStore('articles').getAll()));
  return { version: 1, exportedAt: new Date().toISOString(), ...state, articles };
}

export async function importEverything(data) {
  if (!data || !Array.isArray(data.feeds)) throw new Error('That backup has no feed list.');
  const cur = await getSyncState();
  const feedMap = new Map(cur.feeds.map((f) => [f.url, f]));
  for (const f of data.feeds) feedMap.set(f.url, { ...feedMap.get(f.url), ...f });
  const merged = {
    feeds: [...feedMap.values()],
    folders: [...new Set([...cur.folders, ...(data.folders || [])])],
    marks: mergeMarks(data.marks || (data.read || []).map((h) => [h, 1, 1]), cur.marks),
    starred: [...new Set([...cur.starred, ...(data.starred || [])])],
    updated: Date.now(),
  };
  await applySyncState(merged);
  await run(ARTICLE_STORES, 'readwrite', async (tx) => {
    for (const a of data.articles || []) {
      const row = { ...a }; // older backups carried search text on the article
      delete row.search;
      delete row.sv;
      tx.objectStore('articles').put(row);
      tx.objectStore('heads').put(headOf(row));
      tx.objectStore('texts').put(textOf(row));
    }
    if ((data.articles || []).length) await bumpGen(tx);
  });
}

export { emptyState };
