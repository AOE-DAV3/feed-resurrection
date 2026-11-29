import { parseXml, child, children, textOf, innerXml } from './xml.js';

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const ZONES = {
  gmt: 0, ut: 0, utc: 0, z: 0, est: -5, edt: -4, cst: -6, cdt: -5, mst: -7, mdt: -6, pst: -8, pdt: -7,
  bst: 1, cet: 1, cest: 2, eet: 2, eest: 3, ist: 5.5, jst: 9, aest: 10, aedt: 11,
};
const MIN_PLAUSIBLE = Date.UTC(1990, 0, 1);

/**
 * Parse a feed date to epoch milliseconds, or null.
 * Handles RFC 822 (RSS) with zone names and numeric offsets, and ISO 8601 (Atom).
 * Callers must compare these numbers, never the raw strings.
 */
export function parseDate(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!s) return null;

  const r = /^(?:[A-Za-z]{3,9},?\s+)?(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s-]+(\d{2,4})(?:\s+|T)(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(?:([A-Za-z]{1,5})|([+-]\d{2}:?\d{2}))?/.exec(s);
  if (r) {
    const mon = MONTHS[r[2].slice(0, 3).toLowerCase()];
    if (mon !== undefined) {
      let year = parseInt(r[3], 10);
      if (r[3].length <= 2) year += year < 50 ? 2000 : 1900;
      let offsetMin = 0;
      if (r[8]) {
        const sign = r[8][0] === '-' ? -1 : 1;
        const digits = r[8].slice(1).replace(':', '');
        offsetMin = sign * (parseInt(digits.slice(0, 2), 10) * 60 + parseInt(digits.slice(2), 10));
      } else if (r[7] && ZONES[r[7].toLowerCase()] !== undefined) {
        offsetMin = ZONES[r[7].toLowerCase()] * 60;
      }
      const t = Date.UTC(year, mon, +r[1], +r[4], +r[5], r[6] ? +r[6] : 0) - offsetMin * 60000;
      return Number.isNaN(t) || t < MIN_PLAUSIBLE ? null : t;
    }
  }

  if (/^\d+$/.test(s)) return null;
  // ISO 8601 and anything else the engine understands. A date with no zone is read as UTC.
  const iso = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s) ? s.replace(' ', 'T') + 'Z' : s;
  const t = Date.parse(iso);
  return Number.isNaN(t) || t < MIN_PLAUSIBLE ? null : t;
}

function resolve(url, base) {
  if (!url) return '';
  try { return new URL(url, base || undefined).href; } catch { return url; }
}

function firstText(node, ...names) {
  for (const n of names) {
    const c = child(node, n);
    if (c && textOf(c)) return textOf(c);
  }
  return '';
}

function atomLink(node, base) {
  const links = children(node, 'link');
  const alt = links.find((l) => !l.attrs.rel || l.attrs.rel === 'alternate') || links[0];
  return alt ? resolve(alt.attrs.href, base) : '';
}

function atomText(node) {
  if (!node) return '';
  if ((node.attrs.type || '').toLowerCase() === 'xhtml') return innerXml(node).trim();
  return textOf(node);
}

function enclosureOf(node, isAtom, base) {
  if (isAtom) {
    const l = children(node, 'link').find((x) => x.attrs.rel === 'enclosure');
    return l ? { url: resolve(l.attrs.href, base), type: l.attrs.type || '' } : null;
  }
  const e = child(node, 'enclosure');
  if (e && e.attrs.url) return { url: resolve(e.attrs.url, base), type: e.attrs.type || '' };
  const mc = child(node, 'media:content');
  if (mc && mc.attrs.url) return { url: resolve(mc.attrs.url, base), type: mc.attrs.type || '' };
  return null;
}

/** Parse RSS 2.0, RSS 1.0 (RDF) or Atom text into a plain object. Throws if it is not a feed. */
export function parseFeed(text, baseUrl = '') {
  const doc = parseXml(text);
  const rss = child(doc, 'rss');
  const atom = child(doc, 'feed');
  const rdf = child(doc, 'rdf:rdf');
  let format, channel, itemNodes;

  if (rss) {
    format = 'rss';
    channel = child(rss, 'channel');
    if (!channel) throw new Error('Not a feed: RSS without a channel');
    itemNodes = children(channel, 'item');
  } else if (atom) {
    format = 'atom';
    channel = atom;
    itemNodes = children(atom, 'entry');
  } else if (rdf) {
    format = 'rdf';
    channel = child(rdf, 'channel') || rdf;
    itemNodes = children(rdf, 'item');
  } else {
    throw new Error('Not a feed: no RSS, Atom or RDF root found');
  }

  const isAtom = format === 'atom';
  const feedLink = isAtom ? atomLink(channel, baseUrl) : resolve(firstText(channel, 'link'), baseUrl);

  const items = itemNodes.map((n) => {
    const title = isAtom ? atomText(child(n, 'title')) : firstText(n, 'title');
    const link = isAtom ? atomLink(n, baseUrl) : resolve(firstText(n, 'link') || textOf(child(n, 'guid')), baseUrl);
    const dateRaw = firstText(n, 'pubdate', 'dc:date', 'published', 'updated', 'date', 'a10:updated');
    const date = parseDate(dateRaw);
    const contentNode = child(n, 'content:encoded', 'content');
    const summaryNode = child(n, 'description', 'summary', 'media:description');
    const content = isAtom ? atomText(contentNode) : textOf(contentNode);
    const summary = isAtom ? atomText(summaryNode) : textOf(summaryNode);
    const authorNode = child(n, 'author', 'dc:creator');
    const author = authorNode ? textOf(child(authorNode, 'name')) || textOf(authorNode) : '';
    const guid = textOf(child(n, 'guid', 'id'));
    return {
      id: guid || link || `${title}|${dateRaw}`,
      title: title || '(untitled)',
      link,
      date,
      dateRaw,
      html: content || summary,
      summary,
      author,
      enclosure: enclosureOf(n, isAtom, baseUrl),
    };
  });

  return {
    format,
    title: isAtom ? atomText(child(channel, 'title')) : firstText(channel, 'title'),
    link: feedLink,
    description: firstText(channel, 'description', 'subtitle'),
    isPodcast: itemNodes.some((n) => child(n, 'itunes:duration', 'itunes:episode')) || !!child(channel, 'itunes:category', 'itunes:author'),
    items,
  };
}
