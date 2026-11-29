import test from 'node:test';
import assert from 'node:assert/strict';
import { bootApp } from './dom-stub.js';
import { selectEdition } from '../../app/broadsheet.js';
import { plainText } from '../../core/search.js';
import { sentences, cap, firstLines, editionParts, editionScript, articleScript, pieces, FIRST_LINES_MAX, PIECE_MAX } from '../../app/radio.js';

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
