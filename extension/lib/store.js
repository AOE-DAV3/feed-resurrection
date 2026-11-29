// Local storage in IndexedDB. Everything the reader needs is saved here, so it all works offline.
import { shortHash } from './crypto.js';
import { emptyState, nowMinutes, mergeMarks } from './sync.js';

const DB_NAME = 'feed-resurrection';
const KEEP_PER_FEED = 300;
let dbp;

function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        d.createObjectStore('feeds', { keyPath: 'url' });
        const a = d.createObjectStore('articles', { keyPath: 'id' });
        a.createIndex('feed', 'feed');
        d.createObjectStore('meta', { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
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

/** Test hook: forget the open database handle so a different (fake) database can be used. */
export function _resetDb() { dbp = undefined; }

/** Date of the newest saved article of a feed, or null if none are saved. */
export async function latestDate(feedUrl) {
  const rows = await run(['articles'], 'readonly', (tx) => req(tx.objectStore('articles').index('feed').getAll(feedUrl)));
  const dates = rows.map((a) => a.date).filter((d) => typeof d === 'number');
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
  await run(['feeds', 'articles'], 'readwrite', async (tx) => {
    tx.objectStore('feeds').delete(url);
    const ids = await req(tx.objectStore('articles').index('feed').getAllKeys(url));
    for (const id of ids) tx.objectStore('articles').delete(id);
  });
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

const stripTags = (html) => String(html || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/** Save parsed items. Existing articles are kept as they are. Returns how many were new. */
export async function saveArticles(feedUrl, feedTitle, items) {
  const now = Date.now();
  const rows = [];
  for (const it of items) {
    const id = await shortHash(`${feedUrl}|${it.id}`);
    rows.push({
      id,
      feed: feedUrl,
      source: feedTitle,
      title: it.title,
      link: it.link,
      date: it.date ?? null,
      sortDate: it.date ?? now,
      html: it.html,
      author: it.author,
      enclosure: it.enclosure,
      search: `${it.title} ${stripTags(it.html)}`.toLowerCase(),
      fetchedAt: now,
    });
  }
  const meta = await getMeta();
  const starred = new Set(meta.starred);
  return run(['articles'], 'readwrite', async (tx) => {
    const store = tx.objectStore('articles');
    let added = 0;
    for (const r of rows) {
      const existing = await req(store.get(r.id));
      if (!existing) { store.put(r); added++; }
    }
    // Keep storage bounded: newest KEEP_PER_FEED per feed, plus anything starred.
    const all = await req(store.index('feed').getAll(feedUrl));
    all.sort((a, b) => b.sortDate - a.sortDate);
    for (const old of all.slice(KEEP_PER_FEED)) if (!starred.has(old.id)) store.delete(old.id);
    return added;
  });
}

export async function listArticles({ feed, folder, unread, starred, query, limit = 500 } = {}) {
  const [all, meta, feeds] = await Promise.all([
    run(['articles'], 'readonly', (tx) => req(tx.objectStore('articles').getAll())),
    getMeta(),
    listFeeds(),
  ]);
  const read = readSet(meta);
  const stars = new Set(meta.starred);
  const inFolder = folder ? new Set(feeds.filter((f) => f.folder === folder).map((f) => f.url)) : null;
  const terms = query ? query.toLowerCase().split(/\s+/).filter(Boolean) : [];
  return all
    .filter((a) => (!feed || a.feed === feed) && (!inFolder || inFolder.has(a.feed)))
    .filter((a) => !unread || !read.has(a.id))
    .filter((a) => !starred || stars.has(a.id))
    .filter((a) => terms.every((t) => a.search.includes(t)))
    .sort((a, b) => b.sortDate - a.sortDate)
    .slice(0, limit)
    .map((a) => ({ ...a, read: read.has(a.id), starred: stars.has(a.id) }));
}

/** Mark read or unread. Both are recorded with a time, so both travel between devices. */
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
  const [all, meta] = await Promise.all([
    run(['articles'], 'readonly', (tx) => req(tx.objectStore('articles').getAll())),
    getMeta(),
  ]);
  const read = readSet(meta);
  const counts = {};
  for (const a of all) if (!read.has(a.id)) counts[a.feed] = (counts[a.feed] || 0) + 1;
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
    await run(['feeds', 'articles'], 'readwrite', async (tx) => {
      tx.objectStore('feeds').delete(f.url);
      const ids = await req(tx.objectStore('articles').index('feed').getAllKeys(f.url));
      for (const id of ids) tx.objectStore('articles').delete(id);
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
  await run(['articles'], 'readwrite', async (tx) => {
    for (const a of data.articles || []) tx.objectStore('articles').put(a);
  });
}

export { emptyState };
