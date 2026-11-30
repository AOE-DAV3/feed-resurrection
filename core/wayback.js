// Dead feeds brought back from the Wayback Machine: the bundled vault, and the plain facts about each
// feed. Shared by the web app and the extension. Nothing in this file talks to the network.
import { parseFeed } from './feed.js';
import { assessAll, DAY } from './health.js';

const long = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const month = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const toMs = (d) => (typeof d === 'number' ? d : d instanceof Date ? d.getTime() : Date.parse(d));
/** What a missing or impossible date is shown as. */
export const UNDATED = 'undated';
const isDate = (d) => d !== null && d !== undefined && d !== '' && Number.isFinite(toMs(d)) && Number.isFinite(new Date(toMs(d)).getTime());

/** "31 December 2013". Dates are shown in UTC, so a post's day is the same everywhere. */
export const longDate = (d) => (isDate(d) ? long.format(new Date(toMs(d))) : UNDATED);
/** "May 2017". */
export const monthYear = (d) => (isDate(d) ? month.format(new Date(toMs(d))) : UNDATED);

/**
 * The bundled vault (app/data/vault.json) -> { capturedAt, source, feeds }. Each feed keeps the vault's
 * fields (without the raw XML) plus `parsed`, the archived feed read by the same parser live feeds use,
 * with its items newest first. Throws if the vault isn't usable, so a broken file is never shown as empty.
 */
export function loadVault(vault) {
  if (!vault || !Array.isArray(vault.feeds) || !vault.feeds.length) throw new Error('The vault has no feeds in it.');
  const feeds = vault.feeds.map((f) => {
    if (!f || typeof f.xml !== 'string' || !f.id || !f.url) throw new Error('A feed in the vault is missing its archived copy.');
    const parsed = parseFeed(f.xml, f.url);
    if (!parsed.items.length) throw new Error(`The archived copy of ${f.name || f.url} has no posts in it.`);
    parsed.items = [...parsed.items].sort((a, b) => (b.date ?? -Infinity) - (a.date ?? -Infinity));
    const meta = { ...f };
    delete meta.xml;
    return { ...meta, postCount: parsed.items.length, parsed }; // what was really parsed, not what the file declares
  });
  return { capturedAt: vault.capturedAt, source: vault.source, feeds };
}

/** One line for a list of dead feeds: when it died and its last post. */
export function deathLine(f) {
  const post = `"${f.lastPostTitle}", ${longDate(f.lastPostDate)}`;
  if (!f.deathYear) return `Last post in the archive copy: ${post}.`;
  if (new Date(toMs(f.lastPostDate)).getUTCFullYear() !== f.deathYear) return `Died ${f.deathYear}. Newest post in the archived feed: ${post}.`;
  return `Died ${f.deathYear}. Last post: ${post}.`;
}

const WHAT = { news: 'a news feed', blog: 'a blog', podcast: 'a podcast', newsletter: 'a newsletter' };
/** The at-capture verdict is labelled as the then-score ("Healthy then"), so it isn't taken for today's. */
const THEN = { healthy: 'Healthy', mixed: 'Mixed', poor: 'Poor' };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function newestThen(days) {
  if (!Number.isFinite(days)) return 'Its newest post has no date.';
  if (days < 1) return 'Its newest post was from that same day.';
  if (days < 365) return `Its newest post was ${plural(days, 'day')} old then.`;
  return `Its newest post was about ${plural(Math.floor(days / 365.25), 'year')} old then.`;
}

/**
 * The autopsy of a dead feed, as plain sentences built only from the vault's facts and the health
 * scorer. It never gives a reason for the death: the vault doesn't record one. `now` is today.
 * Returns { lines: [{ key, text }] } so each fact can be shown, and checked, on its own.
 */
export function autopsy(f, { now = Date.now() } = {}) {
  const kind = WHAT[f.kind] ? f.kind : 'blog';
  const last = toMs(f.lastPostDate);
  const lastYear = new Date(last).getUTCFullYear();
  const lines = [{ key: 'what', text: `${f.name} was ${WHAT[kind]}.` }];
  if (f.deathYear) {
    lines.push({ key: 'died', text: `It died in ${f.deathYear}.` });
    const years = new Date(now).getUTCFullYear() - f.deathYear;
    lines.push({ key: 'dead-for', text: years > 0 ? `It has been dead for ${plural(years, 'year')}.` : 'It died this year.' });
  }
  if (!f.deathYear) {
    // rebuilt by the extension, not from the vault: its copy shows when it last posted, not whether the site is gone
    lines.push({ key: 'last-post', text: `The archive copy was captured on ${longDate(f.fetchedAt)}. Its newest post is "${f.lastPostTitle}", from ${longDate(last)}.` });
  } else if (lastYear !== f.deathYear) {
    // the archive's last copy of the feed is older than the site's end (The Hairpin): say both, plainly
    lines.push({ key: 'last-post', text: `The feed was last captured in ${monthYear(f.fetchedAt)}. The newest post in that copy is "${f.lastPostTitle}", from ${longDate(last)}.` });
  } else {
    lines.push({ key: 'last-post', text: `Its last post was "${f.lastPostTitle}", on ${longDate(last)}. It stopped posting after that.` });
  }
  if (f.farewellPost) lines.push({ key: 'farewell', text: `It said goodbye on ${longDate(f.farewellPost.date)} with a post called "${f.farewellPost.title}".` });

  // Health, judged as of the day the archive copy was made, like the bundled snapshots are.
  const atCapture = assessAll(f.parsed, f.fetchedAt).byKind[kind];
  const today = assessAll(f.parsed, now).byKind[kind];
  const old = Math.floor((f.fetchedAt - last) / DAY);
  lines.push({ key: 'health', text: `Health score on the day the archive copy was made (${longDate(f.fetchedAt)}): ${atCapture.score}/100, ${THEN[atCapture.verdict]} then. ${newestThen(old)}` });
  lines.push({ key: 'health-today', text: `The same copy judged today: ${today.score}/100, ${today.verdict}.` });
  return { lines, atCapture, today };
}

/** The resurrection certificate: the feed's name, then [label, value] rows, then one plain line. */
export function certificate(f) {
  const last = toMs(f.lastPostDate);
  const early = f.deathYear && new Date(last).getUTCFullYear() !== f.deathYear;
  const rows = [];
  if (f.deathYear) rows.push(['Died', String(f.deathYear)]);
  rows.push([early || !f.deathYear ? 'Newest post in the archive copy' : 'Last post', longDate(last)]);
  if (f.farewellPost) rows.push(['Said goodbye', longDate(f.farewellPost.date)]);
  rows.push(['Archive copy captured', longDate(f.fetchedAt)]);
  rows.push(['Posts brought back', String(f.postCount)]);
  return { name: f.name, rows, line: 'Brought back from the Wayback Machine.' };
}

// ---- Wayback Machine links ---------------------------------------------------------------------

export const WAYBACK = 'https://web.archive.org';
export const ARCHIVE_NOTE = 'Opens the archived copy on web.archive.org, in a new tab.';
const pad = (n) => String(n).padStart(2, '0');

/** A capture time in milliseconds -> the archive's 14-digit timestamp, in UTC: 1621157654000 -> "20210516093414". */
export function waybackTimestamp(ms) {
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) throw new Error('That capture time is not a date.');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}

/** The archive's timestamp -> milliseconds (UTC). Shorter timestamps mean the start of that period. */
export function timestampMs(ts) {
  const m = /^(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?$/.exec(String(ts));
  if (!m) return NaN;
  const [y, mo = 1, d = 1, h = 0, mi = 0, s = 0] = m.slice(1).map((x) => (x === undefined ? undefined : Number(x)));
  return Date.UTC(y, mo - 1, d, h, mi, s);
}

const webUrl = (u) => { try { const x = new URL(u); return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : null; } catch { return null; } };

/**
 * The archived copy of `url` at a capture: `when` is milliseconds or a 14-digit timestamp. With
 * { raw: true } the archive sends the file exactly as it was captured (the "id_" form), not its viewer.
 * Returns null for anything that isn't a web address.
 */
export function archivedUrl(when, url, { raw = false } = {}) {
  const target = webUrl(url);
  if (!target) return null;
  const ts = typeof when === 'number' ? waybackTimestamp(when) : String(when);
  if (!/^\d{4,14}$/.test(ts)) return null;
  return `${WAYBACK}/web/${ts}${raw ? 'id_' : ''}/${target}`;
}

/** A resurrected post's archived copy: the feed's capture time and the post's own link. */
export const articleArchiveUrl = (f, link) => archivedUrl(f.fetchedAt, link);

/** A dead feed's archived copy: the vault's own link, if it really points at the archive. */
export const feedArchiveUrl = (f) => (typeof f.archivedFeedUrl === 'string' && f.archivedFeedUrl.startsWith(`${WAYBACK}/web/`) && webUrl(f.archivedFeedUrl)) || archivedUrl(f.fetchedAt, f.url);
