// Private sync. The ONLY function that writes to chrome.storage.sync is writeSync(),
// and it only ever writes the output of sealJson(): compressed, AES-GCM encrypted, base64.
// There is no plain-text metadata in the sync store, not even a chunk count.

import { sealJson, openJson } from './crypto.js';

export const PREFIX = 'fr.';
export const CHUNK_CHARS = 7000; // chrome.storage.sync allows 8192 bytes per item
export const BUDGET_BYTES = 90000; // chrome.storage.sync allows 102400 in total; keep headroom

export class SyncKeyError extends Error {}

/**
 * The logical state that syncs. Everything here is encrypted before it leaves this module.
 * marks: [hash, v, t] where v is 1 (read) or 0 (unread) and t is minutes since the epoch.
 * Keeping the unread marks as well as the read ones is what lets "mark unread" travel
 * between devices. Per article, the mark with the latest t wins.
 * saves: [hash, v, t, info] the same way, for "save for later": v is 1 (saved) or 0 (removed).
 * A saved entry carries info { t: title, l: link, s: source, d: date } so a computer that hasn't
 * downloaded the article can still list it. Like everything here, it is encrypted before writing.
 */
export function emptyState() {
  return { feeds: [], folders: [], marks: [], saves: [], updated: 0 };
}

/** Older copies (and older devices) synced a plain list of starred hashes: those become saves. */
const savesOf = (p) => p.saves || (p.starred || []).map((h) => [h, 1, 0]);

export const nowMinutes = () => Math.floor(Date.now() / 60000);

// One short string per mark: 8 hash chars, one digit, minutes in base 36.
const encodeMark = ([h, v, t]) => `${h}${v ? 1 : 0}${t.toString(36)}`;
const decodeMark = (s) => [s.slice(0, 8), s[8] === '1' ? 1 : 0, parseInt(s.slice(9), 36) || 0];

function toPayload(state, keepMarks, keepSaves) {
  return {
    v: 3,
    ts: state.updated,
    feeds: state.feeds.map((f) => ({ u: f.url, t: f.title || '', k: f.kind || 'blog', f: f.folder || '' })),
    folders: state.folders,
    // arrays are ordered oldest -> newest, so we keep the tail
    marks: keepMarks ? state.marks.slice(-keepMarks).map(encodeMark) : [],
    saves: keepSaves ? state.saves.slice(-keepSaves) : [],
  };
}

function fromPayload(p) {
  return {
    feeds: (p.feeds || []).map((f) => ({ url: f.u, title: f.t, kind: f.k, folder: f.f })),
    folders: p.folders || [],
    marks: (p.marks || []).map(decodeMark),
    saves: savesOf(p),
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
 * Encrypt the state and cut it into chunks, shrinking the oldest marks first
 * until it fits the budget. The feed list is never shrunk.
 */
export async function pack(state, keyBytes, budget = BUDGET_BYTES) {
  const attempt = async (m, s) => {
    const items = chunkItems(await sealJson(keyBytes, toPayload(state, m, s)));
    return { items, bytes: sizeOf(items) };
  };

  let keepMarks = state.marks.length;
  let keepSaves = state.saves.length;
  let best = await attempt(keepMarks, keepSaves);

  if (best.bytes > budget) {
    // Binary search the largest mark history that fits.
    let lo = 0, hi = keepMarks, found = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const a = await attempt(mid, keepSaves);
      if (a.bytes <= budget) { found = { mid, a }; lo = mid + 1; } else hi = mid - 1;
    }
    if (found) {
      keepMarks = found.mid;
      best = found.a;
    } else {
      // Even with no marks it does not fit: trim the oldest saves, newest kept.
      keepMarks = 0;
      lo = 0; hi = keepSaves;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const a = await attempt(0, mid);
        if (a.bytes <= budget) { found = { mid, a }; lo = mid + 1; } else hi = mid - 1;
      }
      if (!found) return { fits: false, bytes: (await attempt(0, 0)).bytes, droppedMarks: state.marks.length, droppedSaves: state.saves.length };
      keepSaves = found.mid;
      best = found.a;
    }
  }
  return {
    fits: true,
    items: best.items,
    bytes: best.bytes,
    droppedMarks: state.marks.length - keepMarks,
    droppedSaves: state.saves.length - keepSaves,
  };
}

/** Plain-words status for the settings page. Never silent about trimming or failure. */
export function describe(result) {
  if (!result.ok) return result.message;
  if (result.droppedMarks || result.droppedSaves) {
    const bits = [];
    if (result.droppedMarks) bits.push(`the oldest ${result.droppedMarks} read/unread marks`);
    if (result.droppedSaves) bits.push(`the oldest ${result.droppedSaves} saved articles`);
    return `Sync is nearly full, so ${bits.join(' and ')} were left out of the synced copy. Your feed list is intact, and everything is still on this device.`;
  }
  return 'Synced.';
}

const isQuotaError = (e) => /quota|MAX_ITEMS|MAX_WRITE/i.test(String(e?.message || e));

/** Encrypt, then write to the sync store. `area` is chrome.storage.sync (or a test double). */
export async function writeSync(area, state, keyBytes) {
  let packed = await pack(state, keyBytes);
  if (!packed.fits) {
    return {
      ok: false,
      message: `Your feed list alone is too large for Chrome's sync storage (${packed.bytes} bytes against a ${BUDGET_BYTES} byte limit), so nothing was synced. Your feeds are safe on this device. Remove some feeds to turn sync back on.`,
    };
  }
  const existing = await area.get(null);
  const previous = Object.fromEntries(Object.entries(existing).filter(([k]) => k.startsWith(PREFIX)));
  let removedPrevious = false;
  let lastError;

  // If Chrome says the store is full, make room: first by clearing our old copy, then by
  // shrinking the oldest read/unread marks further. The feed list itself is never shrunk.
  for (const share of [1, 1, 0.75, 0.5, 0.25, 0.1]) {
    if (share < 1) {
      packed = await pack(state, keyBytes, Math.floor(BUDGET_BYTES * share));
      if (!packed.fits) break;
    }
    try {
      await area.set(packed.items);
      lastError = null;
      break;
    } catch (e) {
      lastError = e;
      if (!isQuotaError(e)) break;
      if (!removedPrevious && Object.keys(previous).length) {
        await area.remove(Object.keys(previous)); // our own old chunks may be what's in the way
        removedPrevious = true;
      }
    }
  }

  if (lastError) {
    // Put the previous synced copy back, so a failed write never leaves the other devices with nothing.
    if (removedPrevious) { try { await area.set(previous); } catch { /* local data is intact regardless */ } }
    return { ok: false, message: `Sync failed: ${lastError.message || lastError}. Your data is safe on this device, and the last synced copy was kept.` };
  }
  const stale = Object.keys(previous).filter((k) => !(k in packed.items));
  if (stale.length && !removedPrevious) await area.remove(stale);
  const result = { ok: true, droppedMarks: packed.droppedMarks, droppedSaves: packed.droppedSaves, bytes: packed.bytes };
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
 * Merge read/unread marks. Per article the latest mark wins, so reading on one device and
 * un-reading on another settles on whichever happened last. On a tie, "read" wins.
 */
export function mergeMarks(a, b) {
  const best = new Map();
  for (const m of [...a, ...b]) {
    const cur = best.get(m[0]);
    if (!cur || m[2] > cur[2] || (m[2] === cur[2] && m[1] > cur[1])) best.set(m[0], m);
  }
  return [...best.values()].sort((x, y) => x[2] - y[2]);
}

/**
 * Merge a remote copy into the local one.
 * Feed list and folders: the copy with the newer `updated` wins (`updated` only moves when those
 * change). Read/unread marks and saves: merged per article, the latest action wins.
 */
export function merge(local, remote) {
  if (!remote) return local;
  const newer = remote.updated > local.updated ? remote : local;
  return {
    feeds: newer.feeds,
    folders: newer.folders,
    marks: mergeMarks(remote.marks, local.marks),
    saves: mergeMarks(savesOf(remote), savesOf(local)),
    updated: Math.max(local.updated, remote.updated),
  };
}
