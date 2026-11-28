// Local storage in IndexedDB. Everything the reader needs is saved here, so it all works offline.
import { shortHash } from './crypto.js';
import { emptyState } from './sync.js';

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
  return m || { key: 'state', folders: [], read: [], starred: [], updated: 0 };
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
  const read = new Set(meta.read);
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

export async function setRead(id, value) {
  const m = await getMeta();
  const has = m.read.includes(id);
  if (value && !has) m.read.push(id);
  if (!value && has) m.read = m.read.filter((x) => x !== id);
  await putMeta(m);
}

export async function markAllRead(ids) {
  const m = await getMeta();
  const have = new Set(m.read);
  for (const id of ids) if (!have.has(id)) m.read.push(id);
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
  const read = new Set(meta.read);
  const counts = {};
  for (const a of all) if (!read.has(a.id)) counts[a.feed] = (counts[a.feed] || 0) + 1;
  return counts;
}

// ---- sync state in and out ------------------------------------------------------------------

export async function getSyncState() {
  const [feeds, m] = await Promise.all([listFeeds(), getMeta()]);
  return { feeds, folders: m.folders, read: m.read, starred: m.starred, updated: m.updated };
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
  await putMeta({ key: 'state', folders: state.folders, read: state.read, starred: state.starred, updated: state.updated });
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
    read: [...new Set([...(data.read || []), ...cur.read])],
    starred: [...new Set([...cur.starred, ...(data.starred || [])])],
    updated: Date.now(),
  };
  await applySyncState(merged);
  await run(['articles'], 'readwrite', async (tx) => {
    for (const a of data.articles || []) tx.objectStore('articles').put(a);
  });
}

export { emptyState };
