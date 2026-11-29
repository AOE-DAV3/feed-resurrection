import { el, clear, formatDate, safeHref } from '../lib/dom.js';
import { mountThemePicker } from '../lib/theme.js';
import { sanitizeHtml } from '../lib/sanitize.js';
import { mountAddForm } from '../lib/addflow.js';
import { refreshAll, refreshFeed } from '../lib/refresh.js';
import { DIRECTORY, VERIFIED } from '../lib/directory.js';
import { assessAll, KINDS, KIND_LABELS } from '../lib/health.js';
import { renderHealth } from '../lib/healthview.js';
import {
  listFeeds, listFolders, listArticles, setRead, setSaved, listSaved, savedCount, markAllRead, unreadCounts,
  updateFeed, removeFeed, saveFullText, addFeed, addFolder, renameFolder, deleteFolder, moveFeed, searchArticles, upgradeSearchIndex, getArticle, warmSearch,
} from '../lib/store.js';
import { pushNow, pull, getStatus } from '../lib/syncer.js';
import { plainText, snippet } from '../lib/search.js';
import { readingMinutes, readingLabel } from '../lib/readtime.js';
import { markText, highlightTree, clearMarks } from '../lib/highlight.js';
import { exportSubscriptions } from '../lib/exportflow.js';
import { groupFeeds, UNFILED } from '../lib/folders.js';
import { fetchPage } from '../lib/fetcher.js';
import { extractArticle } from '../lib/readable.js';
import { copyText, canShare, shareLink } from '../lib/share.js';
import { listDeadFeeds, resurrect, deadArticles, deadKey } from '../lib/graveyard.js';
import { autopsyView, certificateView, badge, archiveLink } from '../lib/graveyardview.js';
import { deathLine, longDate, feedArchiveUrl } from '../lib/wayback.js';

const $ = (id) => document.getElementById(id);
let view = { type: 'all', value: '' };
let articles = [];
let selected = -1;
let terms = []; // the current search, folded; empty when not searching
let openToken = 0; // the newest open() wins when keys are pressed quickly
const fullView = new Map(); // article id -> 'excerpt' when the reader asked for the feed's version
const PAGE = 500; // rows drawn at a time; 'Show older articles' adds the next 500
let listLimit = PAGE;
let hasMore = false;
const narrow = () => window.matchMedia('(max-width: 700px)').matches;
let pushTimer;

// Dead feeds: the bundled vault plus feeds rebuilt from the Wayback Machine. Read in memory only.
let dead = [];
let deadError = '';
async function loadDead() { const r = await listDeadFeeds(); dead = r.feeds; deadError = r.error; }
const deadFeed = (key) => dead.find((f) => f.key === key);
/** A resurrected post links to its archived copy: the dead site's own address is gone or reused. */
const linkOf = (a) => (a?.resurrected ? a.archived : a?.link);

const queuePush = () => { clearTimeout(pushTimer); pushTimer = setTimeout(() => pushNow().then(renderSyncLine), 3000); };

async function renderSyncLine() {
  const s = await getStatus();
  $('sync-line').textContent = s ? s.message : 'Sync: not run yet';
  $('sync-line').className = s && !s.ok ? 'err' : 'muted';
}

// ---- sidebar --------------------------------------------------------------------------------

function navItem(label, count, type, value, error, countWord = 'unread') {
  const active = view.type === type && view.value === value;
  return el('button', {
    class: `item${active ? ' active' : ''}`, type: 'button', 'aria-current': active ? 'page' : null,
    dataset: { key: `${type}:${value}` }, title: error ? `Last refresh failed: ${error}` : null,
    onclick: () => { view = { type, value }; selected = -1; listLimit = PAGE; refresh(); },
  },
  el('span', {}, label, error ? el('span', { class: 'err-badge' }, 'failed') : null),
  count ? el('span', { class: 'count' }, String(count), el('span', { class: 'visually-hidden' }, ` ${countWord}`)) : null);
}

// Collapsed folders are a display choice on this computer only.
const collapsed = () => { try { return new Set(JSON.parse(localStorage.getItem('fr-collapsed') || '[]')); } catch { return new Set(); } };
function setCollapsed(name, on) {
  const c = collapsed();
  if (on) c.add(name); else c.delete(name);
  try { localStorage.setItem('fr-collapsed', JSON.stringify([...c])); } catch { /* keep for this page only */ }
}

async function renderNav() {
  const [feeds, folders, counts, nSaved] = await Promise.all([listFeeds(), listFolders(), unreadCounts(), savedCount()]);
  const nav = clear($('nav'));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  nav.append(navItem('All articles', 0, 'all', ''), navItem('Unread', total, 'unread', ''), navItem('Saved', nSaved, 'saved', '', '', 'saved'));
  const shut = collapsed();
  for (const g of groupFeeds(feeds, folders, counts)) {
    const type = g.unfiled ? 'unfiled' : 'folder';
    const key = g.unfiled ? UNFILED : g.name;
    const open = !shut.has(key);
    const listId = `folder-${type}-${encodeURIComponent(g.name).replace(/%/g, '_')}`;
    nav.append(el('div', { class: 'group' },
      el('button', {
        type: 'button', class: `disclose${open ? ' open' : ''}`, 'aria-expanded': String(open), 'aria-controls': listId,
        'aria-label': `${open ? 'Hide' : 'Show'} the feeds in ${g.name}`, dataset: { disclose: key },
        onclick: async () => {
          setCollapsed(key, open);
          await renderNav(); // the sidebar is redrawn: put focus back on this toggle
          [...$('nav').querySelectorAll('button.disclose')].find((b) => b.dataset.disclose === key)?.focus();
        },
      }),
      navItem(g.name, g.unread, type, g.unfiled ? '' : g.name)));
    const box = el('div', { id: listId, class: 'group-feeds', hidden: !open });
    if (!g.feeds.length) box.append(el('p', { class: 'muted small group-empty' }, 'No feeds in this folder yet.'));
    for (const f of g.feeds) box.append(navItem(f.title || f.url, counts[f.url] || 0, 'feed', f.url, f.lastError || ''));
    nav.append(box);
  }
  if (!feeds.length) nav.append(el('p', { class: 'muted' }, 'No feeds yet. Add one to get started.'));
  if (dead.length) {
    nav.append(el('div', { class: 'group' }, el('button', { type: 'button', class: 'item', dataset: { key: 'graveyard:' }, onclick: () => openGraveyard() }, el('span', {}, 'Graveyard'))));
    nav.append(el('div', { class: 'group-feeds' }, dead.map((f) => navItem([f.name, ' ', badge()], 0, 'dead', f.key))));
  }
  nav.append(el('button', { type: 'button', id: 'manage-folders', class: 'linklike', onclick: () => openFolders() }, 'Manage folders'));
}

// ---- folders panel --------------------------------------------------------------------------

/** Draw the folders panel; `focus` names what gets keyboard focus afterwards (the panel is redrawn). */
async function renderFolders(message = '', focus = null) {
  const p = $('folders-panel');
  const [folders, feeds] = await Promise.all([listFolders(), listFeeds()]);
  const status = el('p', { class: 'status', role: 'status' }, message);
  const say = (m) => { status.textContent = m; };
  const rows = folders.map((name) => {
    const n = feeds.filter((f) => f.folder === name).length;
    const input = el('input', { type: 'text', value: name, 'aria-label': `New name for ${name}`, maxlength: '40' });
    const rename = async () => {
      const r = await renameFolder(name, input.value);
      if (!r.ok) return say(r.message);
      if (view.type === 'folder' && view.value === name) view = { type: 'folder', value: r.name };
      queuePush(); await refresh(true);
      await renderFolders(r.name === name ? 'No change.' : `Renamed "${name}" to "${r.name}".`, `input[aria-label="New name for ${CSS.escape(r.name)}"]`);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); rename(); } });
    return el('li', { class: 'folder-row' },
      input,
      el('span', { class: 'muted small' }, `${n} ${n === 1 ? 'feed' : 'feeds'}`),
      el('button', { type: 'button', onclick: rename, 'aria-label': `Rename ${name}` }, 'Rename'),
      el('button', { type: 'button', 'aria-label': `Delete ${name}`, onclick: async () => {
        const what = n ? ` Its ${n} ${n === 1 ? 'feed moves' : 'feeds move'} to ${UNFILED}. No feeds or articles are removed.` : '';
        if (!confirm(`Delete the folder "${name}"?${what}`)) return;
        await deleteFolder(name);
        if (view.type === 'folder' && view.value === name) view = { type: 'all', value: '' };
        queuePush(); await refresh(true);
        await renderFolders(`Deleted "${name}".${n ? ` ${n} ${n === 1 ? 'feed is' : 'feeds are'} now in ${UNFILED}.` : ''}`, '#new-folder');
      } }, 'Delete'));
  });
  const fresh = el('input', { type: 'text', id: 'new-folder', placeholder: 'For example: News, Tech, Blogs', maxlength: '40' });
  const create = async () => {
    const r = await addFolder(fresh.value);
    if (!r.ok) return say(r.message);
    queuePush(); await refresh(true);
    await renderFolders(`Created "${r.name}". Move feeds into it from a feed's page, or when you add one.`, '#new-folder');
  };
  fresh.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); create(); } });
  clear(p).append(
    el('div', { class: 'panel-head' }, el('h2', { id: 'folders-title', tabindex: '-1' }, 'Folders'),
      el('button', { type: 'button', onclick: () => { p.hidden = true; $('manage-folders')?.focus(); } }, 'Done')),
    folders.length ? el('ul', { class: 'folder-list' }, rows) : el('p', { class: 'muted' }, `No folders yet. Feeds without a folder are listed under ${UNFILED}.`),
    el('label', { for: 'new-folder' }, 'New folder'),
    el('div', { class: 'row' }, fresh, el('button', { type: 'button', class: 'primary', onclick: create }, 'Create folder')),
    status);
  if (focus) p.querySelector(focus)?.focus();
}

async function openFolders() {
  $('folders-panel').hidden = false;
  await renderFolders();
  $('folders-title').focus();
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
  } else if (view.type === 'dead') {
    const f = deadFeed(view.value);
    articles = f ? deadArticles(f) : [];
    hasMore = false;
    terms = [];
    $('title').textContent = f ? f.name : 'Graveyard';
    count.textContent = f ? `${articles.length} posts brought back from the Wayback Machine, from the archive copy of ${longDate(f.fetchedAt)}, newest first.` : '';
  } else {
    const opts = {};
    if (view.type === 'unread') opts.unread = true;
    if (view.type === 'folder') opts.folder = view.value;
    if (view.type === 'unfiled') opts.unfiled = true;
    if (view.type === 'feed') opts.feed = view.value;
    // one extra row tells us if there are more; Saved is ordered by when each was saved
    const rows = view.type === 'saved' ? await listSaved({ limit: listLimit + 1 }) : await listArticles({ ...opts, limit: listLimit + 1 });
    hasMore = rows.length > listLimit;
    articles = hasMore ? rows.slice(0, listLimit) : rows;
    if (terms.length) clearMarks($('detail')); // the open article loses its search highlights too
    terms = [];
    count.textContent = '';
    $('title').textContent = view.type === 'feed' ? (feeds.find((f) => f.url === view.value)?.title || 'Feed')
      : view.type === 'folder' ? view.value : view.type === 'unfiled' ? UNFILED : view.type === 'unread' ? 'Unread' : view.type === 'saved' ? 'Saved for later' : 'All articles';
  }

  const ul = clear($('list'));
  ul.setAttribute('role', articles.length ? 'listbox' : 'list');
  if (!articles.length) {
    const noFeeds = !feeds.length;
    ul.append(el('li', { class: 'empty' }, emptyMessage({ q, noFeeds })));
    if (noFeeds && !q) showWelcome();
  }
  // podcasts get no reading time: their text is show notes, not the episode
  feedKinds = new Map(feeds.map((f) => [f.url, f.kind]));
  const podcast = new Set(feeds.filter((f) => f.kind === 'podcast').map((f) => f.url));
  articles.forEach((a, i) => {
    const title = terms.length ? markText(a.title, terms) : a.title;
    const rt = !a.stub && !podcast.has(a.feed) ? readingLabel(a.rt || 0) : '';
    const snip = terms.length ? snippet(plainText(a.html), terms) : '';
    ul.append(el('li', {
      role: 'option', id: `art-${i}`, class: `${a.read ? 'read' : ''}${i === selected ? ' sel' : ''}`,
      'aria-selected': i === selected ? 'true' : 'false', tabindex: i === rovingIndex() ? '0' : '-1',
      onclick: () => open(i, { focus: 'article' }),
    },
      el('span', { class: 'visually-hidden' }, a.read ? '' : 'Unread. '),
      el('div', { class: 't' }, title),
      snip ? el('div', { class: 'snip' }, markText(snip, terms)) : null,
      el('div', { class: 'meta' }, el('span', {}, a.source || ''), el('span', {}, formatDate(a.date)), rt ? el('span', { class: 'rt' }, rt) : null, a.stub ? el('span', { class: 'saved-tag' }, 'Saved on another computer') : a.saved ? el('span', { class: 'saved-tag' }, 'Saved') : null, a.resurrected ? badge() : null)));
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
  if (view.type === 'dead' && !searching) {
    const d = deadFeed(view.value);
    box.hidden = !d;
    if (d) box.append(badge(), archiveLink(feedArchiveUrl(d), 'Archived feed', { describe: d.name }) || '',
      el('button', { type: 'button', onclick: () => openGraveyard(d.key) }, 'Autopsy and certificate'));
    return;
  }
  box.hidden = view.type !== 'feed' || searching;
  if (box.hidden) return;
  const f = feeds.find((x) => x.url === view.value);
  if (!f) return;
  const kind = el('select', { 'aria-label': 'What is this?', onchange: async (e) => { await updateFeed(f.url, { kind: e.target.value }); queuePush(); } },
    KINDS.map((k) => el('option', { value: k, selected: k === f.kind }, KIND_LABELS[k])));
  const folders = await listFolders();
  const folder = el('select', { 'aria-label': `Folder for ${f.title || f.url}`, onchange: async (e) => {
    await moveFeed(f.url, e.target.value);
    queuePush();
    await refresh(true);
    announce(e.target.value ? `Moved to ${e.target.value}.` : `Moved to ${UNFILED}.`);
  } },
  el('option', { value: '', selected: !f.folder }, UNFILED),
  folders.map((x) => el('option', { value: x, selected: x === f.folder }, x)));
  const healthBox = el('div', { class: 'grow' });
  box.append(
    kind, folder,
    el('button', { type: 'button', class: 'linklike', onclick: () => openFolders() }, 'New folder'),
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
    f.lastError ? el('span', { class: 'err' }, `Last refresh failed: ${f.lastError}`) : '', // a raw append prints null as "null"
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

/** Tell screen readers about a change that is only visible (marking read, saving). */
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
  if (view.type === 'saved') return 'Nothing saved yet. Press s, or "Save for later" on an article, to keep it here. Saved articles stay on this computer for reading offline, and your saved list follows you to your other computers.';
  if (view.type === 'feed') return 'No saved articles from this feed yet. Press Refresh to fetch them.';
  if (view.type === 'folder') return `No articles in ${view.value} yet. Move feeds into it from a feed's page, or press Refresh.`;
  return 'No saved articles yet. Press Refresh to fetch your feeds.';
}

function showWelcome() {
  clear($('detail')).append(el('div', { class: 'welcome' },
    el('h2', {}, 'Welcome to Feed Resurrection'),
    el('p', {}, 'Not sure where to start? Browse a short list of well-known public feeds and add any with one click. Or paste the address of a site you read: you get a health score straight away (is it alive, is it spammy, can you keep up with it). Your articles land here, newest first, saved for reading offline.'),
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'primary', onclick: () => openDirectory() }, 'Browse starter feeds'),
      el('button', { type: 'button', onclick: () => openAdd() }, 'Paste a feed address'),
      el('a', { class: 'button-link', href: '../options/options.html', target: '_blank' }, 'Import an OPML file')),
    el('p', { class: 'muted small' }, 'Moving from another reader? Export its OPML file and import it in Settings.')));
}

function showKeys() {
  const toggle = el('input', { type: 'checkbox', id: 'keys-on', checked: shortcutsOn(), onchange: (e) => { setShortcuts(e.target.checked); announce(e.target.checked ? 'Single-key shortcuts on.' : 'Single-key shortcuts off.'); } });
  clear($('detail')).append(el('div', { class: 'welcome' },
    el('h2', { id: 'keys-title', tabindex: '-1' }, 'Keyboard shortcuts'),
    el('label', { class: 'keys-toggle' }, toggle, 'Use single-key shortcuts (j, k, m, s, f, c, o, /, ?)'),
    el('p', { class: 'muted small' }, 'In the article list, the arrow keys, Home and End always work, and Enter opens the article. Esc in an article goes back to the list.'),
    el('dl', { class: 'keys' },
      [['j  or  n', 'Next article'], ['k  or  p', 'Previous article'], ['m', 'Mark read / unread'], ['s', 'Save for later / remove from Saved'],
       ['o', 'Open the original page'], ['f', 'Read the full article / show the feed\'s version'], ['c', 'Copy the article\'s link'], ['Shift + A', 'Mark everything in this list read'], ['/', 'Search all saved articles (Esc clears)'], ['?', 'Show this list'],
       ['Up / Down', 'Move through the article list'], ['Enter', 'Read the selected article'], ['Esc', 'From an article, back to the list']]
        .map(([k, d]) => [el('dt', {}, el('kbd', {}, k)), el('dd', {}, d)])),
    el('p', { class: 'muted small' }, 'Shortcuts are paused while you type in a box. Press Esc to leave the box.')));
}

// ---- actions shared by buttons and keys -----------------------------------------------------

async function toggleRead(i) {
  const a = articles[i];
  if (!a || a.resurrected) return;
  const keep = focusKey();
  await setRead(a.id, !a.read);
  a.read = !a.read;
  queuePush();
  await refresh(true);
  if (selected === i) await open(i, { keepRead: true });
  restoreFocus(keep);
  announce(a.read ? 'Marked as read.' : 'Marked as unread.');
}

async function toggleSave(i) {
  const a = articles[i];
  if (!a || a.resurrected) return;
  const keep = focusKey();
  await setSaved(a.id, !a.saved);
  a.saved = !a.saved;
  queuePush();
  await refresh(true);
  if (selected === i) await open(i, { keepRead: true });
  restoreFocus(keep);
  announce(a.saved ? 'Saved for later.' : 'Removed from Saved.');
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

/** Reading time of what the article view is showing; none for podcasts or saves not downloaded here. */
function readTimeOf(a, html) {
  if (a.stub || feedKinds.get(a.feed) === 'podcast') return '';
  return readingLabel(readingMinutes(plainText(html)));
}
let feedKinds = new Map();

// ---- sharing --------------------------------------------------------------------------------

let copiedTimer;
/** Copy the open article's link and say so where the person is looking (and to screen readers). */
async function copyLink(i) {
  const a = articles[i];
  const box = $('share-status');
  if (!linkOf(a) || !box) return;
  const link = safeHref(linkOf(a));
  const r = await copyText(link);
  clear(box);
  clearTimeout(copiedTimer);
  const btn = $('copy-link');
  if (r.ok) {
    box.className = 'share-status ok';
    box.textContent = 'Link copied';
    if (btn) btn.textContent = 'Link copied';
    copiedTimer = setTimeout(() => { if ($('copy-link')) $('copy-link').textContent = 'Copy link'; if ($('share-status')) $('share-status').textContent = ''; }, 3000);
    return;
  }
  // copying was refused: show the link selected, so the keyboard can copy it
  box.className = 'share-status warn-box';
  const field = el('input', { type: 'text', readonly: true, value: link, 'aria-label': 'Article link', class: 'share-field' });
  box.append(el('span', {}, `${r.message} The link is selected below: press Ctrl+C (or Cmd+C on a Mac) to copy it.`), field);
  field.focus();
  field.select();
}

async function shareArticle(i) {
  const a = articles[i];
  if (!linkOf(a)) return;
  const r = await shareLink({ title: a.title, url: safeHref(linkOf(a)) });
  if (r.ok || r.cancelled) return; // closing the share sheet is a normal choice, not an error
  const box = $('share-status');
  if (box) { box.className = 'share-status warn-box'; box.textContent = `${r.message} Copying the link instead.`; }
  await copyLink(i);
}

// ---- full article from the web page -------------------------------------------------------

const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'the site'; } };

function fullBar(i, a, page, showFull) {
  const status = el('p', { id: 'full-status', class: 'full-status muted small', role: 'status' },
    showFull ? `Full article from ${hostOf(page.from || a.link)}, kept on this computer for reading offline.` : '');
  const label = showFull ? "Show the feed's version" : page ? 'Show the full article' : 'Read full article';
  const btn = el('button', { type: 'button', id: 'full-btn', title: 'Keyboard: f', dataset: { action: 'full' }, onclick: () => toggleFull(i) }, label);
  return el('div', { class: 'full-bar' }, btn, status);
}

async function toggleFull(i) {
  const a = articles[i];
  if (!a || !a.link || a.stub || a.resurrected) return;
  const have = a.full || (await getArticle(a.id))?.full;
  if (have) {
    fullView.set(a.id, fullView.get(a.id) === 'excerpt' ? 'full' : 'excerpt');
    a.full = have;
    await open(i, { keepRead: true });
    $('full-btn')?.focus();
    announce(fullView.get(a.id) === 'excerpt' ? "Showing the feed's version." : 'Showing the full article.');
    return;
  }
  const token = openToken;
  const btn = $('full-btn'), status = $('full-status');
  btn.disabled = true;
  btn.textContent = 'Fetching…';
  status.className = 'full-status muted small';
  status.textContent = `Getting the full article from ${hostOf(a.link)}…`;
  const refocus = () => { if (!document.activeElement || document.activeElement === document.body) btn.focus(); };
  const fail = (why) => {
    if (token !== openToken) return; // the reader has moved to another article
    btn.disabled = false;
    refocus(); // a disabled button loses focus; give it back
    btn.textContent = 'Try again';
    status.className = 'full-status warn-box';
    status.textContent = `Couldn't get the full article. ${why} The feed's version is shown below.`;
    announce(status.textContent);
  };
  try {
    const excerpt = (a.html !== undefined ? a : await getArticle(a.id))?.html || '';
    const r = await fetchPage(a.link);
    const x = extractArticle(r.text, { baseUrl: r.url, excerpt, title: a.title });
    if (!x.ok) return fail(x.reason);
    if (x.same) {
      if (token !== openToken) return;
      btn.disabled = false;
      btn.textContent = 'Read full article';
      refocus();
      status.textContent = 'The feed already includes this article in full.';
      return announce(status.textContent);
    }
    a.full = { html: x.html, from: r.url, title: x.title };
    await saveFullText(a.id, a.full);
    fullView.delete(a.id);
    if (token !== openToken) return;
    await refresh(true); // the list row's reading time now counts the full text
    if (token !== openToken) return;
    await open(i, { keepRead: true });
    $('full-btn')?.focus();
    announce('Showing the full article.');
  } catch (e) {
    fail(e.message);
  }
}

// ---- starter feeds --------------------------------------------------------------------------

const KIND_WORD = { news: 'News', blog: 'Blog', podcast: 'Podcast', newsletter: 'Newsletter' };

async function openDirectory() {
  const p = $('directory-panel');
  const following = new Set((await listFeeds()).map((f) => f.url));
  const checkedOn = new Date(`${VERIFIED.on}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  const entry = (f) => {
    const status = el('p', { class: 'muted small dir-status', role: 'status' }, following.has(f.url) ? 'You follow this.' : '');
    const btn = el('button', {
      type: 'button', class: following.has(f.url) ? '' : 'primary', 'aria-label': following.has(f.url) ? `${f.name}: added` : `Add ${f.name}`,
      'aria-disabled': following.has(f.url) ? 'true' : null,
      onclick: async () => {
        if (btn.getAttribute('aria-disabled') === 'true') return;
        btn.setAttribute('aria-disabled', 'true');
        btn.textContent = 'Adding…';
        status.textContent = '';
        await addFeed({ url: f.url, title: f.name, kind: f.kind });
        queuePush();
        const r = await refreshFeed((await listFeeds()).find((x) => x.url === f.url));
        btn.textContent = 'Added';
        btn.className = '';
        btn.setAttribute('aria-label', `${f.name}: added`);
        status.textContent = r.error ? `Added, but it couldn't be fetched just now. ${r.error} It will try again on the next refresh.` : `Added: ${r.added} ${r.added === 1 ? 'article' : 'articles'}.`;
        announce(`${f.name} added.`);
        await refresh(true);
      },
    }, following.has(f.url) ? 'Added' : 'Add');
    const host = new URL(f.url).hostname.replace(/^(www|feeds?|rss)\./, '');
    return el('li', { class: 'dir-item' },
      el('div', { class: 'dir-text' },
        el('strong', {}, f.name), el('span', { class: 'muted small' }, ` · ${KIND_WORD[f.kind]} · ${host}`),
        el('p', { class: 'dir-about' }, f.about), status),
      btn);
  };
  clear(p).append(
    el('div', { class: 'panel-head' }, el('h2', { id: 'directory-title', tabindex: '-1' }, 'Starter feeds'),
      el('button', { type: 'button', onclick: () => { p.hidden = true; $('browse')?.focus(); } }, 'Done')),
    el('p', { class: 'muted small' }, `Well-known public feeds, free to read. Each address was checked on ${checkedOn}. Add any with one click; you can move it to a folder or unsubscribe later.`),
    ...DIRECTORY.map((t) => el('section', { class: 'dir-topic', 'aria-labelledby': `dir-${t.topic.replace(/\W+/g, '-')}` },
      el('h3', { id: `dir-${t.topic.replace(/\W+/g, '-')}` }, t.topic),
      el('ul', { class: 'dir-list' }, t.feeds.map(entry)))));
  p.hidden = false;
  $('directory-title').focus();
}

// ---- graveyard: dead feeds from the Wayback Machine -------------------------------------------

function showDead(key) {
  view = { type: 'dead', value: key };
  selected = -1;
  listLimit = PAGE;
  return refresh();
}

/** The graveyard panel: look up a dead feed, and each dead feed's autopsy and certificate. `focusKey` opens that one's reports. */
async function openGraveyard(focusKey = null, message = '') {
  const p = $('graveyard-panel');
  const input = el('input', { type: 'text', id: 'wayback-url', inputmode: 'url', spellcheck: 'false', placeholder: 'http://allthingsd.com/feed/' });
  const status = el('p', { id: 'wayback-status', class: 'status', role: 'status', 'aria-live': 'polite' }, message);
  const btn = el('button', { type: 'submit', class: 'primary' }, 'Find in the archive');
  const form = el('form', { class: 'row', autocomplete: 'off' }, input, btn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!input.value.trim()) { status.textContent = 'Paste the address of a feed that has stopped working.'; return; }
    btn.disabled = true;
    status.textContent = 'Asking the Wayback Machine for its saved copies of that feed…';
    const r = await resurrect(input.value);
    btn.disabled = false;
    if (!r.ok) { status.textContent = r.message; input.focus(); return; }
    await loadDead();
    const f = deadFeed(deadKey(r.feed.url)) || r.feed;
    const said = `Brought back ${f.name}: ${f.postCount} posts from the archive copy of ${longDate(f.fetchedAt)}. Its newest post: "${f.lastPostTitle}", ${longDate(f.lastPostDate)}.`;
    await showDead(f.key);
    await openGraveyard(f.key, said);
    announce(said);
  });
  const grave = (f) => {
    const open = f.key === focusKey;
    return el('li', { class: 'grave', dataset: { key: f.key } },
      el('h3', {}, f.name, ' ', badge(), f.lookedUp ? el('span', { class: 'muted small' }, ' found by a lookup') : null),
      el('p', { class: 'death' }, deathLine(f)),
      el('div', { class: 'actions' },
        el('button', { type: 'button', onclick: () => showDead(f.key) }, `Read its ${f.postCount} posts`),
        archiveLink(feedArchiveUrl(f), 'Archived feed', { describe: f.name })),
      el('details', { class: 'report', open }, el('summary', {}, `Autopsy report: ${f.name}`), autopsyView(f)),
      el('details', { class: 'report', open }, el('summary', {}, `Resurrection certificate: ${f.name}`), certificateView(f)));
  };
  clear(p).append(
    el('div', { class: 'panel-head' }, el('h2', { id: 'graveyard-title', tabindex: '-1' }, 'Graveyard'),
      el('button', { type: 'button', onclick: () => { p.hidden = true; $('graveyard-btn')?.focus(); } }, 'Done')),
    el('p', { class: 'muted small' }, 'Feeds that stopped publishing, brought back from the Wayback Machine (web.archive.org). Five come with the extension. Paste the address of another dead feed and the extension asks the archive for its newest saved copy, then rebuilds it here. Rebuilt feeds stay on this computer.'),
    el('label', { for: 'wayback-url' }, 'Dead feed address'),
    form,
    status,
    deadError ? el('p', { class: 'warn-box' }, deadError) : '', // a raw append prints null as "null"
    el('ul', { class: 'graveyard-list' }, dead.map(grave)));
  p.hidden = false;
  if (focusKey) p.querySelector(`li[data-key="${CSS.escape(focusKey)}"]`)?.scrollIntoView({ block: 'nearest' });
  else $('graveyard-title').focus();
}

// ---- detail ---------------------------------------------------------------------------------

async function open(i, { keepRead = false, focus = null } = {}) {
  const token = ++openToken;
  selected = i;
  const a = articles[i];
  if (!a) return;
  // list rows are small; the article's HTML is read now, only for the one being opened
  const full = a.html !== undefined || a.stub ? a : { ...(await getArticle(a.id)), ...a };
  if (token !== openToken) return; // a newer open() has started; let it draw
  if (!a.read && !keepRead && !a.resurrected) { a.read = true; await setRead(a.id, true); queuePush(); }
  const page = full.full || a.full;
  const showFull = !!page && fullView.get(a.id) !== 'excerpt';
  const body = el('div', { class: 'body' });
  if (showFull) body.append(sanitizeHtml(page.html, page.from || a.link));
  else if (a.stub) body.append(el('p', { class: 'notice-box' }, "You saved this on another computer, and it isn't downloaded on this one. Open the original to read it, or press Refresh: if its feed still lists it, it's downloaded and kept for reading offline."));
  else body.append(sanitizeHtml(full.html || '<p>(No content in the feed. Open the original to read it.)</p>', a.link));
  if (terms.length) highlightTree(body, terms);
  const audio = full.enclosure && /audio/i.test(full.enclosure.type || '') ? el('audio', { controls: true, preload: 'none', src: safeHref(full.enclosure.url) }) : null;
  clear($('detail')).append(el('div', {},
    el('button', { type: 'button', id: 'back-to-list', dataset: { action: 'back' }, onclick: () => option(i)?.focus() }, 'Back to list'),
    el('h2', { id: 'article-title', tabindex: '-1' }, el('a', { href: safeHref(linkOf(a)), target: '_blank', rel: 'noopener noreferrer' }, terms.length ? markText(a.title, terms) : a.title)),
    el('div', { class: 'meta' }, [a.source, formatDate(a.date), full.author, readTimeOf(a, showFull ? page.html : full.html)].filter(Boolean).join(' · '), a.resurrected ? [' ', badge()] : null),
    a.resurrected ? el('div', { class: 'actions' },
      archiveLink(a.archived, 'Open the archived copy', { describe: a.title }),
      a.archived ? el('button', { type: 'button', id: 'copy-link', title: 'Keyboard: c', dataset: { action: 'copy' }, onclick: () => copyLink(i) }, 'Copy link') : null) : el('div', { class: 'actions' },
      el('button', { type: 'button', title: 'Keyboard: m', dataset: { action: 'read' }, onclick: () => toggleRead(i) }, a.read ? 'Mark unread' : 'Mark read'),
      el('button', { type: 'button', title: 'Keyboard: s', dataset: { action: 'save' }, onclick: () => toggleSave(i) }, a.saved ? 'Remove from Saved' : 'Save for later'),
      a.link ? el('a', { class: 'button-link', href: safeHref(a.link), target: '_blank', rel: 'noopener noreferrer', title: 'Keyboard: o', dataset: { action: 'original' } }, 'Open original', el('span', { class: 'visually-hidden' }, ' (opens in a new tab)')) : null,
      a.link ? el('button', { type: 'button', id: 'copy-link', title: 'Keyboard: c', dataset: { action: 'copy' }, onclick: () => copyLink(i) }, 'Copy link') : null,
      a.link && canShare() ? el('button', { type: 'button', dataset: { action: 'share' }, onclick: () => shareArticle(i) }, 'Share…') : null),
    linkOf(a) ? el('div', { id: 'share-status', class: 'share-status', role: 'status' }) : null,
    a.link && !a.stub && !a.resurrected ? fullBar(i, a, page, showFull) : null,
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
    case 's': if (selected >= 0) go(() => toggleSave(selected)); break;
    case 'f': if (articles[selected]?.link && !articles[selected].stub && !articles[selected].resurrected) go(() => toggleFull(selected)); break;
    case 'c': if (articles[selected]?.link) go(() => copyLink(selected)); break; // copyLink uses the archived copy for a resurrected post
    case 'o': if (linkOf(articles[selected])) go(() => window.open(safeHref(linkOf(articles[selected])), '_blank', 'noopener')); break;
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
  if (location.hash === '#directory') setTimeout(() => openDirectory(), 0);
  await upgradeSearchIndex().catch(() => 0); // articles saved by older versions become fully searchable
  await loadDead().catch(() => { deadError = "The dead feeds couldn't be loaded."; });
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

$('browse').addEventListener('click', () => openDirectory());

$('graveyard-btn').addEventListener('click', () => openGraveyard());
