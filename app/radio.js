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

// ---- the player -----------------------------------------------------------------------------

export const NO_SPEECH = "This browser can't read aloud: it has no built-in speech.";
export const NO_VOICES = 'This browser has no voices for reading aloud, so nothing can be read. Adding a voice in your computer\'s speech settings may fix it.';
export const VOICE_WAIT_MS = 2000;
export const RATES = [0.75, 1, 1.25, 1.5];
const clampRate = (r) => Math.min(2, Math.max(0.5, Number(r) || 1));

/** Prefer a voice that runs on the device, in the page's language; then any on-device voice; then the default. */
export function pickVoice(voices, lang = 'en') {
  const l = String(lang || 'en').toLowerCase().split('-')[0];
  const inLang = (v) => String(v.lang || '').toLowerCase().split(/[-_]/)[0] === l;
  return voices.find((v) => v.localService && inLang(v) && v.default) || voices.find((v) => v.localService && inLang(v))
    || voices.find((v) => v.localService) || voices.find((v) => inLang(v)) || voices.find((v) => v.default) || voices[0] || null;
}

/**
 * A player around the speech API. `speech` defaults to the browser's speechSynthesis and `Utterance`
 * to SpeechSynthesisUtterance; tests pass stubs. It never throws: problems become `message`.
 * `onChange({ state, part, parts, message })` is called on every change: state is idle, playing or
 * paused; part is the script entry being read (0-based) of `parts`.
 * The state is tracked here, not trusted to the browser: some browsers ignore pause, others end the speech.
 */
export function createPlayer({
  speech = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance, lang = 'en',
  voiceWaitMs = VOICE_WAIT_MS, onChange = () => {}, setTimer = setTimeout, clearTimer = clearTimeout,
} = {}) {
  const supported = !!speech && typeof speech.speak === 'function' && typeof speech.cancel === 'function' && typeof Utterance === 'function';
  let state = 'idle';
  let rate = 1;
  let message = supported ? '' : NO_SPEECH;
  let queue = []; // [{ text, part }]
  let at = 0; // the piece being spoken
  let parts = 0;
  let run = 0; // bumped on every start and stop: callbacks from older runs are ignored
  let cutWhilePaused = false;
  let voice = null;

  /** Cancel what the browser is saying. Chrome stays paused across cancel(), so un-pause it too. */
  const silence = () => {
    try { speech.cancel(); } catch { /* nothing was speaking */ }
    try { if (speech.paused) speech.resume?.(); } catch { /* not paused */ }
  };
  const report = () => onChange({ state, part: queue[at]?.part ?? 0, parts, message });
  const set = (s, m = message) => { state = s; message = m; report(); };

  /** The voices, waiting for "voiceschanged" (up to voiceWaitMs) when the list starts empty, as it usually does. */
  function voices() {
    const now = () => { try { return speech.getVoices?.() || []; } catch { return []; } };
    const have = now();
    if (have.length || typeof speech.getVoices !== 'function') return Promise.resolve(have);
    return new Promise((done) => {
      let timer = null;
      const finish = () => {
        clearTimer(timer);
        speech.removeEventListener?.('voiceschanged', onVoices);
        done(now());
      };
      const onVoices = () => { if (now().length) finish(); };
      if (typeof speech.addEventListener === 'function') speech.addEventListener('voiceschanged', onVoices);
      else speech.onvoiceschanged = onVoices;
      timer = setTimer(finish, voiceWaitMs);
    });
  }

  function speakCurrent(mine) {
    if (mine !== run || state !== 'playing') return;
    if (at >= queue.length) { set('idle', 'Finished.'); queue = []; return; }
    let u;
    try { u = new Utterance(queue[at].text); } catch { stop(NO_SPEECH); return; }
    u.rate = rate; // a new speed applies from this piece on, never to the one already speaking
    if (voice) { u.voice = voice; u.lang = voice.lang || lang; } else u.lang = lang;
    const ended = (interrupted) => {
      if (mine !== run) return; // stopped or replaced: never chain from an old run
      if (state === 'paused') {
        // the browser ended the speech instead of pausing it: keep the place, say so, and read this piece again on resume
        cutWhilePaused = true;
        set('paused', 'Paused. The browser stopped the speech when it paused, so Resume starts this part again.');
        return;
      }
      if (interrupted) { stop('The browser stopped reading part-way. Press Listen to start again.'); return; }
      at++;
      speakCurrent(mine);
    };
    u.onend = () => ended(false);
    u.onerror = () => ended(true);
    try { speech.speak(u); } catch { stop('The browser refused to read aloud. Press Listen to try again.'); return; }
    report();
  }

  /** Read a script (an array of strings). Cancels whatever was speaking first. Resolves when it has started (or failed). */
  async function play(script) {
    if (!supported) { message = NO_SPEECH; report(); return { ok: false, message }; }
    const mine = ++run;
    silence();
    queue = (script || []).flatMap((text, part) => pieces(text).map((t) => ({ text: t, part })));
    parts = (script || []).length;
    at = 0;
    cutWhilePaused = false;
    if (!queue.length) { set('idle', 'Nothing to read aloud.'); return { ok: false, message }; }
    set('playing', 'Getting a voice ready…');
    const list = voice ? [voice] : await voices();
    if (mine !== run) return { ok: false, message: 'Stopped.' };
    if (!list.length) { queue = []; set('idle', NO_VOICES); return { ok: false, message }; }
    voice = voice || pickVoice(list, lang);
    message = '';
    speakCurrent(mine);
    return { ok: state !== 'idle' || message === 'Finished.', message };
  }

  function pause() {
    if (state !== 'playing') return;
    set('paused', 'Paused.');
    try { speech.pause?.(); } catch { /* the state above is what counts */ }
  }

  function resume() {
    if (state !== 'paused') return;
    set('playing', '');
    if (cutWhilePaused) { cutWhilePaused = false; silence(); speakCurrent(run); return; }
    try { speech.resume?.(); } catch { /* keep the state; the next piece starts fresh */ }
    report();
  }

  /** Stop everything, including pieces still waiting their turn. */
  function stop(why = 'Stopped.') {
    run++;
    queue = [];
    at = 0;
    cutWhilePaused = false;
    if (supported) silence();
    set('idle', supported ? why : NO_SPEECH);
  }

  return {
    supported, play, pause, resume, stop,
    setRate(r) { rate = clampRate(r); return rate; },
    get rate() { return rate; },
    get state() { return state; },
    get message() { return message; },
  };
}
