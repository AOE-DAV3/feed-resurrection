// Glue between the local store, the device key and chrome.storage.sync.
// The device key lives in chrome.storage.local ONLY. It is never written to the sync store.
import { generateKeyBytes, bytesToB64, b64ToBytes, keyToPairingCode, pairingCodeToKey, shortHash } from './crypto.js';
import { writeSync, readSync, merge, SyncKeyError } from './sync.js';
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

/** Adopt another device's key (the one-time transfer), then pull its data. */
export async function adoptPairingCode(code) {
  const key = await pairingCodeToKey(code);
  await L().set({ deviceKey: bytesToB64(key), lastPushedFp: '' });
  return pull();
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
  await L().set({ syncStatus: { ok: !!result.ok, message: result.message, at: Date.now(), droppedRead: result.droppedRead || 0 } });
  return result;
}

async function fingerprint(state) {
  return shortHash(JSON.stringify([state.feeds.map((f) => [f.url, f.kind, f.folder]), state.folders, state.starred, [...state.read].sort()]));
}

async function push(state) {
  const key = await ensureKey();
  // Never overwrite data that belongs to another key (a new device that hasn't been paired yet).
  try {
    await readSync(chrome.storage.sync, key);
  } catch (e) {
    if (e instanceof SyncKeyError) return setStatus({ ok: false, message: e.message });
    throw e;
  }
  const result = await writeSync(chrome.storage.sync, state, key);
  if (result.ok) await L().set({ lastPushedFp: await fingerprint(state) });
  return setStatus(result);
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
    return setStatus({ ok: true, message: 'Synced.' });
  } catch (e) {
    const message = e instanceof SyncKeyError ? e.message : `Sync failed: ${e.message}. Your data is safe on this device.`;
    return setStatus({ ok: false, message });
  }
}

export async function getStatus() {
  const { syncStatus } = await L().get('syncStatus');
  return syncStatus || null;
}
