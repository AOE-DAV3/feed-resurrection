// The extension's graveyard: the five dead feeds bundled with it (the same vault file as the web
// app, packed into the zip as data/vault.json), plus any dead feed rebuilt by a live archive lookup.
// Rebuilt feeds are kept in chrome.storage.local on this computer; they are not synced.
import { loadVault, articleArchiveUrl } from './wayback.js';
import { parseFeed } from './feed.js';
import { guessKind } from './health.js';
import { lookupArchive, NOT_FOUND } from './cdx.js';

const KEY = 'resurrected';
const MAX_KEPT = 25;

/** One key per feed address, whatever its scheme, www., default port or trailing slash. */
export const deadKey = (u) => String(u).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/:(80|443)(?=\/|$)/, '').replace(/\/+$/, '');

/** A stored lookup -> a dead feed with the same fields as a vault feed. Death year unknown. Null if it has no posts. */
export function rebuild(saved) {
  const parsed = parseFeed(saved.xml, saved.url);
  if (!parsed.items.length) return null; // nothing to read: never reach for a newest post that isn't there
  parsed.items = [...parsed.items].sort((a, b) => (b.date ?? -Infinity) - (a.date ?? -Infinity));
  const top = parsed.items[0];
  let host = saved.url;
  try { host = new URL(saved.url).hostname.replace(/^www\./, ''); } catch { /* keep the address */ }
  return {
    id: `lookup:${deadKey(saved.url)}`, name: parsed.title || host, url: saved.url, kind: guessKind(saved.url, parsed, saved.capturedAt),
    fetchedAt: saved.capturedAt, synthetic: false, lastPostDate: top.date, lastPostTitle: top.title || '(untitled)',
    archivedFeedUrl: saved.archivedFeedUrl, postCount: parsed.items.length, parsed, lookedUp: true,
  };
}

/** A lookup for a feed already in the vault keeps the vault's facts (death year, farewell) with the newer copy. */
function merge(vaultFeed, found) {
  return { ...vaultFeed, kind: vaultFeed.kind, fetchedAt: found.fetchedAt, archivedFeedUrl: found.archivedFeedUrl, lastPostDate: found.lastPostDate,
    lastPostTitle: found.lastPostTitle, postCount: found.postCount, parsed: found.parsed, lookedUp: true };
}

/** Vault feeds and looked-up feeds, one per address. `vault` is the parsed vault, or null if it couldn't load. */
export function combine(vault, stored = []) {
  const out = (vault?.feeds || []).map((f) => ({ ...f, key: deadKey(f.url) }));
  for (const s of stored) {
    let f;
    try { f = rebuild(s); } catch { continue; }
    if (!f) continue;
    const key = deadKey(f.url);
    const i = out.findIndex((x) => x.key === key);
    if (i >= 0) out[i] = { ...merge(out[i], f), key };
    else out.push({ ...f, key });
  }
  return out;
}

/** Load the bundled vault from the extension's own files. */
export async function loadBundledVault({ fetchImpl = globalThis.fetch, url = globalThis.chrome?.runtime?.getURL?.('data/vault.json') } = {}) {
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error('The bundled dead feeds are missing from this copy of the extension.');
  return loadVault(await res.json());
}

/** Every dead feed to show: { feeds, error } (error is a plain sentence if the vault couldn't be read). */
export async function listDeadFeeds({ storage = globalThis.chrome?.storage?.local, fetchImpl } = {}) {
  let vault = null, error = '';
  try { vault = await loadBundledVault({ fetchImpl }); } catch { error = "The five dead feeds that come with the extension couldn't be loaded."; }
  const stored = (await storage?.get(KEY))?.[KEY] || [];
  return { feeds: combine(vault, stored), error };
}

/**
 * Look a dead feed up in the archive and keep the rebuilt copy on this computer.
 * Returns { ok: true, feed } (the combined dead feed) or { ok: false, message }.
 */
export async function resurrect(input, { storage = globalThis.chrome?.storage?.local, fetchImpl, vault = null } = {}) {
  const r = await lookupArchive(input, { fetchImpl });
  if (!r.ok) return r;
  const saved = { url: r.url, capturedAt: r.capturedAt, archivedFeedUrl: r.archivedFeedUrl, xml: r.xml, at: Date.now() };
  const stored = ((await storage?.get(KEY))?.[KEY] || []).filter((s) => deadKey(s.url) !== deadKey(r.url));
  stored.unshift(saved);
  await storage?.set({ [KEY]: stored.slice(0, MAX_KEPT) });
  const feed = combine(vault, [saved]).find((f) => f.key === deadKey(r.url));
  if (!feed) return { ok: false, reason: 'none', message: NOT_FOUND };
  return { ok: true, feed };
}

/** A dead feed's posts as reader rows, newest first. They live in memory only: no read marks, no saves. */
export function deadArticles(f) {
  return f.parsed.items.map((it, i) => ({
    id: `wayback|${f.key}|${it.id || i}`, feed: `wayback:${f.key}`, source: f.name, title: it.title || '(untitled)', link: it.link, date: it.date,
    html: it.html || '', author: it.author, resurrected: true, archived: articleArchiveUrl(f, it.link), read: false,
  }));
}
