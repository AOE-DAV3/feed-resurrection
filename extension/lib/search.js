// Full-text search over saved articles. Pure functions, no DOM, so it runs in the service worker,
// the reader and Node tests. Matching ignores case, accents and curly-vs-straight quotes, and works
// on whatever is saved in IndexedDB, so it needs no network.
import { decodeHtml } from './html.js';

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

/** Readable text from article HTML: no tags, no scripts or styles, entities decoded, spaces tidied. */
export function plainText(html) {
  const s = String(html || '')
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(br|p|div|li|h[1-6]|tr|blockquote)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, '');
  return decodeHtml(s).replace(/\s+/g, ' ').trim();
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
