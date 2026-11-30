// Feed Resurrection on the web: a static page, no server, no account. Wiring only: the logic is the
// shared core/ (parsing, health, fetching, crypto, sanitising, extraction) plus state.js and broadsheet.js.
import { SNAPSHOTS } from './data/snapshots.js';
import { parseFeed } from '../core/feed.js';
import { assessAll, guessKind, KINDS, KIND_LABELS } from '../core/health.js';
import { renderHealth } from '../core/healthview.js';
import { fetchFeed, fetchPage } from '../core/fetcher.js';
import { el, clear, formatDate, safeHref } from '../core/dom.js';
import { sanitizeHtml } from '../core/sanitize.js';
import { extractArticle } from '../core/readable.js';
import { plainText } from '../core/search.js';
import { readingMinutes } from '../core/readtime.js';
import { encryptWithPassphrase, decryptWithPassphrase, RESURRECT_FORMAT } from '../core/crypto.js';
import { createState } from './state.js';
import { selectEdition } from './broadsheet.js';
import { createPlayer, editionParts, articleScript } from './radio.js';
import { mountThemePicker } from './theme.js';
import { loadVault, deathLine, longDate, articleArchiveUrl, feedArchiveUrl } from '../core/wayback.js';
import { autopsyView, certificateView, badge, archiveLink } from '../core/graveyardview.js';

const $ = (id) => document.getElementById(id);
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

export const MAX_FEEDS = 12;
export const state = createState();
/** The feeds on the page: bundled snapshots (judged as of capture) and live checks (this visit only, D10). */
export const entries = [];
let filter = 'all';
let openId = null;

const CAP_MESSAGE = `That's ${MAX_FEEDS} feeds, the most this page shows at once. Remove one under Feed health to add another.`;
const BLOCKED = "A web page can't read that site's feed directly (browsers block it)";

/** WebCrypto (and so the encrypted file) only exists on HTTPS pages and localhost. */
export const subtleAvailable = () => !!globalThis.crypto?.subtle;

// ---- bundled feeds ------------------------------------------------------------------------------

const canon = (u) => String(u).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
const ALIASES = {
  bbc: ['feeds.bbci.co.uk/news/rss.xml', 'bbc.co.uk/news', 'bbc.com/news'],
  verge: ['theverge.com/rss/index.xml', 'theverge.com', 'theverge.com/rss'],
  wbw: ['waitbutwhy.com/feed', 'waitbutwhy.com'],
};
export const snapshotFor = (url) => {
  const c = canon(url);
  return SNAPSHOTS.feeds.find((s) => canon(s.url) === c || (ALIASES[s.id] || []).some((a) => canon(a) === c));
};
const fromSnapshot = (s) => ({ id: s.id, name: s.name, url: s.url, parsed: parseFeed(s.xml, s.url), asOf: s.fetchedAt, origin: 'snapshot', defaultKind: s.kind });
const loaded = (url) => entries.find((e) => canon(e.url) === canon(url) || (snapshotFor(url) && e.id === snapshotFor(url).id));
const nextSample = () => SNAPSHOTS.feeds.find((s) => !entries.some((e) => e.id === s.id));

// ---- feeds on the page ----------------------------------------------------------------------------

function toArticles(e) {
  return e.parsed.items.map((it) => ({
    id: `${e.id}|${it.id}`, feedId: e.id, source: e.name, title: it.title, link: it.link, date: it.date, html: it.html,
    minutes: readingMinutes(plainText(it.html)),
  }));
}

/** Add a feed. Returns the entry, or null when the page already shows MAX_FEEDS feeds. */
export function addEntry(entry, kind) {
  if (entries.length >= MAX_FEEDS) return null;
  const e = { ...entry, kind: KINDS.includes(kind) ? kind : 'blog', all: assessAll(entry.parsed, entry.asOf) };
  e.articles = toArticles(e);
  entries.push(e);
  renderAll();
  return e;
}

/** Remove a feed from the page (its read marks and saved articles stay). */
export function removeEntry(id) {
  const i = entries.findIndex((e) => e.id === id);
  if (i < 0) return false;
  entries.splice(i, 1);
  if (openId && openId.startsWith(`${id}|`)) { stopArticleSpeech(); openId = null; articleRadio = null; clear($('article')); }
  filter = 'all';
  renderAll();
  return true;
}

const newestFirst = (a, b) => (b.date ?? -Infinity) - (a.date ?? -Infinity);
const allArticles = () => entries.flatMap((e) => e.articles.map((a) => ({ ...a, podcast: e.kind === 'podcast' }))).sort(newestFirst);
/** The reader also shows dead feeds opened from the graveyard; the radar, edition and file don't. */
const readerArticles = () => [...allArticles(), ...raised.flatMap((e) => e.articles)].sort(newestFirst);
const articleById = (id) => readerArticles().find((a) => a.id === id);

// ---- checker ------------------------------------------------------------------------------------

function kindSelect(label, value, onchange) {
  const s = el('select', { 'aria-label': label, onchange: (ev) => onchange(ev.target.value) },
    KINDS.map((k) => el('option', { value: k }, KIND_LABELS[k])));
  s.value = value;
  return s;
}

function showResult(e) {
  const box = clear($('check-result'));
  if (!e) return;
  const health = el('div');
  renderHealth(health, e.all, e.kind);
  box.append(el('div', { class: 'card' },
    el('div', { class: 'card-head' },
      el('strong', {}, e.name),
      el('label', { class: 'inline' }, 'Judge it as ', kindSelect(`What is ${e.name}?`, e.kind, (k) => { e.kind = k; renderHealth(health, e.all, k); renderAll(); }))),
    el('p', { class: 'muted small' }, originLine(e)),
    health));
}

const originLine = (e) => (e.origin === 'live' ? 'Fetched live just now. It stays for this visit only.' : `Saved copy captured ${day.format(e.asOf)}, judged as of that day.`);

async function onCheck(ev) {
  ev?.preventDefault?.();
  const status = $('check-status');
  const raw = $('check-url').value.trim();
  const chosen = $('check-kind').value;
  if (!raw) { status.textContent = 'Paste a feed address, or try a saved sample.'; return; }
  const have = loaded(raw);
  if (have) { status.textContent = `${have.name} is already below.`; showResult(have); return; }
  if (entries.length >= MAX_FEEDS) { status.textContent = CAP_MESSAGE; return; }

  const snap = snapshotFor(raw);
  if (snap) {
    const e = addEntry(fromSnapshot(snap), chosen || snap.kind);
    status.textContent = `${e.name}: scored from the saved copy captured ${day.format(e.asOf)}.`;
    showResult(e);
    return;
  }
  const btn = $('check-btn');
  btn.disabled = true;
  status.textContent = 'Fetching live…';
  try {
    const { feed, url } = await fetchFeed(raw, { timeoutMs: 5000 });
    const dup = loaded(url);
    if (dup) { status.textContent = `${dup.name} is already below.`; showResult(dup); return; }
    let name = feed.title;
    try { name = name || new URL(url).hostname; } catch { name = name || url; }
    const e = addEntry({ id: url, name, url, parsed: feed, asOf: Date.now(), origin: 'live' }, chosen || guessKind(url, feed));
    if (!e) { status.textContent = CAP_MESSAGE; return; }
    status.textContent = `${e.name}: fetched live just now, ${feed.items.length} articles. It stays for this visit only.`;
    showResult(e);
  } catch {
    const s = nextSample();
    if (!s) { status.textContent = `${BLOCKED}, and all three saved samples are already below.`; return; }
    const e = addEntry(fromSnapshot(s), s.kind);
    if (!e) { status.textContent = CAP_MESSAGE; return; }
    status.textContent = `${BLOCKED}, so here is the saved sample "${s.name}" instead. The extension has no such limit.`;
    showResult(e);
  } finally {
    btn.disabled = false;
  }
}

function onTrySample() {
  const status = $('check-status');
  const s = nextSample();
  if (!s) { status.textContent = 'All three saved samples are already below.'; return; }
  const e = addEntry(fromSnapshot(s), s.kind);
  if (!e) { status.textContent = CAP_MESSAGE; return; }
  status.textContent = `${e.name}: scored from the saved copy captured ${day.format(e.asOf)}.`;
  showResult(e);
}

// ---- reader -------------------------------------------------------------------------------------

const minutesLabel = (a) => (a.podcast ? 'podcast' : `${Math.max(1, a.minutes)} min read`);

function renderReader() {
  const sel = clear($('reader-filter'));
  sel.append(el('option', { value: 'all' }, 'All feeds'), ...entries.map((e) => el('option', { value: e.id }, e.name)),
    ...raised.map((e) => el('option', { value: e.id }, `${e.name} (resurrected)`)));
  if (filter !== 'all' && !entries.some((e) => e.id === filter) && !raised.some((e) => e.id === filter)) filter = 'all';
  sel.value = filter;
  const list = readerArticles().filter((a) => filter === 'all' || a.feedId === filter);
  const n = entries.length + raised.length;
  const dead = raised.find((e) => e.id === filter);
  $('reader-count').textContent = !list.length ? 'No articles yet. Check a feed above.'
    : dead ? `${list.length} posts from ${dead.name}, brought back from its archive copy of ${longDate(dead.asOf)}, newest first.`
      : `${list.length} articles${filter === 'all' ? ` from ${n} ${n === 1 ? 'feed' : 'feeds'}` : ''}, newest first.`;
  clear($('reader-list')).append(...list.map((a) => el('li', { class: state.isRead(a.id) ? 'read' : 'unread' },
    el('button', { type: 'button', class: 'article-link', onclick: () => openArticle(a.id) },
      el('span', { class: 't' }, a.title),
      el('span', { class: 'meta' }, [a.source, formatDate(a.date), minutesLabel(a), state.isRead(a.id) ? 'read' : 'unread'].join(' · '), a.resurrected ? [' ', badge()] : null)))));
}

function openArticle(id, { focus = true } = {}) {
  // a saved post from a dead feed: bring its feed back from the vault first
  if (!articleById(id) && id.startsWith(WAYBACK_ID)) raise(id.slice(WAYBACK_ID.length).split('|')[0]);
  const a = articleById(id);
  if (!a) return false;
  if (speaking?.kind === 'article' && speaking.id !== id) stopArticleSpeech(); // another article: stop reading the old one
  shown = { id, text: plainText(a.html || '') }; // the view below shows the feed text again
  openId = id;
  state.setRead(id, true);
  const box = clear($('article'));
  const body = el('div', { class: 'body' });
  body.append(sanitizeHtml(a.html || '<p>(The feed has no text for this article. Open the original to read it.)</p>', a.link));
  const status = el('p', { class: 'status', role: 'status' });
  const href = safeHref(a.link);
  const title = el('h3', { tabindex: '-1' }, a.title);
  const listen = el('button', { type: 'button', onclick: () => onArticleListen(a) }, 'Listen');
  const stopListening = el('button', { type: 'button', hidden: true, onclick: () => stopArticleSpeech() }, 'Stop');
  articleRadio = { id, listen, stop: stopListening, status: el('p', { class: 'status', role: 'status' }) };
  renderArticleRadio();
  box.append(
    title,
    el('p', { class: 'meta' }, [a.source, formatDate(a.date), minutesLabel(a)].join(' · '), a.resurrected ? [' ', badge()] : null),
    el('div', { class: 'actions' },
      el('button', { type: 'button', onclick: () => { stopArticleSpeech(); state.setRead(id, false); openId = null; articleRadio = null; clear($('article')); renderAll(); } }, 'Mark unread'),
      el('button', { type: 'button', onclick: () => { if (state.isSaved(id)) state.unsave(id); else state.save(a.resurrected ? { ...a, link: a.archived || '' } : a); openArticle(id, { focus: false }); } }, state.isSaved(id) ? 'Remove from vault' : 'Save for later'),
      // a dead site's own address is gone or now belongs to someone else: never fetch or link it
      listen,
      stopListening,
      href !== '#' && !a.resurrected ? el('button', { type: 'button', onclick: () => readFull(a, body, status) }, 'Read full article') : null,
      href !== '#' && !a.resurrected ? el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, 'Open original') : null,
      a.resurrected ? archiveLink(a.archived, 'Open the archived copy', { describe: a.title }) : null),
    status,
    articleRadio.status,
    body);
  renderAll();
  if (focus) { box.scrollIntoView?.({ block: 'start' }); title.focus?.(); }
  return true;
}

/** Best effort from a web page: most sites don't let a page read them. Failures keep the feed's text. */
async function readFull(a, body, status) {
  status.textContent = 'Getting the full article…';
  try {
    const r = await fetchPage(a.link);
    const x = extractArticle(r.text, { baseUrl: r.url, excerpt: a.html, title: a.title });
    if (!x.ok) { status.textContent = `Couldn't get the full article. ${x.reason} The feed's version is shown below.`; return; }
    if (x.same) { status.textContent = 'The feed already includes this article in full.'; return; }
    clear(body).append(sanitizeHtml(x.html, r.url));
    if (openId === a.id) shown = { id: a.id, text: x.text }; // Listen now reads the full text shown
    status.textContent = 'Full article, cleaned of navigation and clutter.';
  } catch (e) {
    const hint = /Couldn't reach/.test(e.message) ? ' A web page often isn\'t allowed to read other sites at all; the extension is.' : '';
    status.textContent = `Couldn't get the full article. ${e.message}${hint} The feed's version is shown below.`;
  }
}

// ---- health radar ---------------------------------------------------------------------------------

function renderRadar() {
  const counts = { healthy: 0, mixed: 0, poor: 0 };
  for (const e of entries) counts[e.all.byKind[e.kind].verdict]++;
  const parts = ['healthy', 'mixed', 'poor'].filter((v) => counts[v]).map((v) => `${counts[v]} ${v}`);
  $('radar-summary').textContent = entries.length ? `${entries.length} ${entries.length === 1 ? 'feed' : 'feeds'}: ${parts.join(', ')}.` : 'No feeds on the page.';
  clear($('radar-list')).append(...entries.map((e) => {
    const r = e.all.byKind[e.kind];
    return el('li', { class: `radar-card v-${r.verdict}` },
      el('div', { class: 'radar-head' },
        el('strong', {}, e.name),
        el('span', { class: 'score' }, el('span', { class: 'num' }, String(r.score)), '/100 ', el('span', { class: 'verdict' }, r.verdict === 'healthy' ? 'Healthy' : r.verdict === 'mixed' ? 'Mixed' : 'Poor'))),
      el('p', { class: 'muted small' }, `${KIND_LABELS[e.kind]} · ${r.freshness} · ${e.origin === 'live' ? 'live, this visit only' : `saved copy, ${day.format(e.asOf)}`}`),
      el('p', {}, r.summary),
      el('div', { class: 'actions' },
        kindSelect(`What is ${e.name}?`, e.kind, (k) => { e.kind = k; renderAll(); }),
        el('button', { type: 'button', 'aria-label': `Remove ${e.name}`, onclick: () => { removeEntry(e.id); $('check-status').textContent = `Removed ${e.name}.`; } }, 'Remove')));
  }));
}

// ---- broadsheet -----------------------------------------------------------------------------------

function renderBroadsheet() {
  const ed = selectEdition(allArticles(), { isRead: state.isRead });
  const status = $('edition-status');
  if (ed.items.length) status.textContent = `${ed.items.length} ${ed.items.length === 1 ? 'article' : 'articles'}, about ${ed.minutes} ${ed.minutes === 1 ? 'minute' : 'minutes'}.`;
  else if (ed.onlyPodcasts) status.textContent = 'Your unread articles are podcasts — they stay in the reader, not in today\'s edition.';
  else status.textContent = 'All caught up. Nothing unread.';
  clear($('edition-list')).append(...ed.items.map((a) => el('li', {},
    el('button', { type: 'button', class: 'article-link', onclick: () => openArticle(a.id) },
      el('span', { class: 't' }, a.title),
      el('span', { class: 'meta' }, `${a.source} · ${Math.max(1, a.minutes)} min read`)))));
}

// ---- Ghost Radio: today's edition read aloud ------------------------------------------------------
// The browser's own speech only: nothing is sent anywhere and nothing is fetched for speech.
// One player, so one thing speaks at a time: the edition briefing or the open article.

/** What is being read: { kind: 'edition', owner, titles } or { kind: 'article', id }; null before anything. */
let speaking = null;
const player = createPlayer({ lang: document.documentElement?.lang || 'en', onChange: renderRadio });

function renderRadio(c = { state: player.state, part: 0, message: player.message }) {
  const edition = speaking?.kind === 'edition';
  const live = c.state !== 'idle';
  $('radio-listen').disabled = !player.supported;
  $('radio-pause').disabled = !(edition && live);
  $('radio-pause').textContent = edition && c.state === 'paused' ? 'Resume' : 'Pause';
  $('radio-stop').disabled = !(edition && live);
  if (!player.supported) $('radio-status').textContent = player.message;
  else if (edition) {
    const i = speaking.owner[c.part] ?? 0;
    $('radio-status').textContent = c.message || (c.state === 'playing' ? `Reading ${i + 1} of ${speaking.titles.length}: ${speaking.titles[i]}` : '');
  } else if (speaking) $('radio-status').textContent = '';
  renderArticleRadio(c);
}

/** Listen: read the current edition, headline and first lines, in edition order. */
export async function listenToEdition() {
  const ed = selectEdition(allArticles(), { isRead: state.isRead });
  if (!ed.items.length) { $('radio-status').textContent = 'Nothing unread to read aloud.'; return { ok: false }; }
  const parts = editionParts(ed.items);
  speaking = { kind: 'edition', owner: parts.flatMap((p, i) => p.map(() => i)), titles: ed.items.map((a) => a.title) };
  player.setRate($('radio-rate').value);
  return player.play(parts.flat());
}

// ---- Ghost Radio: the open article read aloud ------------------------------------------------------

/** The open article's text as shown: its feed text, or the full text once "Read full article" worked. */
let shown = { id: null, text: '' };
/** The open article's Listen controls: { id, listen, stop, status }. */
let articleRadio = null;

function renderArticleRadio(c = { state: player.state, message: player.message }) {
  if (!articleRadio) return;
  const mine = speaking?.kind === 'article' && speaking.id === articleRadio.id;
  articleRadio.listen.textContent = mine && c.state === 'playing' ? 'Pause reading' : mine && c.state === 'paused' ? 'Resume reading' : 'Listen';
  articleRadio.stop.hidden = !(mine && c.state !== 'idle');
  articleRadio.status.textContent = mine ? c.message || (c.state === 'playing' ? 'Reading the article aloud.' : '') : '';
}

/** Listen on the open article: start reading what is shown; pressed again, pause or resume. */
export function onArticleListen(a) {
  if (speaking?.kind === 'article' && speaking.id === a.id && player.state === 'playing') { player.pause(); return null; }
  if (speaking?.kind === 'article' && speaking.id === a.id && player.state === 'paused') { player.resume(); return null; }
  speaking = { kind: 'article', id: a.id };
  player.setRate($('radio-rate').value);
  return player.play(articleScript(a.title, shown.id === a.id ? shown.text : plainText(a.html || '')));
}

/** Stop the open article's reading (the edition briefing is left alone). */
function stopArticleSpeech() {
  if (speaking?.kind === 'article' && player.state !== 'idle') player.stop();
}

function onRadioPause() {
  if (speaking?.kind !== 'edition') return;
  if (player.state === 'paused') player.resume(); else player.pause();
}

// ---- read-later vault -----------------------------------------------------------------------------

function renderVault() {
  const saved = state.saved();
  const list = clear($('vault-list'));
  if (!saved.length) { list.append(el('li', { class: 'muted' }, 'Nothing saved yet. Use "Save for later" on any article.')); return; }
  list.append(...saved.map((s) => el('li', {},
    el('span', { class: 't' }, s.title),
    el('span', { class: 'meta' }, [s.source, formatDate(s.date)].filter(Boolean).join(' · ')),
    el('div', { class: 'actions' },
      el('button', { type: 'button', 'aria-label': `Open ${s.title}`, onclick: () => openSaved(s) }, 'Open'),
      el('button', { type: 'button', 'aria-label': `Remove ${s.title} from the vault`, onclick: () => { state.unsave(s.id); renderAll(); } }, 'Remove')))));
}

function openSaved(s) {
  const note = $('vault-status');
  note.textContent = '';
  if (openArticle(s.id)) return; // its feed is on the page: read it here
  const href = safeHref(s.link);
  if (href === '#') { note.textContent = "That saved link isn't a web address, so it wasn't opened."; return; }
  globalThis.open(href, '_blank', 'noopener');
}

// ---- your file (.resurrect) -----------------------------------------------------------------------

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove?.();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function onExport() {
  const status = $('file-status');
  const pass = $('file-pass').value;
  if (pass.length < 8) { status.textContent = 'Use a passphrase of at least 8 characters.'; return; }
  status.textContent = 'Encrypting…';
  const payload = state.exportPayload(entries);
  const file = await encryptWithPassphrase(pass, payload, { format: RESURRECT_FORMAT });
  const name = `feed-resurrection-${new Date().toISOString().slice(0, 10)}.resurrect`;
  download(name, JSON.stringify(file));
  status.textContent = `Saved ${payload.feeds.length} feeds, ${payload.read.length} read marks and ${payload.saved.length} saved articles to ${name}. Keep the passphrase: without it the file can't be opened.`;
}

async function onImport() {
  const status = $('file-status');
  const file = $('import-file').files?.[0];
  if (!file) { status.textContent = 'Choose a .resurrect file first.'; return; }
  let obj;
  try { obj = JSON.parse(await file.text()); } catch { status.textContent = "That isn't a .resurrect file."; return; }
  let decrypted;
  try { decrypted = await decryptWithPassphrase($('file-pass').value, obj, { format: RESURRECT_FORMAT }); } catch (e) { status.textContent = e.message; return; }
  const v = state.validatePayload(decrypted);
  if (!v.ok) { status.textContent = v.message; return; }
  status.textContent = 'Loading the feeds in the file…';
  let landed = 0, full = false;
  const failed = [];
  for (const f of v.payload.feeds) {
    if (loaded(f.url)) { landed++; continue; }
    if (entries.length >= MAX_FEEDS) { full = true; failed.push(f.name || f.url); continue; }
    const snap = snapshotFor(f.url);
    if (snap) { addEntry(fromSnapshot(snap), f.kind || snap.kind); landed++; continue; }
    try {
      const { feed, url } = await fetchFeed(f.url, { timeoutMs: 5000 });
      addEntry({ id: url, name: f.name || feed.title || url, url, parsed: feed, asOf: Date.now(), origin: 'live' }, f.kind || guessKind(url, feed));
      landed++;
    } catch {
      failed.push(f.name || f.url);
    }
  }
  if (!landed) {
    status.textContent = "None of the file's feeds could be loaded here, so your read marks and saved articles on this page were left as they were.";
    return;
  }
  state.applyPayload(v.payload); // only now: at least one feed from the file is on the page (D7, fix 4)
  renderAll();
  const why = full ? CAP_MESSAGE : `${BLOCKED}.`;
  status.textContent = `Opened the file: ${landed} of ${v.payload.feeds.length} feeds are on the page, and your read marks and ${v.payload.saved.length} saved articles were restored.`
    + (failed.length ? ` Not loaded: ${failed.join(', ')}. ${why}` : '');
}

// ---- graveyard: dead feeds from the bundled vault ---------------------------------------------------
// The copies were saved from the Wayback Machine and ship with this page. The page never asks the
// archive for anything: web.archive.org doesn't let other web pages read it.

/** The bundled vault, read once; null if the file couldn't be used (the rest of the page still works). */
export let graveyard = null;
/** The vault file, bundled next to this page. Fetched at run time (works in any browser); if it can't be read, only the graveyard says so. */
export const VAULT_URL = new URL('./data/vault.json', import.meta.url).href;
async function loadGraveyard(fetchImpl = globalThis.fetch) {
  try {
    const res = await fetchImpl(VAULT_URL);
    if (!res.ok) throw new Error(`vault: ${res.status}`);
    graveyard = loadVault(await res.json());
  } catch {
    graveyard = null;
  }
  return graveyard;
}
/** Dead feeds opened in the reader. */
export const raised = [];
const WAYBACK_ID = 'wayback:';

/** Put a dead feed's archived posts in the reader (once). Returns its entry, or null. */
function raise(vaultId) {
  const have = raised.find((e) => e.dead.id === vaultId);
  if (have) return have;
  const f = graveyard?.feeds.find((x) => x.id === vaultId);
  if (!f) return null;
  const e = { id: `${WAYBACK_ID}${f.id}`, name: f.name, url: f.url, parsed: f.parsed, asOf: f.fetchedAt, origin: 'wayback', kind: f.kind, dead: f };
  e.articles = toArticles(e).map((a) => ({ ...a, resurrected: true, archived: articleArchiveUrl(f, a.link) }));
  raised.push(e);
  return e;
}

/** Open a dead feed: its posts, newest first, in the reader. */
export function openDeadFeed(vaultId) {
  const e = raise(vaultId);
  if (!e) return null;
  filter = e.id;
  renderAll();
  $('reader').scrollIntoView?.({ block: 'start' });
  $('reader-list').querySelector?.('button')?.focus();
  return e;
}

let graveyardLoading = true;
function renderGraveyard() {
  const note = $('graveyard-note');
  const list = clear($('graveyard-list'));
  if (graveyardLoading) { note.textContent = 'Loading the saved copies of dead feeds…'; return; }
  if (!graveyard) { note.textContent = "The saved copies of dead feeds couldn't be loaded, so the graveyard is empty this time."; return; }
  note.textContent = `Blogs that stopped publishing, readable again. Their feeds were saved from the Wayback Machine (web.archive.org) and are bundled with this page: this collection was put together on ${longDate(graveyard.capturedAt)}. Nothing here is fetched from the archive while you read, unless you click 'Open the archived copy' or 'Archived feed'.`;
  const byDeath = [...graveyard.feeds].sort((a, b) => a.deathYear - b.deathYear || a.name.localeCompare(b.name));
  list.append(...byDeath.map((f) => el('li', { class: 'grave' },
    el('h3', {}, f.name, ' ', badge()),
    el('p', { class: 'death' }, deathLine(f)),
    el('div', { class: 'actions' },
      el('button', { type: 'button', 'aria-label': `Read the ${f.postCount} posts brought back from ${f.name}`, onclick: () => openDeadFeed(f.id) }, `Read its last ${f.postCount} posts`),
      archiveLink(feedArchiveUrl(f), 'Archived feed', { describe: f.name })),
    el('details', { class: 'report' }, el('summary', {}, `Autopsy report: ${f.name}`), autopsyView(f)),
    el('details', { class: 'report' }, el('summary', {}, `Resurrection certificate: ${f.name}`), certificateView(f)))));
}

// ---- go -----------------------------------------------------------------------------------------

export function renderAll() {
  renderReader();
  renderRadar();
  renderBroadsheet();
  renderVault();
}

mountThemePicker($('theme'));
$('check-form').addEventListener('submit', onCheck);
$('try-sample').addEventListener('click', onTrySample);
$('reader-filter').addEventListener('change', (ev) => { filter = ev.target.value; renderReader(); });
$('export-btn').addEventListener('click', onExport);
$('import-btn').addEventListener('click', onImport);
$('radio-listen').addEventListener('click', listenToEdition);
$('radio-pause').addEventListener('click', onRadioPause);
$('radio-stop').addEventListener('click', () => player.stop());
$('radio-rate').addEventListener('change', (ev) => player.setRate(ev.target.value));
renderRadio();

if (!subtleAvailable()) {
  $('file-status').textContent = 'This page must be served over HTTPS or localhost for the encrypted file to work. The reader still works — only the encrypted file is off.';
  $('export-btn').disabled = true;
  $('import-btn').disabled = true;
}

// The page never opens empty: BBC News only, so the other two samples stay for the fallback and "try a sample".
const first = SNAPSHOTS.feeds.find((s) => s.id === 'bbc') || SNAPSHOTS.feeds[0];
const firstEntry = addEntry(fromSnapshot(first), first.kind);
showResult(firstEntry);
$('check-status').textContent = `${first.name}: scored from the saved copy captured ${day.format(first.fetchedAt)}. Paste another feed, or try a saved sample.`;
if (SNAPSHOTS.synthetic) $('sample-note').hidden = false;
renderGraveyard();
/** Resolves once the graveyard has its vault (or its error message). */
export const graveyardReady = loadGraveyard().finally(() => { graveyardLoading = false; renderGraveyard(); });
