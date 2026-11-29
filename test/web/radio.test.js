import test from 'node:test';
import assert from 'node:assert/strict';
import { bootApp } from './dom-stub.js';
import { selectEdition } from '../../app/broadsheet.js';
import { plainText } from '../../core/search.js';
import { sentences, cap, firstLines, editionParts, editionScript, articleScript, pieces, FIRST_LINES_MAX, PIECE_MAX, createPlayer, pickVoice, NO_SPEECH, NO_VOICES } from '../../app/radio.js';

// ---- feature 1: the spoken-text builder ---------------------------------------------------------

test('radio builder: sentences, first lines and caps, in plain text', () => {
  assert.deepEqual(sentences('Mr. Smith went to Washington. He met the U.S. president on 3.5 acres! Then? "He left." 2026 was fine.'),
    ['Mr. Smith went to Washington.', 'He met the U.S. president on 3.5 acres!', 'Then?', '"He left."', '2026 was fine.']);
  assert.deepEqual(sentences(''), []);
  assert.deepEqual(sentences('  no full stop at all  '), ['no full stop at all']);
  assert.equal(firstLines('One. Two. Three. Four.'), 'One. Two.');
  const long = `${'word '.repeat(150)}end. Second sentence.`;
  const f = firstLines(long);
  assert.ok(f.length <= FIRST_LINES_MAX, `${f.length} characters`);
  assert.ok(f.endsWith('…') && !f.includes('Second'));
  assert.equal(cap('short', 400), 'short');
  assert.equal(cap('alpha beta gamma delta', 12), 'alpha beta…');
});

test('radio builder: the edition script is the real headlines and first lines, in edition order, never a podcast', async () => {
  const { app } = await bootApp();
  const { state } = app;
  const articles = app.entries.flatMap((e) => e.articles).sort((a, b) => b.date - a.date);
  const ed = selectEdition(articles, { isRead: state.isRead });
  assert.ok(ed.items.length >= 2, 'the BBC sample gives an edition');
  const parts = editionParts(ed.items);
  assert.equal(parts.length, ed.items.length);
  parts.forEach(([title, lines], i) => {
    assert.equal(title, ed.items[i].title, 'real headline, in edition order');
    const text = plainText(ed.items[i].html);
    if (lines) {
      assert.ok(lines.length <= FIRST_LINES_MAX);
      assert.equal(lines, firstLines(text.startsWith(title) ? text.slice(title.length) : text), 'only the first lines');
      assert.ok(sentences(lines.replace(/…$/, '')).length <= 2);
    }
  });
  assert.deepEqual(editionScript(ed.items), parts.flat());
  // podcasts never reach the briefing: the edition leaves them out, and so the script does
  const pod = { id: 'p', title: 'A podcast episode', date: Date.now(), minutes: 1, podcast: true, html: '<p>Show notes.</p>' };
  const withPod = selectEdition([pod, ...articles], { isRead: () => false });
  assert.ok(!editionScript(withPod.items).includes('A podcast episode'));
});

test('radio builder: an empty edition builds to an empty script; long and odd articles are handled', () => {
  assert.deepEqual(editionScript([]), []);
  assert.deepEqual(editionScript(), []);
  assert.deepEqual(editionParts([{ title: 'Only a headline', html: '' }]), [['Only a headline']]);
  assert.deepEqual(editionParts([{ title: 'Same', html: '<p>Same</p>' }]), [['Same']], 'text that is only the headline is not read twice');
  assert.deepEqual(editionParts([{ title: '', html: '<p>Body here.</p>' }]), [['Untitled article', 'Body here.']]);
  const huge = { title: 'Long read', html: `<p>${'A very long first sentence that keeps going and going '.repeat(40)}.</p><p>Second.</p>` };
  const [[, lines]] = editionParts([huge]);
  assert.ok(lines.length <= FIRST_LINES_MAX && lines.endsWith('…'), `capped at ${lines.length}`);
  assert.deepEqual(articleScript(' Headline ', 'Headline The story. More story.'), ['Headline', 'The story. More story.']);
  assert.deepEqual(articleScript('Headline', ''), ['Headline']);
});

test('radio builder: speech pieces are short, on sentence boundaries, and lose no words', () => {
  const text = `${'This is a sentence of moderate length for testing. '.repeat(12)}${'and, then, a clause, '.repeat(20)}${'x'.repeat(450)}`;
  const p = pieces(text);
  assert.ok(p.length > 3);
  assert.ok(p.every((s) => s.length <= PIECE_MAX), Math.max(...p.map((s) => s.length)));
  assert.ok(p[0].endsWith('.'), 'pieces end on a sentence boundary where they can');
  assert.equal(p.join(' ').replace(/\s+/g, ''), text.replace(/\s+/g, ''), 'no words or letters lost');
  assert.deepEqual(pieces(''), []);
  assert.deepEqual(pieces('Short.'), ['Short.']);
});

// ---- feature 2: the player, with a stubbed speech engine ---------------------------------------

class FakeUtterance { constructor(text) { this.text = text; } }

/**
 * A stand-in for speechSynthesis. It speaks one utterance at a time from its own queue; the test ends
 * the current one with done(). cancel() fires 'interrupted' like Chrome. pauseMode: 'works' (pauses),
 * 'ignored' (keeps talking), 'ends' (ends the utterance, as some mobile browsers do).
 */
function fakeSpeech({ voices = [{ name: 'Cloud', lang: 'en-US', localService: false, default: true }, { name: 'Local', lang: 'en-GB', localService: true }], pauseMode = 'works' } = {}) {
  const s = {
    spoken: [], queue: [], current: null, paused: false, cancels: 0, listeners: {}, voiceList: voices,
    getVoices: () => s.voiceList,
    addEventListener: (t, fn) => { (s.listeners[t] ||= []).push(fn); },
    removeEventListener: (t, fn) => { s.listeners[t] = (s.listeners[t] || []).filter((f) => f !== fn); },
    fireVoices(list) { s.voiceList = list; for (const fn of s.listeners.voiceschanged || []) fn(); },
    speak(u) { s.queue.push(u); if (!s.current && !s.paused) s.next(); },
    next() { s.current = s.queue.shift() || null; if (s.current) s.spoken.push({ text: s.current.text, rate: s.current.rate, voice: s.current.voice?.name }); },
    done() { const u = s.current; s.current = null; u?.onend?.({}); if (!s.current && !s.paused) s.next(); },
    cancel() { s.cancels++; const u = s.current; s.queue = []; s.current = null; u?.onerror?.({ error: 'interrupted' }); },
    pause() {
      if (pauseMode === 'works') s.paused = true;
      if (pauseMode === 'ends') { const u = s.current; s.current = null; u?.onend?.({}); }
    },
    resume() { s.paused = false; if (!s.current) s.next(); },
  };
  return s;
}
const make = (speech, extra = {}) => {
  const changes = [];
  const p = createPlayer({ speech, Utterance: FakeUtterance, voiceWaitMs: 20, onChange: (c) => changes.push(c), ...extra });
  return { p, changes };
};
const LONG = Array.from({ length: 8 }, (_, i) => `Sentence number ${i + 1} of the story, which runs on for a while to fill the line.`).join(' ');

test('radio player: plays the script one short piece at a time, in order, on an on-device voice, then says Finished', async () => {
  const s = fakeSpeech();
  const { p, changes } = make(s);
  const script = ['First headline', LONG, 'Second headline'];
  const r = await p.play(script);
  assert.equal(r.ok, true);
  assert.equal(p.state, 'playing');
  while (s.current) s.done();
  const want = [script[0], ...pieces(LONG), script[2]];
  assert.deepEqual(s.spoken.map((x) => x.text), want, 'every piece, in order');
  assert.ok(want.length >= 4 && s.spoken.every((x) => x.text.length <= PIECE_MAX), 'no long utterance');
  assert.ok(s.spoken.every((x) => x.voice === 'Local'), 'the on-device voice is preferred over the default cloud one');
  assert.equal(p.state, 'idle');
  assert.equal(p.message, 'Finished.');
  const playingParts = changes.filter((c) => c.state === 'playing' && !c.message).map((c) => c.part);
  assert.deepEqual([...new Set(playingParts)], [0, 1, 2], 'progress reports which script entry is being read');
  assert.ok(changes.every((c) => c.parts === 3));
});

test('radio player: pause and resume work across the chain, and a browser that ends speech on pause is said so', async () => {
  const s = fakeSpeech();
  const { p } = make(s);
  await p.play(['One', LONG]);
  s.done(); // "One" finished; now on the long text
  p.pause();
  assert.equal(p.state, 'paused');
  assert.equal(p.message, 'Paused.');
  assert.equal(s.paused, true);
  const before = s.spoken.length;
  p.resume();
  assert.equal(p.state, 'playing');
  while (s.current) s.done();
  assert.equal(p.message, 'Finished.');
  assert.deepEqual(s.spoken.map((x) => x.text), ['One', ...pieces(LONG)]);
  assert.ok(s.spoken.length > before, 'the chain carried on after resume');

  for (const mode of ['ends', 'ignored']) {
    const e = fakeSpeech({ pauseMode: mode });
    const { p: q } = make(e);
    await q.play([LONG]);
    const third = (e.done(), e.done(), e.spoken.length - 1);
    q.pause();
    if (mode === 'ignored') e.done(); // the browser kept talking and finished the piece while "paused"
    assert.equal(q.state, 'paused', mode);
    assert.match(q.message, /The browser stopped the speech when it paused, so Resume starts this part again\./, mode);
    assert.equal(e.current, null, `${mode}: nothing new starts while paused`);
    const n = e.spoken.length;
    q.resume();
    assert.equal(e.spoken[n].text, e.spoken[third].text, `${mode}: resume reads that piece again, so nothing is skipped`);
    while (e.current) e.done();
    assert.equal(q.message, 'Finished.', mode);
  }
});

test('radio player: stop cancels the queued pieces too; starting new speech cancels the old', async () => {
  const s = fakeSpeech();
  const { p } = make(s);
  await p.play([LONG, 'Never read']);
  s.done();
  const n = s.spoken.length;
  const cancels = s.cancels;
  p.stop();
  assert.equal(p.state, 'idle');
  assert.equal(p.message, 'Stopped.');
  assert.ok(s.cancels > cancels, 'the browser was told to cancel');
  s.done();
  s.speak(new FakeUtterance('someone else')); // a stray end event must not restart the chain
  s.done();
  assert.equal(s.spoken.length, n + 1);
  assert.ok(!s.spoken.some((x) => x.text === 'Never read'), 'queued pieces were dropped');

  const t = fakeSpeech();
  const { p: q } = make(t);
  await q.play(['Old one', 'Old two']);
  const stale = t.current;
  await q.play(['New one', 'New two']);
  stale.onend?.({}); // a late end from the old reading
  while (t.current) t.done();
  assert.deepEqual(t.spoken.map((x) => x.text), ['Old one', 'New one', 'New two'], 'the old reading never resumed and nothing piled up');
  assert.equal(q.message, 'Finished.');
});

test('radio player: a new speed applies to the next piece, never the one speaking; 0.5 to 2 only', async () => {
  const s = fakeSpeech();
  const { p } = make(s);
  await p.play(['One', 'Two', 'Three']);
  assert.equal(s.spoken[0].rate, 1);
  p.setRate(1.5);
  assert.equal(s.current.rate, 1, 'the piece already speaking keeps its speed');
  s.done();
  assert.equal(s.spoken[1].rate, 1.5);
  p.setRate(0.75);
  s.done();
  assert.equal(s.spoken[2].rate, 0.75);
  assert.equal(p.setRate(5), 2);
  assert.equal(p.setRate(0.1), 0.5);
  assert.equal(p.setRate('nonsense'), 1);
});

test('radio player: waits for voices that arrive late, and says so plainly when there are none or no speech at all', async () => {
  const late = fakeSpeech({ voices: [] });
  const { p } = make(late, { voiceWaitMs: 1000 });
  const started = p.play(['Hello']);
  assert.equal(late.spoken.length, 0, 'nothing is spoken before a voice is known');
  late.fireVoices([{ name: 'Local', lang: 'en-GB', localService: true }]);
  assert.equal((await started).ok, true);
  assert.deepEqual(late.spoken.map((x) => [x.text, x.voice]), [['Hello', 'Local']]);

  const none = fakeSpeech({ voices: [] });
  const { p: q, changes } = make(none);
  const r = await q.play(['Hello']);
  assert.deepEqual([r.ok, r.message, q.state], [false, NO_VOICES, 'idle']);
  assert.equal(none.spoken.length, 0);
  assert.equal(changes.at(-1).message, NO_VOICES);
  assert.match(NO_VOICES, /no voices/);

  for (const speech of [undefined, null, {}, { speak() {} }]) {
    const { p: x } = make(speech);
    assert.equal(x.supported, false);
    const res = await x.play(['Hello']);
    assert.deepEqual([res.ok, res.message], [false, NO_SPEECH]);
    x.pause(); x.resume(); x.stop(); x.setRate(1.25); // never throws
    assert.equal(x.message, NO_SPEECH);
  }
  const { p: noUtterance } = make(fakeSpeech(), { Utterance: undefined });
  assert.equal((await noUtterance.play(['Hi'])).message, NO_SPEECH);
  assert.match(NO_SPEECH, /can't read aloud/);

  const refusing = fakeSpeech();
  refusing.speak = () => { throw new Error('not-allowed'); };
  const { p: y } = make(refusing);
  await y.play(['Hi']);
  assert.equal(y.state, 'idle');
  assert.match(y.message, /refused to read aloud/);
  assert.equal(pickVoice([{ name: 'a', lang: 'fr-FR', localService: true }, { name: 'b', lang: 'en-GB', localService: true }]).name, 'b');
  assert.equal(pickVoice([]), null);
});
