import { parseFeed } from './feed.js';

const MAX_BYTES = 8 * 1024 * 1024;

export function normaliseUrl(input) {
  let s = String(input || '').trim();
  if (!s) throw new Error('Paste a feed or site address first.');
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { throw new Error("That doesn't look like a web address."); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only http and https addresses are supported.');
  return u.href;
}

async function getText(url, timeoutMs) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    // Direct from the source: no proxy, no cookies, no referrer.
    const res = await fetch(url, {
      signal: ctl.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-cache',
      headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5' },
    });
    if (!res.ok) throw new Error(`The site answered with HTTP ${res.status}.`);
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error('That feed is larger than 8 MB.');
    return { text, url: res.url || url };
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`The site took longer than ${Math.round(timeoutMs / 1000)} seconds to answer.`);
    if (e instanceof TypeError) throw new Error("Couldn't reach that address. Check it and your connection.");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function discoverFeedLink(html, base) {
  const links = html.match(/<link\b[^>]*>/gi) || [];
  for (const tag of links) {
    if (/rel\s*=\s*["']?alternate/i.test(tag) && /type\s*=\s*["']?application\/(rss|atom)\+xml/i.test(tag)) {
      const href = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
      if (href) {
        try { return new URL(href[1] ?? href[2], base).href; } catch { /* keep looking */ }
      }
    }
  }
  return null;
}

/** Fetch and parse one feed. If given a normal web page, follows its advertised feed once. */
export async function fetchFeed(input, { timeoutMs = 5000 } = {}) {
  const url = normaliseUrl(input);
  let { text, url: finalUrl } = await getText(url, timeoutMs);
  try {
    return { feed: parseFeed(text, finalUrl), url: finalUrl };
  } catch {
    const alt = /<html|<!doctype html/i.test(text.slice(0, 2000)) ? discoverFeedLink(text, finalUrl) : null;
    if (!alt) throw new Error("That address didn't return an RSS or Atom feed.");
    ({ text, url: finalUrl } = await getText(alt, timeoutMs));
    return { feed: parseFeed(text, finalUrl), url: finalUrl };
  }
}
