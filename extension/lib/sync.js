// Private sync. The ONLY function that writes to chrome.storage.sync is writeSync(),
// and it only ever writes the output of sealJson(): compressed, AES-GCM encrypted, base64.
// There is no plain-text metadata in the sync store, not even a chunk count.

import { sealJson, openJson } from './crypto.js';

export const PREFIX = 'fr.';
export const CHUNK_CHARS = 7000; // chrome.storage.sync allows 8192 bytes per item
export const BUDGET_BYTES = 90000; // chrome.storage.sync allows 102400 in total; keep headroom

export class SyncKeyError extends Error {}

/** The logical state that syncs. Everything here is encrypted before it leaves this module. */
export function emptyState() {
  return { feeds: [], folders: [], read: [], starred: [], updated: 0 };
}

function toPayload(state, keepRead, keepStarred) {
  return {
    v: 1,
    ts: state.updated,
    feeds: state.feeds.map((f) => ({ u: f.url, t: f.title || '', k: f.kind || 'blog', f: f.folder || '' })),
    folders: state.folders,
    // arrays are ordered oldest -> newest, so we keep the tail
    read: keepRead ? state.read.slice(-keepRead) : [],
    starred: keepStarred ? state.starred.slice(-keepStarred) : [],
  };
}

function fromPayload(p) {
  return {
    feeds: (p.feeds || []).map((f) => ({ url: f.u, title: f.t, kind: f.k, folder: f.f })),
    folders: p.folders || [],
    read: p.read || [],
    starred: p.starred || [],
    updated: p.ts || 0,
  };
}

function chunkItems(sealed) {
  const items = {};
  for (let i = 0, n = 0; i < sealed.length; i += CHUNK_CHARS, n++) items[PREFIX + n] = sealed.slice(i, i + CHUNK_CHARS);
  return items;
}

// chrome counts key length + JSON-encoded value length
function sizeOf(items) {
  return Object.entries(items).reduce((s, [k, v]) => s + k.length + JSON.stringify(v).length, 0);
}

/**
 * Encrypt the state and cut it into chunks, shrinking the oldest read history first
 * until it fits the budget. The feed list is never shrunk.
 */
export async function pack(state, keyBytes, budget = BUDGET_BYTES) {
  const attempt = async (r, s) => {
    const items = chunkItems(await sealJson(keyBytes, toPayload(state, r, s)));
    return { items, bytes: sizeOf(items) };
  };

  let keepRead = state.read.length;
  let keepStarred = state.starred.length;
  let best = await attempt(keepRead, keepStarred);

  if (best.bytes > budget) {
    // Binary search the largest read history that fits.
    let lo = 0, hi = keepRead, found = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const a = await attempt(mid, keepStarred);
      if (a.bytes <= budget) { found = { mid, a }; lo = mid + 1; } else hi = mid - 1;
    }
    if (found) {
      keepRead = found.mid;
      best = found.a;
    } else {
      // Even with no read history it does not fit: trim starred, newest kept.
      keepRead = 0;
      lo = 0; hi = keepStarred;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const a = await attempt(0, mid);
        if (a.bytes <= budget) { found = { mid, a }; lo = mid + 1; } else hi = mid - 1;
      }
      if (!found) return { fits: false, bytes: (await attempt(0, 0)).bytes, droppedRead: state.read.length, droppedStarred: state.starred.length };
      keepStarred = found.mid;
      best = found.a;
    }
  }
  return {
    fits: true,
    items: best.items,
    bytes: best.bytes,
    droppedRead: state.read.length - keepRead,
    droppedStarred: state.starred.length - keepStarred,
  };
}

/** Plain-words status for the settings page. Never silent about trimming or failure. */
export function describe(result) {
  if (!result.ok) return result.message;
  const parts = ['Synced'];
  if (result.droppedRead || result.droppedStarred) {
    const bits = [];
    if (result.droppedRead) bits.push(`the oldest ${result.droppedRead} read marks`);
    if (result.droppedStarred) bits.push(`the oldest ${result.droppedStarred} stars`);
    return `Sync is nearly full, so ${bits.join(' and ')} were left out of the synced copy. Your feed list is intact, and everything is still on this device.`;
  }
  return parts[0] + '.';
}

/** Encrypt, then write to the sync store. `area` is chrome.storage.sync (or a test double). */
export async function writeSync(area, state, keyBytes) {
  const packed = await pack(state, keyBytes);
  if (!packed.fits) {
    return {
      ok: false,
      message: `Your feed list alone is too large for Chrome's sync storage (${packed.bytes} bytes against a ${BUDGET_BYTES} byte limit), so nothing was synced. Your feeds are safe on this device. Remove some feeds to turn sync back on.`,
    };
  }
  const existing = await area.get(null);
  const stale = Object.keys(existing).filter((k) => k.startsWith(PREFIX) && !(k in packed.items));
  try {
    await area.set(packed.items);
  } catch {
    // Old chunks plus new chunks may briefly exceed the quota. Clear ours and retry once.
    try {
      if (stale.length) await area.remove(stale);
      await area.set(packed.items);
      stale.length = 0;
    } catch (e2) {
      return { ok: false, message: `Sync failed: ${e2.message || e2}. Your data is safe on this device.` };
    }
  }
  if (stale.length) await area.remove(stale);
  const result = { ok: true, droppedRead: packed.droppedRead, droppedStarred: packed.droppedStarred, bytes: packed.bytes };
  result.message = describe(result);
  return result;
}

/** Read and decrypt. Returns null when nothing has been synced yet. */
export async function readSync(area, keyBytes) {
  const all = await area.get(null);
  const keys = Object.keys(all)
    .filter((k) => k.startsWith(PREFIX))
    .sort((a, b) => parseInt(a.slice(PREFIX.length), 10) - parseInt(b.slice(PREFIX.length), 10));
  if (!keys.length) return null;
  try {
    return fromPayload(await openJson(keyBytes, keys.map((k) => all[k]).join('')));
  } catch {
    throw new SyncKeyError('The synced data was encrypted with a different key. Enter the pairing code from your other device.');
  }
}

/**
 * Merge a remote copy into the local one.
 * Feed list, folders and stars: the copy with the newer `updated` wins (`updated` only moves when
 * those change, not on read marks). Read marks: union, so nothing read is lost.
 */
export function merge(local, remote) {
  if (!remote) return local;
  const newer = remote.updated > local.updated ? remote : local;
  const union = (a, b) => [...new Set([...a, ...b])];
  return {
    feeds: newer.feeds,
    folders: newer.folders,
    read: union(remote.read, local.read),
    starred: newer.starred,
    updated: Math.max(local.updated, remote.updated),
  };
}
