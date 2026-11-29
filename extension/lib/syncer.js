// Glue between the local store, the device key and chrome.storage.sync.
// The device key lives in chrome.storage.local ONLY. It is never written to the sync store.
import { generateKeyBytes, bytesToB64, b64ToBytes, keyToPairingCode, pairingCodeToKey, shortHash } from '../../core/crypto.js';
import { writeSync, readSync, merge, mergeMarks, SyncKeyError, PREFIX } from '../../core/sync.js';
import { getSyncState, applySyncState } from './store.js';

const L = () => chrome.storage.local;

/** Returns the device key bytes, creating one on first use. */
export async function ensureKey() {
  const { deviceKey } = await L().get('deviceKey');
  if (deviceKey) return b64ToBytes(deviceKey);
  const key = generateKeyBytes();
  await L().set({ deviceKey: bytesToB64(key) });
  return key;
}

export async function getPairingCode() {
  return keyToPairingCode(await ensureKey());
}

/**
 * Adopt another device's key (the one-time transfer), then join its data.
 * Joining is a union: the synced feed list is kept whole, and feeds that exist only on this
 * computer are added to it. A plain "newest copy wins" merge here would let a freshly installed
 * computer replace the user's real feed list with its own, on every device.
 */
export async function adoptPairingCode(code) {
  const key = await pairingCodeToKey(code);
  await L().set({ deviceKey: bytesToB64(key), lastPushedFp: '' });
  if (!(await isEnabled())) return { ok: true, message: 'Key saved. Sync is off on this computer.' };
  try {
    let remote;
    try {
      remote = await readSync(chrome.storage.sync, key);
    } catch (e) {
      if (!(e instanceof SyncKeyError)) throw e;
      // The copy in the sync area can't be opened with the code the person just typed: it was left by
      // this computer before pairing (sealed with its own first key) or by an old pairing. The other
      // computer's data would open with this key, so this isn't it. The adopted key wins: claim the area.
      return claim(await getSyncState(), key);
    }
    if (remote) await applySyncState(join(await getSyncState(), remote));
    return push(await getSyncState());
  } catch (e) {
    const message = e instanceof SyncKeyError ? e.message : `Sync failed: ${e.message}. Your data is safe on this device.`;
    return setStatus({ ok: false, message });
  }
}

/** Union of two copies. The synced copy's details win for a feed both have. */
export function join(local, remote) {
  const feeds = new Map(local.feeds.map((f) => [f.url, f]));
  for (const f of remote.feeds) feeds.set(f.url, { ...feeds.get(f.url), ...f });
  return {
    feeds: [...feeds.values()],
    folders: [...new Set([...remote.folders, ...local.folders])],
    marks: mergeMarks(remote.marks, local.marks),
    saves: mergeMarks(remote.saves || [], local.saves || []),
    updated: Math.max(Date.now(), local.updated + 1, remote.updated + 1), // the joined list is now the newest
  };
}

export async function isEnabled() {
  const { syncEnabled } = await L().get('syncEnabled');
  return syncEnabled !== false;
}

export async function setEnabled(on) {
  await L().set({ syncEnabled: !!on });
  if (on) await pull();
}

async function setStatus(result) {
  await L().set({ syncStatus: { ok: !!result.ok, message: result.message, at: Date.now(), droppedMarks: result.droppedMarks || 0 } });
  return result;
}

export const NOTHING_TO_SYNC = 'Nothing to sync yet: this computer has no feeds, read marks or saved articles. Sync starts when you add a feed.';
const isEmpty = (st) => !st || (!st.feeds.length && !st.folders.length && !st.marks.length && !(st.saves || []).length);

async function fingerprint(state) {
  return shortHash(JSON.stringify([state.feeds.map((f) => [f.url, f.kind, f.folder]), state.folders, [...(state.saves || [])].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map((x) => [x[0], x[1], x[2]]), [...state.marks].sort((a, b) => (a[0] < b[0] ? -1 : 1))]));
}

async function push(state) {
  const key = await ensureKey();
  // Never overwrite data that belongs to another key (a new device that hasn't been paired yet).
  let remote;
  try {
    remote = await readSync(chrome.storage.sync, key);
  } catch (e) {
    if (e instanceof SyncKeyError) return setStatus({ ok: false, message: e.message });
    throw e;
  }
  // Nothing here and nothing (or only an empty copy) there: don't write an empty copy that would claim
  // the area before any data exists, and don't call it "Synced."
  if (isEmpty(state) && isEmpty(remote)) return setStatus({ ok: true, message: NOTHING_TO_SYNC });
  const result = await writeSync(chrome.storage.sync, state, key);
  if (result.ok) await L().set({ lastPushedFp: await fingerprint(state) });
  return setStatus(result);
}

/** Pairing over an unreadable copy: write this computer's data with the adopted key, whatever was there. */
async function claim(state, key) {
  const result = await writeSync(chrome.storage.sync, state, key);
  if (!result.ok) return setStatus(result);
  await L().set({ lastPushedFp: await fingerprint(state) });
  return setStatus({ ...result, message: 'Paired. The synced copy that was here could not be opened with this code (it was left before pairing), so it was replaced with this computer\'s data, locked with the shared key.' });
}

/**
 * Settings, "Clear synced data": remove this extension's copy from the sync area (other data there is
 * left alone). Nothing on this computer changes. The next sync writes a fresh copy.
 */
export async function clearSyncedData() {
  const all = await chrome.storage.sync.get(null);
  const ours = Object.keys(all).filter((k) => k.startsWith(PREFIX));
  if (ours.length) await chrome.storage.sync.remove(ours);
  await L().set({ lastPushedFp: '' });
  return setStatus({ ok: true, message: 'Synced data cleared. Your feeds and articles on this computer are untouched. To join another computer, enter its pairing code; otherwise the next change here writes a fresh synced copy.' });
}

/** Call after any local change. */
export async function pushNow() {
  if (!(await isEnabled())) return { ok: true, message: 'Sync is off.' };
  try {
    return await push(await getSyncState());
  } catch (e) {
    return setStatus({ ok: false, message: `Sync failed: ${e.message}. Your data is safe on this device.` });
  }
}

/** Fetch the synced copy, decrypt it, merge it in, and push back only if we have something new. */
export async function pull() {
  if (!(await isEnabled())) return { ok: true, message: 'Sync is off.' };
  try {
    const key = await ensureKey();
    const local = await getSyncState();
    const remote = await readSync(chrome.storage.sync, key);
    if (!remote) return push(local);
    const merged = merge(local, remote);
    await applySyncState(merged);
    const fp = await fingerprint(merged);
    const { lastPushedFp } = await L().get('lastPushedFp');
    if (fp !== lastPushedFp) return push(merged);
    return setStatus({ ok: true, message: isEmpty(merged) ? NOTHING_TO_SYNC : 'Synced.' });
  } catch (e) {
    const message = e instanceof SyncKeyError ? e.message : `Sync failed: ${e.message}. Your data is safe on this device.`;
    return setStatus({ ok: false, message });
  }
}

export async function getStatus() {
  const { syncStatus } = await L().get('syncStatus');
  return syncStatus || null;
}
