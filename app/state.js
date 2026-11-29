// The web app's own state: read marks and the read-later vault, on this browser only (localStorage,
// fr.web.* keys). Single-device and simple on purpose: the web app has no accounts and no sync.
const KEY_READ = 'fr.web.read';
const KEY_SAVED = 'fr.web.saved';
export const PAYLOAD_APP = 'feed-resurrection-web';

/** localStorage when the browser allows it; otherwise memory for this visit only. */
function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

export function createState(storage = globalThis.localStorage) {
  let store = storage;
  try { store.setItem('fr.web.probe', '1'); store.removeItem('fr.web.probe'); } catch { store = memoryStorage(); }
  const load = (k, fallback) => { try { const v = JSON.parse(store.getItem(k)); return v ?? fallback; } catch { return fallback; } };
  const keep = (k, v) => { try { store.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked: this visit only */ } };

  let read = new Set(load(KEY_READ, []).filter((x) => typeof x === 'string'));
  let saved = load(KEY_SAVED, []).filter((x) => x && typeof x.id === 'string');

  return {
    isRead: (id) => read.has(id),
    setRead(id, value = true) {
      if (value) read.add(id); else read.delete(id);
      keep(KEY_READ, [...read]);
    },
    readIds: () => [...read],

    isSaved: (id) => saved.some((s) => s.id === id),
    /** Most recently saved first. */
    saved: () => [...saved],
    save(a) {
      if (saved.some((s) => s.id === a.id)) return;
      saved.unshift({ id: a.id, title: a.title || '(untitled)', link: a.link || '', source: a.source || '', date: a.date ?? null, savedAt: Date.now() });
      keep(KEY_SAVED, saved);
    },
    unsave(id) {
      saved = saved.filter((s) => s.id !== id);
      keep(KEY_SAVED, saved);
    },

    /** What goes into a .resurrect file: the feeds on the page, read marks and the vault. No articles. */
    exportPayload(feeds) {
      return {
        app: PAYLOAD_APP,
        version: 1,
        exportedAt: new Date().toISOString(),
        feeds: feeds.map((f) => ({ url: f.url, name: f.name, kind: f.kind })),
        read: [...read],
        saved: [...saved],
      };
    },

    /** Check a decrypted file's shape. Writes nothing. Returns { ok, payload } or { ok: false, message }. */
    validatePayload(p) {
      const bad = (message) => ({ ok: false, message });
      if (!p || typeof p !== 'object' || p.app !== PAYLOAD_APP) return bad("This file opened, but it isn't from the Feed Resurrection web app.");
      if (!Array.isArray(p.feeds) || !Array.isArray(p.read) || !Array.isArray(p.saved)) return bad('This file is missing parts it needs (feeds, read marks or saved articles).');
      const feeds = p.feeds.filter((f) => f && typeof f.url === 'string' && /^https?:\/\//i.test(f.url));
      return {
        ok: true,
        payload: {
          feeds: feeds.map((f) => ({ url: f.url, name: typeof f.name === 'string' ? f.name : '', kind: typeof f.kind === 'string' ? f.kind : '' })),
          read: p.read.filter((x) => typeof x === 'string'),
          saved: p.saved.filter((s) => s && typeof s.id === 'string').map((s) => ({ id: s.id, title: String(s.title || '(untitled)'), link: String(s.link || ''), source: String(s.source || ''), date: typeof s.date === 'number' ? s.date : null, savedAt: typeof s.savedAt === 'number' ? s.savedAt : Date.now() })),
        },
      };
    },

    /** Replace read marks and the vault with a validated file's (D7). Call only after its feeds have landed. */
    applyPayload(payload) {
      read = new Set(payload.read);
      saved = [...payload.saved];
      keep(KEY_READ, [...read]);
      keep(KEY_SAVED, saved);
    },
  };
}
