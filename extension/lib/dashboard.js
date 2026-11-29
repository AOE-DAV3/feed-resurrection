// The health dashboard's logic: score every subscribed feed from its saved articles, keep a short
// per-day score history so a feed going quiet shows its score dropping, and describe the change
// in plain words. Pure functions; the page in dashboard/ draws the result.
import { assessAll, DAY, KIND_LABELS } from '../../core/health.js';

export const HISTORY_DAYS = 60;
export const dayNumber = (ms) => Math.floor(ms / DAY);

/**
 * Health of one subscribed feed, judged as the kind the user chose, from the articles saved on
 * this computer. `state` says whether there is anything to judge yet.
 */
export function feedHealth(feed, articles, now = Date.now()) {
  const kind = feed.kind || 'blog';
  if (!articles.length) {
    if (!feed.lastFetched) return { feed, kind, state: 'waiting', message: 'Not fetched yet. Press Refresh to fetch and score it.' };
    if (feed.lastError) return { feed, kind, state: 'error', message: `Couldn't fetch it: ${feed.lastError}` };
  }
  const all = assessAll({ items: articles.map((a) => ({ date: a.date, html: a.html })) }, now);
  return { feed, kind, state: 'scored', result: all.byKind[kind], measure: all.measure, byKind: all.byKind };
}

/** Add today's score to a history, one point per day, newest last, at most HISTORY_DAYS points. */
export function recordPoint(history = [], now, score) {
  const day = dayNumber(now);
  const out = history.filter(([d]) => d !== day && d > day - HISTORY_DAYS);
  out.push([day, score]);
  out.sort((a, b) => a[0] - b[0]);
  return out;
}

const shortDate = (day) => new Date(day * DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/**
 * How the score has changed over the last 30 days, compared with the oldest recorded point in
 * that window. `direction` is 'down', 'up', 'same' or 'new'.
 */
export function trend(history = [], current, now) {
  const today = dayNumber(now);
  const past = history.filter(([d]) => d < today && d >= today - 30);
  if (!past.length) return { direction: 'new', text: 'First score recorded today.' };
  const [fromDay, from] = past[0];
  const delta = current - from;
  const since = `since ${shortDate(fromDay)}`;
  if (delta < 0) return { direction: 'down', delta, from, fromDay, text: `Down ${-delta} ${-delta === 1 ? 'point' : 'points'} ${since} (was ${from}).` };
  if (delta > 0) return { direction: 'up', delta, from, fromDay, text: `Up ${delta} ${delta === 1 ? 'point' : 'points'} ${since} (was ${from}).` };
  return { direction: 'same', delta: 0, from, fromDay, text: `No change ${since}.` };
}

const SORTS = {
  worst: (a, b) => sortScore(a) - sortScore(b) || byName(a, b),
  name: (a, b) => byName(a, b),
  quiet: (a, b) => (b.measure?.days ?? -1) - (a.measure?.days ?? -1) || byName(a, b),
};
function sortScore(r) { return r.state === 'scored' ? r.result.score : r.state === 'error' ? -1 : 101; }
function byName(a, b) { return (a.feed.title || a.feed.url).localeCompare(b.feed.title || b.feed.url); }

export function sortRows(rows, mode = 'worst') {
  return [...rows].sort(SORTS[mode] || SORTS.worst);
}

/** "12 feeds: 9 healthy, 2 mixed, 1 poor." */
export function summaryLine(rows) {
  if (!rows.length) return 'No feeds yet.';
  const n = { healthy: 0, mixed: 0, poor: 0, other: 0 };
  for (const r of rows) n[r.state === 'scored' ? r.result.verdict : 'other']++;
  const parts = [];
  if (n.healthy) parts.push(`${n.healthy} healthy`);
  if (n.mixed) parts.push(`${n.mixed} mixed`);
  if (n.poor) parts.push(`${n.poor} poor`);
  if (n.other) parts.push(`${n.other} not scored yet`);
  return `${rows.length} ${rows.length === 1 ? 'feed' : 'feeds'}: ${parts.join(', ')}.`;
}

export const kindLabel = (k) => KIND_LABELS[k] || k;
