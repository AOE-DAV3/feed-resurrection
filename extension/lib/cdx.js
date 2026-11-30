// Live Wayback Machine lookup, for the extension only: its host permissions let it read
// web.archive.org, which a web page can't (the archive sends no CORS headers).
// Asks the CDX index for the feed's captures, then fetches the newest one exactly as it was saved.
import { parseFeed } from './feed.js';
import { normaliseUrl } from './fetcher.js';
import { WAYBACK, archivedUrl, timestampMs } from './wayback.js';

export const NOT_FOUND = 'No archived copy was found.';
export const UNREACHABLE = 'The archive could not be reached.';

/** The CDX query for every successful (200) capture of a feed address. */
export const cdxQueryUrl = (feedUrl) =>
  `${WAYBACK}/cdx/search/cdx?url=${encodeURIComponent(feedUrl)}&output=json&fl=timestamp,original,statuscode&filter=statuscode:200&limit=-3`;

/** CDX JSON (a header row, then one row per capture, oldest first) -> captures, newest first. */
export function capturesFrom(rows) {
  if (!Array.isArray(rows)) return [];
  const head = Array.isArray(rows[0]) ? rows[0] : [];
  const ti = head.indexOf('timestamp'), oi = head.indexOf('original'), si = head.indexOf('statuscode');
  if (ti < 0 || oi < 0) return [];
  return rows.slice(1)
    .filter((r) => Array.isArray(r) && /^\d{14}$/.test(r[ti]) && typeof r[oi] === 'string' && (si < 0 || r[si] === '200'))
    .map((r) => ({ timestamp: r[ti], original: r[oi] }))
    .sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));
}

async function get(url, fetchImpl, timeoutMs) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: ctl.signal, credentials: 'omit', redirect: 'follow' });
    return { ok: res.ok, status: res.status, text: await res.text() };
  } finally {
    clearTimeout(t);
  }
}

/**
 * Find a dead feed's archived copy and rebuild it. Takes the newest capture; if that copy isn't a
 * readable feed, the next older ones are tried (up to `tries` in all).
 * Returns { ok: true, url, feed, timestamp, capturedAt, archivedFeedUrl, xml } or { ok: false, reason, message },
 * where reason is 'input', 'none' or 'unreachable'. Messages are plain words, never an error code.
 */
export async function lookupArchive(input, { fetchImpl = globalThis.fetch, timeoutMs = 20000, tries = 3 } = {}) {
  let url;
  try { url = normaliseUrl(input); } catch (e) { return { ok: false, reason: 'input', message: e.message }; }
  const none = (extra = '') => ({ ok: false, reason: 'none', message: `${NOT_FOUND}${extra}` });
  const unreachable = { ok: false, reason: 'unreachable', message: `${UNREACHABLE} Check your connection and try again later.` };

  let index;
  try { index = await get(cdxQueryUrl(url), fetchImpl, timeoutMs); } catch { return unreachable; }
  if (!index.ok) return unreachable;
  if (!index.text.trim()) return none();
  let captures;
  try { captures = capturesFrom(JSON.parse(index.text)); } catch { return unreachable; }
  if (!captures.length) return none();

  // A capture that can't be fetched or read doesn't end the lookup: the next older one is tried.
  // Only when every try failed on the network is the archive "unreachable".
  const tried = captures.slice(0, tries);
  let networkFailures = 0;
  for (const c of tried) {
    let copy;
    try { copy = await get(archivedUrl(c.timestamp, c.original, { raw: true }), fetchImpl, timeoutMs); } catch { networkFailures++; continue; }
    if (!copy.ok) continue;
    let feed;
    try { feed = parseFeed(copy.text, url); } catch { continue; }
    if (!feed.items.length) continue;
    feed.items = [...feed.items].sort((a, b) => (b.date ?? -Infinity) - (a.date ?? -Infinity));
    return { ok: true, url, feed, timestamp: c.timestamp, capturedAt: timestampMs(c.timestamp), archivedFeedUrl: archivedUrl(c.timestamp, c.original), xml: copy.text };
  }
  if (networkFailures === tried.length) return unreachable;
  return none(' The archive has copies of that address, but none of them is a feed that can be read.');
}
