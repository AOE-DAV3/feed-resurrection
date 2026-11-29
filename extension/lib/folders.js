// Folder rules and sidebar grouping. Pure functions, so they can be tested without a page.

export const UNFILED = 'Unfiled';
export const MAX_FOLDER_NAME = 40;

/** Tidy a folder name: trim, single spaces, at most MAX_FOLDER_NAME characters. */
export function cleanFolderName(name) {
  return String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_FOLDER_NAME).trim();
}

const same = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

/**
 * Check a name for a new or renamed folder. Returns { ok, name } or { ok: false, message } in plain words.
 * `except` is the folder being renamed (it may keep its own name, or change only its capitals).
 */
export function checkFolderName(name, existing, except = null) {
  const clean = cleanFolderName(name);
  if (!clean) return { ok: false, message: 'Give the folder a name.' };
  if (same(clean, UNFILED)) return { ok: false, message: `"${UNFILED}" is where feeds without a folder go. Choose another name.` };
  const clash = existing.find((f) => same(f, clean) && f !== except);
  if (clash) return { ok: false, message: `There is already a folder called "${clash}".` };
  return { ok: true, name: clean };
}

/**
 * Group feeds for the sidebar: every folder in the user's order (empty ones too), then Unfiled.
 * A feed whose folder isn't in the list (for example from an import) still gets its folder shown.
 * Each group carries its unread total.
 */
export function groupFeeds(feeds, folders, counts = {}) {
  const names = [...folders];
  for (const f of feeds) if (f.folder && !names.some((n) => n === f.folder)) names.push(f.folder);
  const byTitle = (a, b) => (a.title || a.url).localeCompare(b.title || b.url);
  const groups = names.map((name) => {
    const list = feeds.filter((f) => f.folder === name).sort(byTitle);
    return { name, feeds: list, unread: list.reduce((n, f) => n + (counts[f.url] || 0), 0), unfiled: false };
  });
  const loose = feeds.filter((f) => !f.folder || !names.includes(f.folder)).sort(byTitle);
  if (loose.length) groups.push({ name: UNFILED, feeds: loose, unread: loose.reduce((n, f) => n + (counts[f.url] || 0), 0), unfiled: true });
  return groups;
}
