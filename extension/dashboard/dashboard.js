import { el, clear } from '../lib/dom.js';
import { followTheme } from '../lib/theme.js';
import { KINDS, KIND_LABELS, RULES, PENALTY } from '../lib/health.js';
import { sortRows, summaryLine, trend } from '../lib/dashboard.js';
import { scoreAndRecord } from '../lib/healthlog.js';
import { updateFeed, removeFeed, listFeeds } from '../lib/store.js';
import { refreshAll, refreshFeed } from '../lib/refresh.js';
import { pushNow } from '../lib/syncer.js';

const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
let rows = [];

/** A small line of the recorded daily scores. Decorative: the trend sentence says the same in words. */
function sparkline(history) {
  if (!history || history.length < 2) return null;
  const w = 84, h = 22, first = history[0][0], last = history[history.length - 1][0];
  const span = Math.max(1, last - first);
  const pts = history.map(([d, s]) => `${(((d - first) / span) * (w - 2) + 1).toFixed(1)},${(h - 1 - (s / 100) * (h - 2)).toFixed(1)}`).join(' ');
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('width', w);
  svg.setAttribute('height', h);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'spark');
  const line = document.createElementNS(SVG, 'polyline');
  line.setAttribute('points', pts);
  svg.append(line);
  return svg;
}

const host = (u) => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return u; } };
const lastPost = (r) => (r.result.freshness || '').replace(/^Last post: /, '').replace(/^today$/, 'Today');

function row(r) {
  const f = r.feed;
  const name = f.title || f.url;
  const kind = el('select', { 'aria-label': `What is ${name}?`, onchange: async (e) => { await updateFeed(f.url, { kind: e.target.value }); pushNow(); await load(); } },
    KINDS.map((k) => el('option', { value: k, selected: k === r.kind }, KIND_LABELS[k])));
  const open = el('a', { href: `../reader/reader.html#feed=${encodeURIComponent(f.url)}` }, name);
  const actions = el('td', { class: 'actions' },
    r.state !== 'scored' ? el('button', { type: 'button', onclick: (e) => refreshOne(f, e.target) }, 'Refresh') : null,
    el('button', { type: 'button', class: 'quiet', 'aria-label': `Unsubscribe from ${name}`, onclick: () => unsubscribe(f) }, 'Unsubscribe'));

  if (r.state !== 'scored') {
    return el('tr', { class: `state-${r.state}` },
      el('th', { scope: 'row' }, open, el('div', { class: 'url', title: f.url }, host(f.url))),
      el('td', { class: 'kind', 'data-label': 'Kind' }, kind),
      el('td', { class: 'score' }, el('span', { class: 'num' }, '—'), el('span', { class: 'verdict' }, r.state === 'error' ? 'Unavailable' : 'Not scored')),
      el('td', { 'data-label': 'Last post' }, '—'),
      el('td', {}, el('p', {}, r.message)),
      actions);
  }

  const t = trend(f.health?.history, r.result.score, Date.now());
  return el('tr', { class: `v-${r.result.verdict}` },
    el('th', { scope: 'row' }, open, el('div', { class: 'url', title: f.url }, host(f.url))),
    el('td', { class: 'kind', 'data-label': 'Kind' }, kind),
    el('td', { class: 'score' },
      el('span', { class: 'num' }, r.result.score), el('span', { class: 'of' }, '/100'),
      el('span', { class: 'verdict' }, r.result.verdict === 'healthy' ? 'Healthy' : r.result.verdict === 'mixed' ? 'Mixed' : 'Poor')),
    el('td', { class: 'last', 'data-label': 'Last post' }, lastPost(r)),
    el('td', {},
      el('p', {}, r.result.summary),
      el('p', { class: `trend trend-${t.direction}` }, sparkline(f.health?.history), el('span', {}, t.text)),
      f.lastError ? el('p', { class: 'err' }, `Last refresh failed: ${f.lastError} The score uses the articles already saved.`) : null),
    actions);
}

function render() {
  const sorted = sortRows(rows, $('sort').value);
  $('summary').textContent = summaryLine(rows);
  clear($('rows')).append(...sorted.map(row));
  $('health-table').hidden = !rows.length;
  $('empty').hidden = !!rows.length;
}

async function load() {
  rows = await scoreAndRecord();
  render();
}

async function refreshOne(feed, btn) {
  btn.disabled = true;
  btn.textContent = 'Refreshing…';
  await refreshFeed((await listFeeds()).find((f) => f.url === feed.url) || feed);
  await load();
}

async function unsubscribe(feed) {
  if (!confirm(`Unsubscribe from ${feed.title || feed.url}? Its saved articles on this computer are removed.`)) return;
  await removeFeed(feed.url);
  pushNow();
  await load();
}

$('sort').addEventListener('change', render);
$('refresh-all').addEventListener('click', async () => {
  const b = $('refresh-all');
  b.disabled = true;
  await refreshAll((done, total) => { b.textContent = `Refreshing ${done} of ${total}…`; });
  b.textContent = 'Refresh all';
  b.disabled = false;
  await load();
});

// the "how it works" table comes straight from the rules the scorer uses, so it can't drift
$('pen-dead').textContent = PENALTY.dead;
$('pen-quiet').textContent = PENALTY.quiet;
$('pen-spam').textContent = PENALTY.spam;
$('pen-volume').textContent = PENALTY.volume;
clear($('rules')).append(...KINDS.map((k) => el('tr', {},
  el('th', { scope: 'row' }, KIND_LABELS[k]),
  el('td', {}, `${RULES[k].quiet} days`),
  el('td', {}, `${RULES[k].dead} days`),
  el('td', {}, `${RULES[k].perDay} posts a day`),
  el('td', {}, `${RULES[k].pixels} pixels an article`))));

load();

followTheme();
