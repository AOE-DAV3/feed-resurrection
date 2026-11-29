// Loaded as a plain script in each page's <head>, before anything is drawn, so a page never flashes
// the wrong theme. It only reads the saved choice; lib/theme.js handles changing it.
(function () {
  try {
    var t = localStorage.getItem('fr-theme');
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  } catch (_) { /* storage unavailable: follow the system */ }
})();
