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
      const rowsWhere = (idx, key) => [...s.rows.values()].filter((r) => r[s.indexes.get(idx)] === key);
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
    open(name) {
      const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      setTimeout(() => {
        let db = databases.get(name);
        const isNew = !db;
        if (isNew) { db = { stores: new Map() }; databases.set(name, db); }
        const handle = {
          createObjectStore(storeName, { keyPath }) {
            const s = { keyPath, rows: new Map(), indexes: new Map() };
            db.stores.set(storeName, s);
            return { createIndex: (idxName, path) => s.indexes.set(idxName, path) };
          },
          transaction: (names) => makeTx(db, [].concat(names)),
        };
        req.result = handle;
        if (isNew) req.onupgradeneeded?.({ target: req });
        req.onsuccess?.({ target: req });
      }, 0);
      return req;
    },
  };
}
