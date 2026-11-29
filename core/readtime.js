// Estimated reading time, from the text the reader shows.
// About 230 words a minute for languages written with spaces between words. Chinese and Japanese
// aren't, so their characters are counted separately, at about 500 a minute.

export const WORDS_PER_MINUTE = 230;
export const CJK_CHARS_PER_MINUTE = 500;

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const WORD = /[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}'’.-]*[\p{L}\p{N}])?/gu;

/** { words, cjk } in a piece of plain text. */
export function countText(text) {
  const s = String(text || '');
  const cjk = (s.match(CJK) || []).length;
  const words = (s.replace(CJK, ' ').match(WORD) || []).length;
  return { words, cjk };
}

/** Whole minutes, at least 1 when there is any text; 0 when there is none. */
export function readingMinutes(text) {
  const { words, cjk } = countText(text);
  if (!words && !cjk) return 0;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE + cjk / CJK_CHARS_PER_MINUTE));
}

/** "4 min read", or '' when there's nothing to read. */
export const readingLabel = (minutes) => (minutes > 0 ? `${minutes} min read` : '');
