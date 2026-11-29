import { parseFeed } from './feed.js';

const MAX_BYTES = 8 * 1024 * 1024;

export function normaliseUrl(input) {
  let s = String(input || '').trim();
  if (!s) throw new Error('Paste a feed or site address first.');
  if (/\s/.test(s)) throw new Error("That doesn't look like a web address. It has spaces in it.");
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { throw new Error("That doesn't look like a web address."); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only web addresses (starting with http or https) can be followed.');
  if (!u.hostname.includes('.') && u.hostname !== 'localhost') throw new Error("That doesn't look like a web address. It needs a full site name, like example.com.");
  return u.href;
}

/** What an HTTP status means, in words a reader can act on. */
export function explainStatus(status) {
  if (status === 404 || status === 410) return `Nothing was found at that address (the site said ${status}). Check it, or paste the site's home page and the feed will be looked for there.`;
  if (status === 401 || status === 403) return `The site refused to share this feed (it said ${status}). It may need a login, which Feed Resurrection doesn't use.`;
  if (status === 429) return 'The site says it has had too many requests. Try again in a few minutes.';
  if (status >= 500) return `The site is having problems right now (it said ${status}). Try again later.`;
  return `The site didn't send the feed (it said ${status}).`;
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
    if (!res.ok) throw new Error(explainStatus(res.status));
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error('That feed is larger than 8 MB, too big to read.');
    return { text, url: res.url || url };
  } catch (e) {
    if (e.name === 'AbortError') {
      const secs = Math.max(1, Math.round(timeoutMs / 1000));
      throw new Error(`The site took longer than ${secs} ${secs === 1 ? 'second' : 'seconds'} to answer. It may be slow or down. Try again later.`);
    }
    if (e instanceof TypeError) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error("You're offline. Connect to the internet to add or refresh feeds. Saved articles still work.");
      throw new Error("Couldn't reach that site. Check the address and your connection.");
    }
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
    if (!alt) throw new Error("That address is a web page, not a feed, and the page doesn't point to one. Look on the site for a link marked RSS or Feed, and paste that.");
    ({ text, url: finalUrl } = await getText(alt, timeoutMs));
    return { feed: parseFeed(text, finalUrl), url: finalUrl };
  }
}
