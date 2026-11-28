import { el, clear, formatDate, safeHref } from '../lib/dom.js';
import { sanitizeHtml } from '../lib/sanitize.js';
import { mountAddForm } from '../lib/addflow.js';
import { refreshAll } from '../lib/refresh.js';
import { assessAll, KINDS, KIND_LABELS } from '../lib/health.js';
import { renderHealth } from '../lib/healthview.js';
import {
  listFeeds, listFolders, listArticles, setRead, setStar, markAllRead, unreadCounts,
  updateFeed, removeFeed,
} from '../lib/store.js';
import { pushNow, pull, getStatus } from '../lib/syncer.js';

const $ = (id) => document.getElementById(id);
let view = { type: 'all', value: '' };
let articles = [];
let selected = -1;
let pushTimer;

const queuePush = () => { clearTimeout(pushTimer); pushTimer = setTimeout(() => pushNow().then(renderSyncLine), 3000); };

async function renderSyncLine() {
  const s = await getStatus();
  $('sync-line').textContent = s ? s.message : 'Sync: not run yet';
  $('sync-line').className = s && !s.ok ? 'err' : 'muted';
}

// ---- sidebar --------------------------------------------------------------------------------

function navItem(label, count, type, value, isErr) {
  const active = view.type === type && view.value === value;
  return el('button', { class: `item${active ? ' active' : ''}`, type: 'button', onclick: () => { view = { type, value }; selected = -1; refresh(); } },
    el('span', { class: isErr ? 'err' : '' }, label),
    count ? el('span', { class: 'count' }, count) : null);
}

async function renderNav() {
  const [feeds, folders, counts] = await Promise.all([listFeeds(), listFolders(), unreadCounts()]);
  const nav = clear($('nav'));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  nav.append(navItem('All articles', total, 'all', ''), navItem('Unread', total, 'unread', ''), navItem('Starred', 0, 'starred', ''));
  const groups = [...folders.filter((f) => feeds.some((x) => x.folder === f)), ''];
  for (const g of groups) {
    const list = feeds.filter((f) => (f.folder || '') === g);
    if (!list.length) continue;
    nav.append(el('div', { class: 'group' }, g || 'Feeds'));
    if (g) {
      const n = list.reduce((s, f) => s + (counts[f.url] || 0), 0);
      nav.append(navItem(`All in ${g}`, n, 'folder', g));
    }
    for (const f of list) nav.append(navItem(f.title || f.url, counts[f.url] || 0, 'feed', f.url, !!f.lastError));
  }
  if (!feeds.length) nav.append(el('p', { class: 'muted' }, 'No feeds yet. Add one to get started.'));
}

// ---- list -----------------------------------------------------------------------------------

async function renderList() {
  const q = $('search').value.trim();
  const opts = { query: q };
  if (view.type === 'unread') opts.unread = true;
  if (view.type === 'starred') opts.starred = true;
  if (view.type === 'folder') opts.folder = view.value;
  if (view.type === 'feed') opts.feed = view.value;
  articles = await listArticles(opts);

  const feeds = await listFeeds();
  $('title').textContent = q ? `Search: ${q}` : view.type === 'feed' ? (feeds.find((f) => f.url === view.value)?.title || 'Feed')
    : view.type === 'folder' ? view.value : view.type === 'unread' ? 'Unread' : view.type === 'starred' ? 'Starred' : 'All articles';

  const ul = clear($('list'));
  if (!articles.length) ul.append(el('li', { class: 'muted' }, q ? 'No saved article matches.' : 'Nothing here yet.'));
  articles.forEach((a, i) => {
    ul.append(el('li', { class: `${a.read ? 'read' : ''}${i === selected ? ' sel' : ''}`, tabindex: '0', onclick: () => open(i), onkeydown: (e) => e.key === 'Enter' && open(i) },
      el('div', { class: 't' }, a.title),
      el('div', { class: 'meta' }, el('span', {}, a.source || ''), el('span', {}, formatDate(a.date)), a.starred ? el('span', { class: 'star' }, '★') : null)));
  });
  await renderFeedTools(feeds);
}

async function renderFeedTools(feeds) {
  const box = clear($('feed-tools'));
  box.hidden = view.type !== 'feed';
  if (view.type !== 'feed') return;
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
      const items = articles.map((a) => ({ date: a.date, html: a.html }));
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

// ---- detail ---------------------------------------------------------------------------------

async function open(i) {
  selected = i;
  const a = articles[i];
  if (!a) return;
  if (!a.read) { a.read = true; await setRead(a.id, true); queuePush(); }
  const body = el('div', { class: 'body' });
  body.append(sanitizeHtml(a.html || '<p>(No content in the feed. Open the original to read it.)</p>', a.link));
  clear($('detail')).append(
    el('h3', {}, el('a', { href: safeHref(a.link), target: '_blank', rel: 'noopener noreferrer' }, a.title)),
    el('div', { class: 'meta' }, [a.source, formatDate(a.date), a.author].filter(Boolean).join(' · ')),
    el('div', { class: 'actions' },
      el('button', { type: 'button', onclick: async () => { await setRead(a.id, !a.read); a.read = !a.read; queuePush(); await refresh(true); } }, a.read ? 'Mark unread' : 'Mark read'),
      el('button', { type: 'button', onclick: async () => { await setStar(a.id, !a.starred); a.starred = !a.starred; queuePush(); await refresh(true); } }, a.starred ? '★ Unstar' : '☆ Star')),
    a.enclosure && /audio/i.test(a.enclosure.type) ? el('audio', { controls: true, preload: 'none', src: safeHref(a.enclosure.url) }) : null,
    body);
  await renderNav();
  const li = $('list').children[i];
  if (li) { li.className = `${a.read ? 'read' : ''} sel`; li.scrollIntoView({ block: 'nearest' }); }
}

async function refresh(keepSelection = false) {
  await renderNav();
  await renderList();
  if (keepSelection && selected >= 0 && articles[selected]) {
    const li = $('list').children[selected];
    if (li) li.classList.add('sel');
  }
}

// ---- wiring ---------------------------------------------------------------------------------

$('add-btn').addEventListener('click', () => {
  const p = $('add-panel');
  p.hidden = !p.hidden;
  if (!p.hidden && !p.dataset.ready) {
    p.dataset.ready = '1';
    mountAddForm(p, { onSubscribed: () => refresh() }).focus();
  }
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
$('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { selected = -1; renderList(); }, 150); });

document.addEventListener('keydown', (e) => {
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
  if (e.key === 'j') open(Math.min(articles.length - 1, selected + 1));
  else if (e.key === 'k') open(Math.max(0, selected - 1));
  else if (e.key === 'm' && articles[selected]) { const a = articles[selected]; setRead(a.id, !a.read).then(() => { a.read = !a.read; queuePush(); refresh(true); }); }
  else if (e.key === 's' && articles[selected]) { const a = articles[selected]; setStar(a.id, !a.starred).then(() => { a.starred = !a.starred; queuePush(); refresh(true); }); }
});

const syncOffline = () => { $('offline').hidden = navigator.onLine; };
window.addEventListener('online', syncOffline);
window.addEventListener('offline', syncOffline);
syncOffline();

// A sync from another device changed the status: show the new data.
chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.syncStatus) { renderSyncLine(); refresh(true); } });

(async () => {
  await refresh();
  renderSyncLine();
  pull().then(renderSyncLine);
  if (navigator.onLine) {
    const feeds = await listFeeds();
    if (feeds.some((f) => Date.now() - (f.lastFetched || 0) > 30 * 60000)) {
      refreshAll().then(() => refresh(true));
    }
  }
})();
