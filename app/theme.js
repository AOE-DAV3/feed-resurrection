// Light, dark or match the system: the same pattern and the same key ('fr-theme') as the extension.
// A tiny script in index.html's <head> applies the saved choice before the page draws.
export const THEMES = ['system', 'light', 'dark'];
const KEY = 'fr-theme';

export function getTheme(storage = globalThis.localStorage) {
  try { const t = storage.getItem(KEY); return THEMES.includes(t) ? t : 'system'; } catch { return 'system'; }
}

export function applyTheme(t, root = globalThis.document?.documentElement) {
  if (!root) return;
  if (t === 'light' || t === 'dark') root.setAttribute('data-theme', t);
  else root.removeAttribute('data-theme');
}

export function setTheme(t, storage = globalThis.localStorage) {
  const theme = THEMES.includes(t) ? t : 'system';
  try { if (theme === 'system') storage.removeItem(KEY); else storage.setItem(KEY, theme); } catch { /* still applies to this page */ }
  applyTheme(theme);
  return theme;
}

export function mountThemePicker(select) {
  select.value = getTheme();
  select.addEventListener('change', () => { select.value = setTheme(select.value); });
}
