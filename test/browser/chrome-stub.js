// Browser-review helper, not shipped. Stands in for the chrome.* extension APIs so the real
// extension pages (reader, popup, options) can be opened in an ordinary browser tab for a visual
// and usability check. Storage is kept in memory; IndexedDB, WebCrypto and the DOM are the real ones.
(() => {
  if (window.chrome && window.chrome.runtime && window.chrome.runtime.id) return; // a real extension
  const listeners = [];
  const area = (name) => {
    const data = {};
    return {
      async get(keys) {
        if (keys === null || keys === undefined) return structuredClone(data);
        const out = {};
        for (const k of [].concat(keys)) if (k in data) out[k] = structuredClone(data[k]);
        return out;
      },
      async set(items) {
        const changes = {};
        for (const [k, v] of Object.entries(items)) { changes[k] = { oldValue: data[k], newValue: v }; data[k] = structuredClone(v); }
        listeners.forEach((fn) => fn(changes, name));
      },
      async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
    };
  };
  window.__notifications = [];
  window.chrome = {
    storage: { local: area('local'), sync: area('sync'), onChanged: { addListener: (fn) => listeners.push(fn) } },
    runtime: { getURL: (p) => new URL('/extension/' + p, location.origin).href, id: undefined },
    tabs: { create: async ({ url }) => { window.__openedTab = url; } },
    notifications: { create: async (id, o) => { window.__notifications.push({ id, ...o }); return id; } },
  };
})();
