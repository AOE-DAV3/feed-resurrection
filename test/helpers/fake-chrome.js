// Stand-ins for chrome.storage and friends, plus a way to switch between simulated devices.
import { createFakeIndexedDB } from './fake-idb.js';
import { _resetDb } from '../../extension/lib/store.js';

/** chrome.storage.sync with Chrome's real limits. Shared by every device in a test. */
export function fakeSyncArea({ quota = 102400, perItem = 8192, maxItems = 512 } = {}) {
  const data = {};
  const size = (o) => Object.entries(o).reduce((s, [k, v]) => s + k.length + JSON.stringify(v).length, 0);
  return {
    data,
    writes: 0,
    async get() { return structuredClone(data); },
    async set(items) {
      for (const [k, v] of Object.entries(items)) if (k.length + JSON.stringify(v).length > perItem) throw new Error('QUOTA_BYTES_PER_ITEM quota exceeded');
      const next = { ...data, ...items };
      if (size(next) > quota) throw new Error('QUOTA_BYTES quota exceeded');
      if (Object.keys(next).length > maxItems) throw new Error('MAX_ITEMS quota exceeded');
      Object.assign(data, structuredClone(items));
      this.writes++;
    },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  };
}

export function fakeLocalArea() {
  const data = {};
  return {
    data,
    async get(keys) {
      if (keys === null || keys === undefined) return structuredClone(data);
      const out = {};
      for (const k of [].concat(keys)) if (k in data) out[k] = structuredClone(data[k]);
      return out;
    },
    async set(items) { Object.assign(data, structuredClone(items)); },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  };
}

export function makeDevice(sync) {
  return { idb: createFakeIndexedDB(), local: fakeLocalArea(), sync, notifications: [] };
}

/** Run `fn` as if this device were the browser: its own database, its own local storage. */
export async function as(device, fn) {
  globalThis.indexedDB = device.idb;
  globalThis.chrome = {
    storage: { local: device.local, sync: device.sync },
    runtime: { getURL: (p) => `chrome-extension://test/${p}` },
    notifications: { create: async (id, opts) => { device.notifications.push({ id, ...opts }); return id; } },
  };
  _resetDb();
  return fn();
}
