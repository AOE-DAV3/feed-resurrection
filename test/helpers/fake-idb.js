// A small in-memory IndexedDB, enough for extension/lib/store.js: object stores with a keyPath,
// simple indexes, get/put/delete/getAll, and transactions that complete when their requests are done.

export function createFakeIndexedDB() {
  const databases = new Map(); // name -> { stores: Map(name -> { keyPath, rows: Map, indexes: Map }) }

  function makeTx(db, names) {
    const tx = { pending: 0, done: false, oncomplete: null, onerror: null, onabort: null, error: null };
    const check = () => setTimeout(() => {
      if (tx.pending === 0 && !tx.done) { tx.done = true; tx.oncomplete?.(); }
    }, 0);
    const settle = () => { tx.pending--; check(); };
    // Like real IndexedDB, a transaction that never makes a request still completes.
    check();
    const request = (exec) => {
      const req = { result: undefined, error: null, onsuccess: null, onerror: null };
      tx.pending++;
      Promise.resolve().then(() => {
        try {
          req.result = exec();
        } catch (e) {
          req.error = e;
          tx.error = e;
          req.onerror?.({ target: req });
          tx.onerror?.({ target: tx });
          settle();
          return;
        }
        req.onsuccess?.({ target: req });
        settle();
      });
      return req;
    };
    tx.objectStore = (name) => {
      if (!names.includes(name)) throw new Error(`store ${name} is not in this transaction`);
      const s = db.stores.get(name);
      const keyOf = (v) => v[s.keyPath];
      // no key: every row, ordered by the index value then the primary key (as real IndexedDB does)
      const rowsWhere = (idx, key) => {
        const f = s.indexes.get(idx);
        const all = [...s.rows.values()];
        if (key === undefined) return all.sort((a, b) => (a[f] < b[f] ? -1 : a[f] > b[f] ? 1 : keyOf(a) < keyOf(b) ? -1 : 1));
        return all.filter((r) => r[f] === key);
      };
      return {
        get: (key) => request(() => (s.rows.has(key) ? structuredClone(s.rows.get(key)) : undefined)),
        put: (value) => request(() => { s.rows.set(keyOf(value), structuredClone(value)); return keyOf(value); }),
        delete: (key) => request(() => { s.rows.delete(key); }),
        getAll: () => request(() => [...s.rows.values()].map((r) => structuredClone(r))),
        index: (idx) => ({
          getAll: (key) => request(() => rowsWhere(idx, key).map((r) => structuredClone(r))),
          getAllKeys: (key) => request(() => rowsWhere(idx, key).map(keyOf)),
        }),
      };
    };
    return tx;
  }

  return {
    open(name, version = 1) {
      const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      setTimeout(() => {
        let db = databases.get(name);
        if (!db) { db = { stores: new Map(), version: 0 }; databases.set(name, db); }
        if (version < db.version) {
          req.error = Object.assign(new Error(`The requested version (${version}) is less than the existing version (${db.version}).`), { name: 'VersionError' });
          req.onerror?.({ target: req });
          return;
        }
        const handle = {
          get version() { return db.version; },
          objectStoreNames: { contains: (n) => db.stores.has(n) },
          createObjectStore(storeName, { keyPath }) {
            const s = { keyPath, rows: new Map(), indexes: new Map() };
            db.stores.set(storeName, s);
            return { createIndex: (idxName, path) => s.indexes.set(idxName, path) };
          },
          transaction: (names) => makeTx(db, [].concat(names)),
          close() {},
        };
        req.result = handle;
        if (version > db.version) {
          const oldVersion = db.version;
          db.version = version;
          req.onupgradeneeded?.({ target: req, oldVersion, newVersion: version });
        }
        req.onsuccess?.({ target: req });
      }, 0);
      return req;
    },
  };
}
