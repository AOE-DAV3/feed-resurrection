import test from 'node:test';
import assert from 'node:assert/strict';
import { createState, PAYLOAD_APP } from '../../app/state.js';

function storage() {
  const m = new Map();
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
const art = (id) => ({ id, title: `Title ${id}`, link: `https://x.example/${id}`, source: 'X', date: 1 });

test('save and unsave round-trip; most recently saved first; saving twice changes nothing', () => {
  const s = createState(storage());
  s.save(art('a'));
  s.save(art('b'));
  s.save(art('a'));
  assert.deepEqual(s.saved().map((x) => x.id), ['b', 'a']);
  assert.ok(s.isSaved('a'));
  s.unsave('a');
  assert.deepEqual(s.saved().map((x) => x.id), ['b']);
  assert.equal(s.isSaved('a'), false);
});

test('read marks and the vault persist across visits, under fr.web.* keys', () => {
  const st = storage();
  const s1 = createState(st);
  s1.setRead('a');
  s1.setRead('b');
  s1.setRead('b', false);
  s1.save(art('c'));
  assert.deepEqual([...st.m.keys()].sort(), ['fr.web.read', 'fr.web.saved']);
  const s2 = createState(st);
  assert.deepEqual(s2.readIds(), ['a']);
  assert.deepEqual(s2.saved().map((x) => x.id), ['c']);
  // blocked storage still works for this visit
  const blocked = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() {} };
  const s3 = createState(blocked);
  s3.setRead('z');
  assert.ok(s3.isRead('z'));
});

test('the export payload holds feeds, read marks and saved articles, and no article text', () => {
  const s = createState(storage());
  s.setRead('bbc|1');
  s.save(art('bbc|2'));
  const p = s.exportPayload([{ url: 'https://feeds.bbci.co.uk/news/rss.xml', name: 'BBC News', kind: 'news', articles: [{ html: '<p>secret body</p>' }] }]);
  assert.equal(p.app, PAYLOAD_APP);
  assert.deepEqual(p.feeds, [{ url: 'https://feeds.bbci.co.uk/news/rss.xml', name: 'BBC News', kind: 'news' }]);
  assert.deepEqual(p.read, ['bbc|1']);
  assert.deepEqual(p.saved.map((x) => x.id), ['bbc|2']);
  assert.ok(!JSON.stringify(p).includes('secret body'));
});

test('validating a file checks its shape and writes nothing', () => {
  const st = storage();
  const s = createState(st);
  s.setRead('keep');
  const before = JSON.stringify([...st.m]);
  assert.match(s.validatePayload(null).message, /isn't from the Feed Resurrection web app/);
  assert.match(s.validatePayload({ app: 'other' }).message, /isn't from the Feed Resurrection web app/);
  assert.match(s.validatePayload({ app: PAYLOAD_APP, feeds: [] }).message, /missing parts/);
  const ok = s.validatePayload({ app: PAYLOAD_APP, feeds: [{ url: 'javascript:x' }, { url: 'https://ok.example/f', kind: 'blog' }], read: ['r', 5], saved: [{ id: 's', title: 'S' }, { nope: 1 }] });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.payload.feeds.map((f) => f.url), ['https://ok.example/f']);
  assert.deepEqual(ok.payload.read, ['r']);
  assert.deepEqual(ok.payload.saved.map((x) => x.id), ['s']);
  assert.equal(JSON.stringify([...st.m]), before, 'validation must not write');
});

test('applying a validated file replaces read marks and the vault', () => {
  const st = storage();
  const s = createState(st);
  s.setRead('old');
  s.save(art('old'));
  const { payload } = s.validatePayload({ app: PAYLOAD_APP, feeds: [], read: ['new'], saved: [art('new')] });
  s.applyPayload(payload);
  assert.deepEqual(s.readIds(), ['new']);
  assert.deepEqual(s.saved().map((x) => x.id), ['new']);
  assert.deepEqual(createState(st).readIds(), ['new'], 'the change is stored');
});
