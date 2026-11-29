// Demo page. Runs entirely in the browser. No server, no sign-in.
// The scoring and parsing code is the same code the extension ships (../extension/lib).
import { SNAPSHOTS } from './data/snapshots.js';
import { parseFeed } from '../extension/lib/feed.js';
import { assessAll, guessKind, KINDS } from '../extension/lib/health.js';
import { renderHealth } from '../extension/lib/healthview.js';
import { fetchFeed } from '../extension/lib/fetcher.js';
import { el, clear, safeHref } from '../extension/lib/dom.js';

const $ = (id) => document.getElementById(id);
const MAX_FEEDS = 3;
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

const canon = (u) => String(u).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
const ALIASES = {
  bbc: ['feeds.bbci.co.uk/news/rss.xml', 'bbc.co.uk/news', 'bbc.com/news'],
  verge: ['theverge.com/rss/index.xml', 'theverge.com', 'theverge.com/rss'],
  wbw: ['waitbutwhy.com/feed', 'waitbutwhy.com', 'waitbutwhy.com/feed/'],
};
const snapshotFor = (url) => {
  const c = canon(url);
  return SNAPSHOTS.feeds.find((s) => canon(s.url) === c || (ALIASES[s.id] || []).some((a) => canon(a) === c));
};

const state = { feeds: [] }; // { id, name, url, kind, parsed, all, origin, asOf }
let kindTouched = false;

// ---- adding feeds ---------------------------------------------------------------------------

function fromSnapshot(s) {
  const parsed = parseFeed(s.xml, s.url);
  // A snapshot is judged as of the moment it was captured, so it never "ages" into dead.
  const asOf = s.fetchedAt;
  return { id: s.id, name: s.name, url: s.url, parsed, asOf, origin: 'snapshot', defaultKind: s.kind, synthetic: s.synthetic };
}

function addEntry(entry, kind) {
  const all = assessAll(entry.parsed, entry.asOf);
  state.feeds.push({ ...entry, kind, all });
  render();
}

function nextSample() {
  return SNAPSHOTS.feeds.find((s) => !state.feeds.some((f) => f.id === s.id));
}

function suggestNext() {
  const n = nextSample();
  if (n && state.feeds.length < MAX_FEEDS) {
    $('feed-url').value = n.url;
    if (!kindTouched) $('feed-kind').value = n.kind;
  }
}

async function onSubmit(e) {
  e.preventDefault();
  const status = $('check-status');
  const raw = $('feed-url').value.trim();
  const kind = $('feed-kind').value;
  if (!raw) { status.textContent = 'Paste a feed address, or press the button to try a saved sample.'; return; }
  if (state.feeds.length >= MAX_FEEDS) { status.textContent = `That's ${MAX_FEEDS} feeds. Remove one to add another.`; return; }

  const snap = snapshotFor(raw);
  if (snap) {
    if (state.feeds.some((f) => f.id === snap.id)) { status.textContent = `${snap.name} is already below.`; return; }
    addEntry(fromSnapshot(snap), kind);
    status.textContent = `${snap.name}: scored from the saved snapshot taken ${day.format(snap.fetchedAt)}.`;
    kindTouched = false;
    suggestNext();
    return;
  }

  const btn = e.submitter || document.querySelector('#check-form button');
  btn.disabled = true;
  status.textContent = 'Fetching live…';
  try {
    const { feed, url } = await fetchFeed(raw, { timeoutMs: 5000 });
    if (state.feeds.some((f) => f.url === url)) { status.textContent = 'That feed is already below.'; return; }
    const name = feed.title || new URL(url).hostname;
    const picked = kindTouched ? kind : guessKind(url, feed);
    addEntry({ id: url, name, url, parsed: feed, asOf: Date.now(), origin: 'live' }, picked);
    status.textContent = `${name}: fetched live, ${feed.items.length} articles.`;
    kindTouched = false;
    suggestNext();
  } catch {
    // Browsers stop web pages from reading most sites' feeds. Fall back to a saved sample, and say so.
    const s = nextSample();
    if (!s) { status.textContent = "Couldn't read that feed from a web page, and all three saved samples are already below."; return; }
    addEntry(fromSnapshot(s), s.kind);
    status.textContent = `A web page can't read that site's feed directly (browsers block it), so here is the saved sample "${s.name}" instead. The extension has no such limit.`;
    suggestNext();
  } finally {
    btn.disabled = false;
  }
}

// ---- rendering ------------------------------------------------------------------------------

function render() {
  const cards = clear($('cards'));
  state.feeds.forEach((f, i) => {
    const health = el('div');
    renderHealth(health, f.all, f.kind);
    const picker = el('select', { 'aria-label': `What is ${f.name}?`, onchange: (e) => { f.kind = e.target.value; renderHealth(health, f.all, f.kind); } },
      KINDS.map((k) => el('option', { value: k, selected: k === f.kind }, k[0].toUpperCase() + k.slice(1))));
    cards.append(el('div', { class: 'card' },
      el('div', { class: 'card-head' },
        el('div', {}, el('span', { class: `tag c${i}` }, f.name), ' ',
          el('span', { class: 'muted small' }, f.origin === 'live' ? 'fetched live' : `saved snapshot, ${day.format(f.asOf)}`)),
        el('div', { class: 'tools' }, picker,
          el('button', { type: 'button', class: 'remove', onclick: () => { state.feeds.splice(i, 1); render(); suggestNext(); } }, 'Remove'))),
      health));
  });
  renderTimeline();
}

function renderTimeline() {
  const wrap = $('timeline-wrap');
  const list = clear($('timeline'));
  wrap.hidden = !state.feeds.length;
  const rows = state.feeds.flatMap((f, i) => f.parsed.items.map((it) => ({ ...it, label: f.name, idx: i })));
  // Sort on the parsed timestamp. Raw date text differs between feeds and can't be compared.
  rows.sort((a, b) => (b.date ?? -Infinity) - (a.date ?? -Infinity));
  for (const r of rows.slice(0, 40)) {
    list.append(el('li', {},
      el('a', { href: safeHref(r.link), target: '_blank', rel: 'noopener noreferrer' }, r.title),
      el('div', { class: 'meta' }, el('span', { class: `tag c${r.idx}` }, r.label), el('time', { datetime: r.date ? new Date(r.date).toISOString() : '' }, r.date ? when.format(r.date) : 'undated'))));
  }
}

// ---- same story, two ways -------------------------------------------------------------------

function plain(html) {
  const d = new DOMParser().parseFromString(String(html || ''), 'text/html');
  return (d.body.textContent || '').replace(/\s+/g, ' ').trim();
}

function showStory(entry, live) {
  const items = entry.parsed.items.filter((i) => i.date !== null).sort((a, b) => b.date - a.date);
  const item = items[0] || entry.parsed.items[0];
  if (!item) return;
  $('social-headline').textContent = item.title;
  $('reader-headline').textContent = item.title;
  $('reader-meta').textContent = `${entry.name} · ${item.date ? when.format(item.date) : ''}`;
  const summary = plain(item.html);
  $('reader-summary').textContent = summary.length > 220 ? summary.slice(0, 217) + '…' : summary;
  const how = live ? 'fetched live just now' : `saved in this page on ${day.format(entry.asOf)}`;
  $('story-source').textContent = entry.synthetic && !live
    ? `The headline comes from the saved ${entry.name} sample, which is placeholder data until real snapshots are captured.`
    : `The headline is a real item from the ${entry.name} feed, ${how}.`;
}

async function loadStory() {
  const snap = SNAPSHOTS.feeds.find((s) => s.id === 'bbc') || SNAPSHOTS.feeds[0];
  const entry = fromSnapshot(snap);
  showStory(entry, false); // instant, from the saved copy
  try {
    // Most sites block this from a web page. When it works, the headline is live.
    const { feed } = await fetchFeed(snap.url, { timeoutMs: 3000 });
    if (feed.items.length) showStory({ ...entry, parsed: feed, asOf: Date.now(), synthetic: false }, true);
  } catch { /* the saved copy stays */ }
}

// ---- video ----------------------------------------------------------------------------------

// No <video> element exists in the page. It is added only when the file is really there,
// so a missing file never produces a broken player. The written list stays as the fallback.
async function wireVideo() {
  const slot = $('video-slot');
  try {
    const res = await fetch(slot.dataset.src, { method: 'HEAD', cache: 'no-cache' });
    if (!res.ok || !/^video\//i.test(res.headers.get('content-type') || '')) return;
  } catch {
    return;
  }
  const v = el('video', { id: 'demo-video', controls: true, muted: true, playsinline: true, preload: 'metadata', width: '960' },
    el('source', { src: slot.dataset.src, type: 'video/mp4' }),
    el('track', { kind: 'captions', src: slot.dataset.captions, srclang: 'en', label: 'English', default: true }));
  slot.append(v);
  $('video-fallback').hidden = true;
}

// ---- install: copy buttons ---------------------------------------------------------------

function wireCopyButtons() {
  for (const btn of document.querySelectorAll('button.copy')) {
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copy;
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = 'Copied';
      } catch {
        btn.textContent = 'Select and copy it';
      }
      setTimeout(() => { btn.textContent = 'Copy'; }, 2000);
    });
  }
}

// ---- go -------------------------------------------------------------------------------------

$('check-form').addEventListener('submit', onSubmit);
$('feed-kind').addEventListener('change', () => { kindTouched = true; });
$('feed-url').addEventListener('input', () => {
  const s = snapshotFor($('feed-url').value);
  if (s && !kindTouched) $('feed-kind').value = s.kind;
});

if (SNAPSHOTS.synthetic) {
  const n = $('sample-note');
  n.hidden = false;
  n.textContent = 'These saved feeds are placeholder data for now. Real snapshots are captured by "npm run snapshots" (it needs internet access) and by the deploy workflow.';
}

// The page never opens empty: the first saved feed is scored and listed right away.
const first = SNAPSHOTS.feeds[0];
addEntry(fromSnapshot(first), first.kind);
$('check-status').textContent = `${first.name}: scored from the saved snapshot taken ${day.format(first.fetchedAt)}. Add another feed to merge them.`;
suggestNext();
loadStory();
wireVideo();
wireCopyButtons();
