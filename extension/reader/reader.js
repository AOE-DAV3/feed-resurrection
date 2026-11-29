import { el, clear, formatDate, safeHref } from '../lib/dom.js';
import { mountThemePicker } from '../lib/theme.js';
import { sanitizeHtml } from '../lib/sanitize.js';
import { mountAddForm } from '../lib/addflow.js';
import { refreshAll } from '../lib/refresh.js';
import { assessAll, KINDS, KIND_LABELS } from '../lib/health.js';
import { renderHealth } from '../lib/healthview.js';
import {
  listFeeds, listFolders, listArticles, setRead, setStar, markAllRead, unreadCounts,
  updateFeed, removeFeed, searchArticles, upgradeSearchIndex, getArticle, warmSearch,
} from '../lib/store.js';
import { pushNow, pull, getStatus } from '../lib/syncer.js';
import { plainText, snippet } from '../lib/search.js';
import { markText, highlightTree, clearMarks } from '../lib/highlight.js';
import { exportSubscriptions } from '../lib/exportflow.js';

const $ = (id) => document.getElementById(id);
let view = { type: 'all', value: '' };
let articles = [];
let selected = -1;
let terms = []; // the current search, folded; empty when not searching
let openToken = 0; // the newest open() wins when keys are pressed quickly
const PAGE = 500; // rows drawn at a time; 'Show older articles' adds the next 500
let listLimit = PAGE;
let hasMore = false;
const narrow = () => window.matchMedia('(max-width: 700px)').matches;
let pushTimer;

const queuePush = () => { clearTimeout(pushTimer); pushTimer = setTimeout(() => pushNow().then(renderSyncLine), 3000); };

async function renderSyncLine() {
  const s = await getStatus();
  $('sync-line').textContent = s ? s.message : 'Sync: not run yet';
  $('sync-line').className = s && !s.ok ? 'err' : 'muted';
}

// ---- sidebar --------------------------------------------------------------------------------

function navItem(label, count, type, value, error) {
  const active = view.type === type && view.value === value;
  return el('button', {
    class: `item${active ? ' active' : ''}`, type: 'button', 'aria-current': active ? 'page' : null,
    dataset: { key: `${type}:${value}` }, title: error ? `Last refresh failed: ${error}` : null,
    onclick: () => { view = { type, value }; selected = -1; listLimit = PAGE; refresh(); },
  },
  el('span', {}, label, error ? el('span', { class: 'err-badge' }, 'failed') : null),
  count ? el('span', { class: 'count' }, String(count), el('span', { class: 'visually-hidden' }, ' unread')) : null);
}

async function renderNav() {
  const [feeds, folders, counts] = await Promise.all([listFeeds(), listFolders(), unreadCounts()]);
  const nav = clear($('nav'));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  nav.append(navItem('All articles', 0, 'all', ''), navItem('Unread', total, 'unread', ''), navItem('Starred', 0, 'starred', ''));
  const groups = [...folders.filter((f) => feeds.some((x) => x.folder === f)), ''];
  for (const g of groups) {
    const list = feeds.filter((f) => (f.folder || '') === g);
    if (!list.length) continue;
    nav.append(el('div', { class: 'group' }, g || 'Feeds'));
    if (g) {
      const n = list.reduce((s, f) => s + (counts[f.url] || 0), 0);
      nav.append(navItem(`All in ${g}`, n, 'folder', g));
    }
    for (const f of list) nav.append(navItem(f.title || f.url, counts[f.url] || 0, 'feed', f.url, f.lastError || ''));
  }
  if (!feeds.length) nav.append(el('p', { class: 'muted' }, 'No feeds yet. Add one to get started.'));
}

// ---- list -----------------------------------------------------------------------------------

async function renderList() {
  const q = $('search').value.trim();
  const feeds = await listFeeds();
  const count = $('result-count');
  if (q) {
    // Search looks across every feed, whatever is open in the sidebar.
    const r = await searchArticles(q, { limit: listLimit });
    articles = r.items;
    terms = r.terms;
    hasMore = r.total > r.items.length;
    $('title').textContent = 'Search results';
    count.textContent = !r.total ? '' : hasMore
      ? `${r.total} saved articles match. Showing the newest ${r.items.length}.`
      : `${r.total} saved ${r.total === 1 ? 'article matches' : 'articles match'}, newest first, from all feeds.`;
  } else {
    const opts = {};
    if (view.type === 'unread') opts.unread = true;
    if (view.type === 'starred') opts.starred = true;
    if (view.type === 'folder') opts.folder = view.value;
    if (view.type === 'feed') opts.feed = view.value;
    const rows = await listArticles({ ...opts, limit: listLimit + 1 }); // one extra tells us if there are more
    hasMore = rows.length > listLimit;
    articles = hasMore ? rows.slice(0, listLimit) : rows;
    if (terms.length) clearMarks($('detail')); // the open article loses its search highlights too
    terms = [];
    count.textContent = '';
    $('title').textContent = view.type === 'feed' ? (feeds.find((f) => f.url === view.value)?.title || 'Feed')
      : view.type === 'folder' ? view.value : view.type === 'unread' ? 'Unread' : view.type === 'starred' ? 'Starred' : 'All articles';
  }

  const ul = clear($('list'));
  ul.setAttribute('role', articles.length ? 'listbox' : 'list');
  if (!articles.length) {
    const noFeeds = !feeds.length;
    ul.append(el('li', { class: 'empty' }, emptyMessage({ q, noFeeds })));
    if (noFeeds && !q) showWelcome();
  }
  articles.forEach((a, i) => {
    const title = terms.length ? markText(a.title, terms) : a.title;
    const snip = terms.length ? snippet(plainText(a.html), terms) : '';
    ul.append(el('li', {
      role: 'option', id: `art-${i}`, class: `${a.read ? 'read' : ''}${i === selected ? ' sel' : ''}`,
      'aria-selected': i === selected ? 'true' : 'false', tabindex: i === rovingIndex() ? '0' : '-1',
      onclick: () => open(i, { focus: 'article' }),
    },
      el('span', { class: 'visually-hidden' }, a.read ? '' : 'Unread. '),
      el('div', { class: 't' }, title),
      snip ? el('div', { class: 'snip' }, markText(snip, terms)) : null,
      el('div', { class: 'meta' }, el('span', {}, a.source || ''), el('span', {}, formatDate(a.date)), a.starred ? el('span', { class: 'star' }, 'Starred') : null)));
  });
  $('more').hidden = !hasMore;
  $('more').textContent = q ? 'Show more results' : 'Show older articles';
  await renderFeedTools(feeds, !!q);
}

/** Draw the next PAGE rows (button, or j/arrow past the last row). */
async function showMore() {
  if (!hasMore) return false;
  listLimit += PAGE;
  await refresh(true);
  announce(`Showing ${articles.length} articles.`);
  return true;
}

async function renderFeedTools(feeds, searching = false) {
  const box = clear($('feed-tools'));
  box.hidden = view.type !== 'feed' || searching;
  if (box.hidden) return;
  const f = feeds.find((x) => x.url === view.value);
  if (!f) return;
  const kind = el('select', { 'aria-label': 'What is this?', onchange: async (e) => { await updateFeed(f.url, { kind: e.target.value }); queuePush(); } },
    KINDS.map((k) => el('option', { value: k, selected: k === f.kind }, KIND_LABELS[k])));
  const folders = await listFolders();
  const dl = el('datalist', { id: 'folder-list' }, folders.map((x) => el('option', { value: x })));
  const folder = el('input', { type: 'text', list: 'folder-list', value: f.folder || '', placeholder: 'Folder', 'aria-label': 'Folder' });
  const healthBox = el('div', { class: 'grow' });
  box.append(
    kind, folder, dl,
    el('button', { type: 'button', onclick: async () => { await updateFeed(f.url, { folder: folder.value.trim() }); queuePush(); await refresh(); } }, 'Move'),
    el('button', { type: 'button', onclick: async () => { await markAllRead(articles.map((a) => a.id)); queuePush(); await refresh(); } }, 'Mark all read'),
    el('button', { type: 'button', onclick: () => {
      const items = articles.map((a) => ({ date: a.date, px: a.px, html: a.html }));
      const all = assessAll({ items }, Date.now());
      renderHealth(healthBox, all, f.kind);
    } }, 'Check health'),
    el('button', { type: 'button', onclick: async () => {
      if (!confirm(`Unsubscribe from ${f.title || f.url}? Its saved articles on this device are removed.`)) return;
      await removeFeed(f.url); queuePush(); view = { type: 'all', value: '' }; await refresh();
    } }, 'Unsubscribe'),
    f.lastError ? el('span', { class: 'err' }, `Last refresh failed: ${f.lastError}`) : null,
    healthBox);
  box.style.flexWrap = 'wrap';
}


// ---- focus and announcements ---------------------------------------------------------------

const rovingIndex = () => (selected >= 0 && selected < articles.length ? selected : 0);
const option = (i) => $('list').querySelector(`#art-${i}`);

/** Remember what has focus, so it can be put back after part of the page is redrawn. */
function focusKey() {
  const ae = document.activeElement;
  if (!ae || ae === document.body) return null;
  const opt = ae.closest('#list [role="option"]');
  if (opt) return { list: Number(opt.id.slice(4)) };
  if (ae.dataset.action) return { action: ae.dataset.action };
  if (ae.dataset.key) return { nav: ae.dataset.key };
  if (ae.id) return { id: ae.id };
  return null;
}

/** If the focused control was redrawn away, focus its replacement (never leave focus on the page body). */
function restoreFocus(k) {
  const ae = document.activeElement;
  if (!k || (ae && ae !== document.body && document.contains(ae))) return;
  let t = null;
  if (k.list !== undefined) t = option(Math.max(0, Math.min(k.list, articles.length - 1)));
  else if (k.action) t = $('detail').querySelector(`[data-action="${k.action}"]`);
  else if (k.nav) t = [...$('nav').querySelectorAll('button.item')].find((b) => b.dataset.key === k.nav);
  else if (k.id) t = $(k.id);
  (t || option(rovingIndex()) || $('list')).focus();
}

/** Tell screen readers about a change that is only visible (marking read, starring). */
function announce(msg) {
  const r = $('announce');
  r.textContent = '';
  setTimeout(() => { r.textContent = msg; }, 50);
}

/** Single-letter shortcuts can be switched off (WCAG 2.1.4), e.g. for speech input users. */
const shortcutsOn = () => { try { return localStorage.getItem('fr-keys') !== 'off'; } catch { return true; } };
function setShortcuts(on) { try { if (on) localStorage.removeItem('fr-keys'); else localStorage.setItem('fr-keys', 'off'); } catch { /* keep default */ } }

// ---- empty states ---------------------------------------------------------------------------

function emptyMessage({ q, noFeeds }) {
  if (q) return `No saved article matches "${q}". Search looks at the titles and text of every article saved on this computer, in all feeds, and works offline. Try fewer or shorter words.`;
  if (noFeeds) return 'No feeds yet.';
  if (view.type === 'unread') return "You're all caught up. Nothing unread.";
  if (view.type === 'starred') return 'Nothing starred yet. Press s (or the Star button) on an article to keep it here.';
  if (view.type === 'feed') return 'No saved articles from this feed yet. Press Refresh to fetch them.';
  return 'No saved articles yet. Press Refresh to fetch your feeds.';
}

function showWelcome() {
  clear($('detail')).append(el('div', { class: 'welcome' },
    el('h2', {}, 'Welcome to Feed Resurrection'),
    el('p', {}, 'Paste the address of a site or feed you read, and you get a health score straight away: is it alive, is it spammy, can you keep up with it. Then your articles land here, newest first, saved for reading offline.'),
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'primary', onclick: () => openAdd() }, 'Add your first feed'),
      el('a', { class: 'button-link', href: '../options/options.html', target: '_blank' }, 'Import an OPML file')),
    el('p', { class: 'muted small' }, 'Moving from another reader? Export its OPML file and import it in Settings.')));
}

function showKeys() {
  const toggle = el('input', { type: 'checkbox', id: 'keys-on', checked: shortcutsOn(), onchange: (e) => { setShortcuts(e.target.checked); announce(e.target.checked ? 'Single-key shortcuts on.' : 'Single-key shortcuts off.'); } });
  clear($('detail')).append(el('div', { class: 'welcome' },
    el('h2', { id: 'keys-title', tabindex: '-1' }, 'Keyboard shortcuts'),
    el('label', { class: 'keys-toggle' }, toggle, 'Use single-key shortcuts (j, k, m, s, o, /, ?)'),
    el('p', { class: 'muted small' }, 'In the article list, the arrow keys, Home and End always work, and Enter opens the article. Esc in an article goes back to the list.'),
    el('dl', { class: 'keys' },
      [['j  or  n', 'Next article'], ['k  or  p', 'Previous article'], ['m', 'Mark read / unread'], ['s', 'Star / unstar'],
       ['o', 'Open the original page'], ['Shift + A', 'Mark everything in this list read'], ['/', 'Search all saved articles (Esc clears)'], ['?', 'Show this list'],
       ['Up / Down', 'Move through the article list'], ['Enter', 'Read the selected article'], ['Esc', 'From an article, back to the list']]
        .map(([k, d]) => [el('dt', {}, el('kbd', {}, k)), el('dd', {}, d)])),
    el('p', { class: 'muted small' }, 'Shortcuts are paused while you type in a box. Press Esc to leave the box.')));
}

// ---- actions shared by buttons and keys -----------------------------------------------------

async function toggleRead(i) {
  const a = articles[i];
  if (!a) return;
  const keep = focusKey();
  await setRead(a.id, !a.read);
  a.read = !a.read;
  queuePush();
  await refresh(true);
  if (selected === i) await open(i, { keepRead: true });
  restoreFocus(keep);
  announce(a.read ? 'Marked as read.' : 'Marked as unread.');
}

async function toggleStar(i) {
  const a = articles[i];
  if (!a) return;
  const keep = focusKey();
  await setStar(a.id, !a.starred);
  a.starred = !a.starred;
  queuePush();
  await refresh(true);
  if (selected === i) await open(i, { keepRead: true });
  restoreFocus(keep);
  announce(a.starred ? 'Starred.' : 'Star removed.');
}

function openAdd() {
  const p = $('add-panel');
  p.hidden = false;
  if (!p.dataset.ready) {
    p.dataset.ready = '1';
    p.form = mountAddForm(p, { onSubscribed: () => refresh() });
  }
  p.form.focus();
}

// ---- detail ---------------------------------------------------------------------------------

async function open(i, { keepRead = false, focus = null } = {}) {
  const token = ++openToken;
  selected = i;
  const a = articles[i];
  if (!a) return;
  // list rows are small; the article's HTML is read now, only for the one being opened
  const full = a.html !== undefined ? a : { ...(await getArticle(a.id)), ...a };
  if (token !== openToken) return; // a newer open() has started; let it draw
  if (!a.read && !keepRead) { a.read = true; await setRead(a.id, true); queuePush(); }
  const body = el('div', { class: 'body' });
  body.append(sanitizeHtml(full.html || '<p>(No content in the feed. Open the original to read it.)</p>', a.link));
  if (terms.length) highlightTree(body, terms);
  const audio = full.enclosure && /audio/i.test(full.enclosure.type || '') ? el('audio', { controls: true, preload: 'none', src: safeHref(full.enclosure.url) }) : null;
  clear($('detail')).append(el('div', {},
    el('button', { type: 'button', id: 'back-to-list', dataset: { action: 'back' }, onclick: () => option(i)?.focus() }, 'Back to list'),
    el('h2', { id: 'article-title', tabindex: '-1' }, el('a', { href: safeHref(a.link), target: '_blank', rel: 'noopener noreferrer' }, terms.length ? markText(a.title, terms) : a.title)),
    el('div', { class: 'meta' }, [a.source, formatDate(a.date), full.author].filter(Boolean).join(' · ')),
    el('div', { class: 'actions' },
      el('button', { type: 'button', title: 'Keyboard: m', dataset: { action: 'read' }, onclick: () => toggleRead(i) }, a.read ? 'Mark unread' : 'Mark read'),
      el('button', { type: 'button', title: 'Keyboard: s', dataset: { action: 'star' }, 'aria-pressed': a.starred ? 'true' : 'false', onclick: () => toggleStar(i) }, 'Star'),
      a.link ? el('a', { class: 'button-link', href: safeHref(a.link), target: '_blank', rel: 'noopener noreferrer', title: 'Keyboard: o', dataset: { action: 'original' } }, 'Open original', el('span', { class: 'visually-hidden' }, ' (opens in a new tab)')) : null),
    audio,
    body));
  await renderNav();
  for (const other of $('list').querySelectorAll('li.sel')) { other.classList.remove('sel'); other.setAttribute('aria-selected', 'false'); }
  for (const other of $('list').querySelectorAll('[role="option"][tabindex="0"]')) other.setAttribute('tabindex', '-1');
  const li = option(i);
  if (li) {
    li.classList.add('sel');
    li.classList.toggle('read', a.read);
    li.setAttribute('aria-selected', 'true');
    li.setAttribute('tabindex', '0');
    const hidden = li.querySelector('.visually-hidden');
    if (hidden) hidden.textContent = a.read ? '' : 'Unread. ';
    li.scrollIntoView({ block: 'nearest' });
  }
  if (focus === 'article') $('article-title').focus();
  else if (focus === 'list') li?.focus();
  if (narrow() && focus !== 'list') { $('detail').scrollIntoView({ block: 'start' }); document.body.classList.remove('nav-open'); }
}

async function refresh(keepSelection = false) {
  const keep = focusKey();
  await renderNav();
  await renderList();
  if (keepSelection && selected >= 0 && articles[selected]) {
    const li = option(selected);
    if (li) { li.classList.add('sel'); li.setAttribute('aria-selected', 'true'); }
  }
  restoreFocus(keep);
}

// ---- wiring ---------------------------------------------------------------------------------

$('add-btn').addEventListener('click', () => {
  if ($('add-panel').hidden) openAdd();
  else $('add-panel').hidden = true;
});

$('refresh').addEventListener('click', async () => {
  const b = $('refresh');
  b.disabled = true;
  await refreshAll((done, total) => { b.textContent = `Refreshing ${done}/${total}`; });
  b.textContent = 'Refresh';
  b.disabled = false;
  await refresh();
});

let searchTimer;
$('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { selected = -1; listLimit = PAGE; renderList(); }, 150); });

// Inside the article list: arrows, Home, End and Enter. These always work, whatever the shortcut setting.
$('list').addEventListener('keydown', (e) => {
  if (!articles.length || e.ctrlKey || e.metaKey || e.altKey) return;
  const cur = Number(document.activeElement?.closest('[role="option"]')?.id.slice(4) ?? rovingIndex());
  if (e.key === 'ArrowDown' && cur === articles.length - 1 && hasMore) { e.preventDefault(); showMore().then(() => open(cur + 1, { focus: 'list' })); return; }
  const to = { ArrowDown: Math.min(articles.length - 1, cur + 1), ArrowUp: Math.max(0, cur - 1), Home: 0, End: articles.length - 1 }[e.key];
  if (to !== undefined) { e.preventDefault(); open(to, { focus: 'list' }); return; }
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(cur, { focus: 'article' }); }
});

document.addEventListener('keydown', (e) => {
  const typing = ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName);
  if (e.key === 'Escape') {
    if (document.activeElement === $('search') && $('search').value) { $('search').value = ''; selected = -1; renderList(); return; }
    if (typing) { document.activeElement.blur(); return; }
    if ($('detail').contains(document.activeElement)) { e.preventDefault(); (option(rovingIndex()) || $('list')).focus(); }
    return;
  }
  if (typing || e.ctrlKey || e.metaKey || e.altKey || !shortcutsOn()) return;
  const go = (fn) => { e.preventDefault(); fn(); };
  switch (e.key) {
    case 'j': case 'n':
      if (articles.length && selected === articles.length - 1 && hasMore) go(() => showMore().then(() => open(selected + 1, { focus: 'list' })));
      else if (articles.length) go(() => open(selected < 0 ? 0 : Math.min(articles.length - 1, selected + 1), { focus: 'list' }));
      break;
    case 'k': case 'p':
      if (articles.length) go(() => open(Math.max(0, selected - 1), { focus: 'list' }));
      break;
    case 'm': if (selected >= 0) go(() => toggleRead(selected)); break;
    case 's': if (selected >= 0) go(() => toggleStar(selected)); break;
    case 'o': if (articles[selected]?.link) go(() => window.open(safeHref(articles[selected].link), '_blank', 'noopener')); break;
    case 'A': if (e.shiftKey && articles.length) go(async () => { const n = articles.length; await markAllRead(articles.map((a) => a.id)); queuePush(); await refresh(); announce(`Marked ${n} articles as read.`); }); break;
    case '/': go(() => $('search').focus()); break;
    case '?': go(() => { showKeys(); $('keys-title').focus(); }); break;
  }
});

const syncOffline = () => { $('offline').hidden = navigator.onLine; };
window.addEventListener('online', syncOffline);
window.addEventListener('offline', syncOffline);
syncOffline();

// A sync from another device changed the status: show the new data.
chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.syncStatus) { renderSyncLine(); refresh(true); } });

// reader.html#feed=<address> opens that feed (the health dashboard links here)
function viewFromHash() {
  const m = /^#feed=(.+)$/.exec(location.hash);
  if (!m) return false;
  try { view = { type: 'feed', value: decodeURIComponent(m[1]) }; } catch { return false; }
  return true;
}
window.addEventListener('hashchange', () => { if (viewFromHash()) { selected = -1; refresh(); } });

(async () => {
  viewFromHash();
  await upgradeSearchIndex().catch(() => 0); // articles saved by older versions become fully searchable
  await refresh();
  // once the list is on screen and the page is idle, load search text so the first search is quick
  (window.requestIdleCallback || ((fn) => setTimeout(fn, 500)))(() => warmSearch().catch(() => {}));
  renderSyncLine();
  pull().then(renderSyncLine);
  if (navigator.onLine) {
    const feeds = await listFeeds();
    if (feeds.some((f) => Date.now() - (f.lastFetched || 0) > 30 * 60000)) {
      refreshAll().then(() => refresh(true));
    }
  }
})();

$('keys').addEventListener('click', () => { showKeys(); $('keys-title').focus(); });

$('nav-toggle').addEventListener('click', () => {
  const open = document.body.classList.toggle('nav-open');
  $('nav-toggle').setAttribute('aria-expanded', String(open));
});
// choosing a feed or view on a narrow screen closes the feed list again
$('nav').addEventListener('click', (e) => {
  if (narrow() && e.target.closest('button.item')) { document.body.classList.remove('nav-open'); $('nav-toggle').setAttribute('aria-expanded', 'false'); }
});

$('export-opml').addEventListener('click', async () => {
  $('export-status').textContent = (await exportSubscriptions()).message;
});

mountThemePicker(document.getElementById('theme'));

// skip links: put focus somewhere useful, not just scroll
$('skip-list').addEventListener('click', (e) => { e.preventDefault(); (option(rovingIndex()) || $('list')).focus(); });
$('skip-article').addEventListener('click', (e) => { e.preventDefault(); ($('article-title') || $('detail')).focus(); });

$('more').addEventListener('click', () => showMore());
