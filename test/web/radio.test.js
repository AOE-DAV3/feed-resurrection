import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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

// ---- feature 3: the edition briefing in the page -------------------------------------------------

/** Boot the real app with `speech` standing in for the browser's speechSynthesis (or none at all), and no network. */
async function bootWithSpeech(speech) {
  const fetched = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u) => { fetched.push(String(u)); throw new Error('no network in this test'); };
  if (speech) { globalThis.speechSynthesis = speech; globalThis.SpeechSynthesisUtterance = FakeUtterance; }
  try {
    const booted = await bootApp();
    return { ...booted, fetched, restore: () => { globalThis.fetch = realFetch; } };
  } finally {
    delete globalThis.speechSynthesis;
    delete globalThis.SpeechSynthesisUtterance;
  }
}

test('radio page: the edition controls sit beside #edition-status, outside #edition-list, and survive renders', async () => {
  const html = await readFile(new URL('../../app/index.html', import.meta.url), 'utf8');
  const section = html.slice(html.indexOf('<section id="broadsheet"'), html.indexOf('<section id="vault"'));
  for (const id of ['radio-listen', 'radio-pause', 'radio-stop', 'radio-rate', 'radio-status']) assert.ok(section.includes(`id="${id}"`), `#${id} is in the broadsheet section`);
  assert.ok(section.indexOf('id="edition-status"') < section.indexOf('id="radio-listen"') && section.indexOf('id="radio-status"') < section.indexOf('id="edition-list"'), 'beside the status, before the list');
  assert.match(section, /<p id="radio-status" class="status" role="status"><\/p>/);
  assert.deepEqual([...section.matchAll(/<option value="([\d.]+)"/g)].map((m) => m[1]), ['0.75', '1', '1.25', '1.5']);
  const { byId, app, restore } = await bootWithSpeech(fakeSpeech());
  try {
    const listen = byId('radio-listen');
    app.renderAll();
    assert.equal(byId('radio-listen'), listen, 'renderAll leaves the controls alone');
    assert.ok(!byId('edition-list').all().some((n) => n.id?.startsWith('radio-')));
  } finally { restore(); }
});

test('radio page: Listen reads the real edition in order, and the status line says what is happening', async () => {
  const s = fakeSpeech();
  const { byId, app, fetched, restore } = await bootWithSpeech(s);
  try {
    const ed = selectEdition(app.entries.flatMap((e) => e.articles), { isRead: app.state.isRead });
    const n = ed.items.length;
    const status = () => byId('radio-status').textContent;
    assert.equal(status(), '');
    await byId('radio-listen').click();
    assert.equal(s.spoken[0].text, ed.items[0].title, 'the first headline first');
    assert.equal(status(), `Reading 1 of ${n}: ${ed.items[0].title}`);
    assert.equal(byId('radio-pause').disabled, false);
    while (s.current && !s.spoken.some((x) => x.text === ed.items[1].title)) s.done();
    assert.equal(status(), `Reading 2 of ${n}: ${ed.items[1].title}`);

    await byId('radio-pause').click();
    assert.equal(status(), 'Paused.');
    assert.equal(byId('radio-pause').textContent, 'Resume');
    await byId('radio-pause').click();
    assert.equal(byId('radio-pause').textContent, 'Pause');
    assert.match(status(), /^Reading 2 of /);

    const rate = byId('radio-rate');
    rate.value = '1.25';
    await rate.fire('change', { target: rate });
    s.done();
    assert.equal(s.spoken.at(-1).rate, 1.25, 'the speed control applies to the next piece');

    while (s.current) s.done();
    assert.equal(status(), 'Finished.');
    assert.equal(byId('radio-stop').disabled, true);
    const spoken = s.spoken.map((x) => x.text).join(' ');
    let from = 0;
    for (const a of ed.items) { const at = spoken.indexOf(a.title, from); assert.ok(at >= from, `"${a.title}" read in edition order`); from = at; }
    assert.equal(s.spoken.length, editionScript(ed.items).flatMap((t) => pieces(t)).length, 'headlines and first lines only');

    await byId('radio-listen').click();
    await byId('radio-stop').click();
    assert.equal(status(), 'Stopped.');
    assert.equal(byId('radio-pause').disabled, true);
    assert.deepEqual(fetched, [], 'no network request for speech');
  } finally { restore(); }
});

test('radio page: an empty edition, no voices and no speech at all are said in plain words, never a crash', async () => {
  const s = fakeSpeech();
  const a = await bootWithSpeech(s);
  try {
    for (const art of a.app.entries.flatMap((e) => e.articles)) a.app.state.setRead(art.id, true);
    a.app.renderAll();
    await a.byId('radio-listen').click();
    assert.equal(a.byId('radio-status').textContent, 'Nothing unread to read aloud.');
    assert.equal(s.spoken.length, 0, 'it does not try to speak nothing');
  } finally { a.restore(); }

  const mute = await bootWithSpeech(fakeSpeech({ voices: [] }));
  try {
    await mute.byId('radio-listen').click(); // waits about 2 seconds for voices, then gives up
    assert.equal(mute.byId('radio-status').textContent, NO_VOICES);
    assert.equal(mute.byId('radio-pause').disabled, true);
  } finally { mute.restore(); }

  const none = await bootWithSpeech(null);
  try {
    assert.equal(none.byId('radio-status').textContent, NO_SPEECH, 'said as soon as the page opens');
    assert.equal(none.byId('radio-listen').disabled, true);
    await none.byId('radio-listen').click();
    assert.equal(none.byId('radio-status').textContent, NO_SPEECH);
  } finally { none.restore(); }
});

// ---- feature 4: listen on each open article -------------------------------------------------------

const squashText = (t) => t.replace(/\s+/g, ' ').trim();
const openFirst = async (byId, i = 0) => { await byId('reader-list').children[i].find('button')[0].click(); return byId('article'); };

test('radio article: Listen reads the open article as shown, feed text first, then the full text after "Read full article"', async () => {
  const s = fakeSpeech();
  const { byId, app, fetched, restore } = await bootWithSpeech(s);
  try {
    const article = await openFirst(byId);
    const a = app.entries[0].articles.find((x) => x.title === article.find('h3')[0].textContent);
    const listen = article.find('button', 'Listen')[0];
    assert.ok(listen, 'the actions row has Listen');
    assert.deepEqual(listen.parentNode.children.map((b) => b.textContent).slice(0, 3), ['Mark unread', 'Save for later', 'Listen']);
    await listen.click();
    while (s.current) s.done();
    const feedRead = s.spoken.map((x) => x.text);
    assert.equal(feedRead[0], a.title, 'the headline first');
    assert.equal(squashText(feedRead.slice(1).join(' ')), squashText(articleScript(a.title, plainText(a.html))[1] || ''), 'then the feed text, all of it');
    assert.equal(article.all().find((n) => n.getAttribute?.('role') === 'status' && n.textContent === 'Finished.')?.textContent, 'Finished.');
    assert.deepEqual(fetched, [], 'no network request for speech');

    // the full article: Listen now reads the extracted text that replaced the body
    const para = (i) => `<p>Full story paragraph ${i}, from the publisher's own page, long enough to count as the article itself.</p>`;
    const page = `<html><head><title>x</title></head><body><nav><a href="/">Home</a></nav><article>${[1, 2, 3, 4, 5].map(para).join('')}</article></body></html>`;
    globalThis.fetch = async (url) => ({ ok: true, status: 200, url, headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'text/html' : null) }, text: async () => page });
    await article.find('button', 'Read full article')[0].click();
    assert.match(article.textContent, /Full article, cleaned of navigation and clutter\./);
    const n = s.spoken.length;
    await article.find('button', 'Listen')[0].click();
    while (s.current) s.done();
    const fullRead = s.spoken.slice(n).map((x) => x.text).join(' ');
    assert.ok(fullRead.includes('Full story paragraph 5'), 'the extracted full text is read');
    assert.ok(!fullRead.includes('Home'), 'not the navigation');
  } finally { restore(); }
});

test('radio article: Pause, Resume and Stop on the article; another article, Mark unread or the edition stop it; one thing speaks at a time', async () => {
  const s = fakeSpeech();
  const { byId, restore } = await bootWithSpeech(s);
  try {
    let article = await openFirst(byId);
    const btn = () => byId('article').find('button').find((b) => /^(Listen|Pause reading|Resume reading)$/.test(b.textContent));
    const stopBtn = () => byId('article').find('button', 'Stop')[0];
    assert.equal(stopBtn().hidden, true);
    await btn().click();
    assert.equal(btn().textContent, 'Pause reading');
    assert.equal(stopBtn().hidden, false);
    await btn().click();
    assert.equal(btn().textContent, 'Resume reading');
    assert.ok(byId('article').textContent.includes('Paused.'));
    await btn().click();
    assert.equal(btn().textContent, 'Pause reading');
    await stopBtn().click();
    assert.equal(btn().textContent, 'Listen');
    assert.ok(byId('article').textContent.includes('Stopped.'));

    // saving re-draws the same article: the reading carries on
    await btn().click();
    const reading = s.current;
    await byId('article').find('button', 'Save for later')[0].click();
    assert.equal(s.current, reading, 'redrawing the same article does not stop it');
    assert.equal(btn().textContent, 'Pause reading');

    // opening another article stops it
    const cancels = s.cancels;
    article = await openFirst(byId, 1);
    assert.ok(s.cancels > cancels);
    assert.equal(s.current, null);
    assert.equal(btn().textContent, 'Listen');

    // Mark unread closes the article and stops it
    await btn().click();
    assert.ok(s.current);
    await article.find('button', 'Mark unread')[0].click();
    assert.equal(s.current, null);
    assert.equal(byId('article').children.length, 0);

    // the edition stops the article, and the article stops the edition
    article = await openFirst(byId, 2);
    await btn().click();
    const articleHead = s.current.text;
    await byId('radio-listen').click();
    assert.notEqual(s.current.text, articleHead);
    assert.match(byId('radio-status').textContent, /^Reading 1 of /);
    assert.equal(btn().textContent, 'Listen', 'the article button knows it was stopped');
    await btn().click();
    assert.equal(byId('radio-status').textContent, '', 'the briefing line clears when the article takes over');
    assert.equal(byId('radio-pause').disabled, true);
    assert.equal(s.queue.length, 0, 'nothing piles up in the browser queue');
  } finally { restore(); }
});

test('radio article: a resurrected article reads its archived feed text, and its dead site is never fetched', async () => {
  const s = fakeSpeech();
  const { byId, app, fetched, restore } = await bootWithSpeech(s);
  try {
    const grave = byId('graveyard-list').children.find((li) => li.textContent.startsWith('AllThingsD'));
    await grave.find('button', 'Read its last 10 posts')[0].click();
    await byId('reader-list').children[0].find('button')[0].click();
    const a = app.raised[0].articles[0];
    await byId('article').find('button', 'Listen')[0].click();
    while (s.current) s.done();
    assert.equal(s.spoken[0].text, 'You Say Goodbye and We Say Hello');
    assert.equal(squashText(s.spoken.slice(1).map((x) => x.text).join(' ')), squashText(articleScript(a.title, plainText(a.html))[1]));
    assert.ok(s.spoken.some((x) => x.text.includes('This is the last day of the All Things Digital site')));
    assert.deepEqual(fetched, []);
  } finally { restore(); }
});
