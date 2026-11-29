// Light, dark, or follow the system. The choice is kept per computer (localStorage, shared by every
// extension page) and is not synced. "system" is the default.
export const THEMES = ['system', 'light', 'dark'];
const KEY = 'fr-theme';

export function getTheme() {
  try {
    const t = localStorage.getItem(KEY);
    return THEMES.includes(t) ? t : 'system';
  } catch {
    return 'system';
  }
}

export function applyTheme(t, root = document.documentElement) {
  if (t === 'light' || t === 'dark') root.setAttribute('data-theme', t);
  else root.removeAttribute('data-theme');
}

export function setTheme(t) {
  const theme = THEMES.includes(t) ? t : 'system';
  try {
    if (theme === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch { /* still apply it to this page */ }
  applyTheme(theme);
  return theme;
}

/** Wire a <select> with options system/light/dark. Other open extension pages follow along. */
export function mountThemePicker(select) {
  select.value = getTheme();
  select.addEventListener('change', () => { select.value = setTheme(select.value); });
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY && e.key !== null) return;
    const t = getTheme();
    applyTheme(t);
    select.value = t;
  });
}

/** Pages without a picker still follow a change made in another window. */
export function followTheme() {
  window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) applyTheme(getTheme()); });
}
