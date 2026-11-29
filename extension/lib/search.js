// Full-text search over saved articles. Pure functions, no DOM, so it runs in the service worker,
// the reader and Node tests. Matching ignores case, accents and curly-vs-straight quotes, and works
// on whatever is saved in IndexedDB, so it needs no network.
import { decodeEntities } from './xml.js';

export const SEARCH_VERSION = 2;

const PUNCT = { '\u2018': "'", '\u2019': "'", '\u201a': "'", '\u02bc': "'", '\u201c': '"', '\u201d': '"', '\u201e': '"', '\u2013': '-', '\u2014': '-', '\u00a0': ' ' };

/** Fold one character to its searchable form: lower case, no accents, plain quotes. May be '' (a lone accent). */
function foldChar(c) {
  if (PUNCT[c]) return PUNCT[c];
  return c.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

const ASCII = /^[\x00-\x7f]*$/;

/** Fold a whole string. Plain ASCII (most text) takes a fast path with the same result. */
export function fold(s) {
  const str = String(s || '');
  if (ASCII.test(str)) return str.toLowerCase();
  let out = '';
  for (const c of str) out += foldChar(c);
  return out;
}

/** Fold, keeping a map from each folded character back to its index in the original string. */
function foldWithMap(text) {
  if (ASCII.test(text)) return { folded: text.toLowerCase(), map: null }; // same length: positions match
  let folded = '';
  const map = [];
  let i = 0;
  for (const c of text) {
    const f = foldChar(c);
    for (let k = 0; k < f.length; k++) map.push(i);
    folded += f;
    i += c.length;
  }
  map.push(i);
  return { folded, map };
}

// Named HTML entities that feed HTML commonly uses (the XML decoder only knows the five XML ones).
const HTML_ENTITIES = {
  rsquo: '\u2019', lsquo: '\u2018', rdquo: '\u201d', ldquo: '\u201c', sbquo: '\u201a', bdquo: '\u201e',
  mdash: '\u2014', ndash: '\u2013', hellip: '\u2026', middot: '\u00b7', bull: '\u2022', laquo: '\u00ab', raquo: '\u00bb',
  copy: '\u00a9', reg: '\u00ae', trade: '\u2122', euro: '\u20ac', pound: '\u00a3', yen: '\u00a5', cent: '\u00a2',
  deg: '\u00b0', times: '\u00d7', divide: '\u00f7', frac12: '\u00bd', shy: '',
  eacute: '\u00e9', egrave: '\u00e8', aacute: '\u00e1', agrave: '\u00e0', iacute: '\u00ed', oacute: '\u00f3', uacute: '\u00fa',
  auml: '\u00e4', ouml: '\u00f6', uuml: '\u00fc', szlig: '\u00df', ntilde: '\u00f1', ccedil: '\u00e7',
};

/** Readable text from article HTML: no tags, no scripts or styles, entities decoded, spaces tidied. */
export function plainText(html) {
  const s = String(html || '')
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(br|p|div|li|h[1-6]|tr|blockquote)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, '');
  const named = s.replace(/&([a-z][a-z0-9]*);/gi, (m, n) => (Object.hasOwn(HTML_ENTITIES, n) ? HTML_ENTITIES[n] : m));
  return decodeEntities(named).replace(/\s+/g, ' ').trim();
}

/** The folded text that is stored with each article and searched. */
export function searchText(title, html) {
  return fold(`${title || ''} ${plainText(html)}`).replace(/\s+/g, ' ');
}

/**
 * Split a query into folded terms. Words are matched anywhere ("sync" finds "syncing").
 * "Quoted words" are matched as one phrase. Every term must match (AND).
 */
export function queryTerms(query) {
  const terms = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m;
  const q = String(query || '').replace(/[\u201c\u201d]/g, '"');
  while ((m = re.exec(q))) {
    const t = fold(m[1] !== undefined ? m[1] : m[2]).replace(/\s+/g, ' ').trim();
    if (t && !terms.includes(t)) terms.push(t);
  }
  return terms;
}

export function matchesAll(folded, terms) {
  return terms.every((t) => folded.includes(t));
}

/** Where the terms occur in the original text, as merged [start, end) ranges. */
export function findRanges(text, terms) {
  const s = String(text || '');
  if (!s || !terms.length) return [];
  const { folded, map } = foldWithMap(s);
  const raw = [];
  for (const t of terms) {
    for (let from = 0; ; ) {
      const at = folded.indexOf(t, from);
      if (at < 0) break;
      raw.push(map ? [map[at], map[at + t.length]] : [at, at + t.length]);
      from = at + Math.max(1, t.length);
    }
  }
  raw.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged = [];
  for (const r of raw) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  return merged;
}

/** Split text into plain and matching pieces. Joining every piece's text gives back the original. */
export function segments(text, terms) {
  const s = String(text || '');
  const out = [];
  let at = 0;
  for (const [a, b] of findRanges(s, terms)) {
    if (a > at) out.push({ text: s.slice(at, a), hit: false });
    out.push({ text: s.slice(a, b), hit: true });
    at = b;
  }
  if (at < s.length) out.push({ text: s.slice(at), hit: false });
  return out;
}

/** A short piece of the article around its first match, cut at word edges, with … where text was left out. */
export function snippet(text, terms, radius = 90) {
  const s = String(text || '');
  if (!s) return '';
  const first = findRanges(s, terms)[0];
  if (!first) return s.length > radius * 2 ? s.slice(0, s.lastIndexOf(' ', radius * 2) > 0 ? s.lastIndexOf(' ', radius * 2) : radius * 2) + '…' : s;
  let start = Math.max(0, first[0] - radius);
  let end = Math.min(s.length, first[1] + radius);
  if (start > 0) { const sp = s.indexOf(' ', start); if (sp > -1 && sp < first[0]) start = sp + 1; }
  if (end < s.length) { const sp = s.lastIndexOf(' ', end); if (sp > first[1]) end = sp; }
  return (start > 0 ? '…' : '') + s.slice(start, end) + (end < s.length ? '…' : '');
}
