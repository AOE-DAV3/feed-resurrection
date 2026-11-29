// Ghost Radio: the web app reads the news aloud with the browser's own built-in speech
// (speechSynthesis). No server, no key: no text leaves the device and nothing is fetched for speech.
// Two parts: a pure builder (plain text in, strings out) and a small player around the speech API.
import { plainText } from '../core/search.js';

// ---- the spoken-text builder ------------------------------------------------------------------

const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// A sentence ends at . ! ? or … (and any closing quote or bracket), followed by a space and a capital,
// a digit or an opening quote. Common abbreviations ("Mr.", "U.S.") don't end one.
const BOUNDARY = /(?<!\b(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|Gen|Gov|Sen|Rep|Lt|Col|Capt|Inc|Ltd|Co|Corp|vs|No|U\.S|U\.K|e\.g|i\.e|a\.m|p\.m)\.)(?<=[.!?…]["'”’»)\]]*)\s+(?=["'“‘«(\[]?[A-Z0-9À-ÖØ-Þ])/u;

/** Plain text -> its sentences, in order. */
export function sentences(text) {
  const t = squash(text);
  return t ? t.split(BOUNDARY).map(squash).filter(Boolean) : [];
}

/** Cut text to at most `max` characters, at a word boundary, ending with "…". */
export function cap(text, max) {
  const t = squash(text);
  if (t.length <= max) return t;
  let cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  if (space > max * 0.6) cut = cut.slice(0, space);
  return `${cut.replace(/[\s,;:.!?…—–-]+$/, '')}…`;
}

export const FIRST_SENTENCES = 2;
export const FIRST_LINES_MAX = 400;

/** An article's first lines: its first two sentences, capped at about 400 characters. */
export function firstLines(text, { count = FIRST_SENTENCES, max = FIRST_LINES_MAX } = {}) {
  return cap(sentences(text).slice(0, count).join(' '), max);
}

/** An article's feed text as plain text (`text` if the caller already has it). */
const textOf = (a) => squash(a.text ?? plainText(a.html || ''));

/** Feed text often starts with the headline again: don't read it twice. */
function withoutHeadline(text, title) {
  if (!title) return text;
  if (text === title) return '';
  return text.toLowerCase().startsWith(`${title.toLowerCase()} `) ? squash(text.slice(title.length)) : text;
}

/** The edition as [headline, first lines] per article, in edition order (first lines may be absent). */
export function editionParts(items = []) {
  return (items || []).map((a) => {
    const title = squash(a.title) || 'Untitled article';
    const lines = firstLines(withoutHeadline(textOf(a), title));
    return lines ? [title, lines] : [title];
  });
}

/** The spoken script for the edition: short strings in edition order. An empty edition gives []. */
export const editionScript = (items = []) => editionParts(items).flat();

/** The spoken script for one article: the headline, then the text shown (feed text or full text). */
export function articleScript(title, text) {
  const t = squash(title);
  return [t, withoutHeadline(squash(text), t)].filter(Boolean);
}

export const PIECE_MAX = 200;

/**
 * Text -> short pieces for speaking (about 200 characters each, on sentence boundaries), because
 * long utterances stall or stop part-way in some browsers. A sentence longer than that is split at
 * a comma or dash, then between words.
 */
export function pieces(text, max = PIECE_MAX) {
  const out = [];
  let cur = '';
  const push = (s) => {
    if (cur && cur.length + 1 + s.length <= max) { cur = `${cur} ${s}`; return; }
    if (cur) out.push(cur);
    cur = s;
  };
  for (const s of sentences(text)) {
    if (s.length <= max) { push(s); continue; }
    for (const clause of s.split(/(?<=[,;:—–])\s+/)) {
      if (clause.length <= max) { push(clause); continue; }
      let words = '';
      for (const w of clause.split(' ')) {
        if (words && words.length + 1 + w.length > max) { push(words); words = ''; }
        if (w.length > max) { for (let i = 0; i < w.length; i += max) push(w.slice(i, i + max)); continue; }
        words = words ? `${words} ${w}` : w;
      }
      if (words) push(words);
    }
  }
  if (cur) out.push(cur);
  return out;
}
