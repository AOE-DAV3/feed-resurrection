import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyBytes, keyToPairingCode, pairingCodeToKey, shortHash, encryptWithPassphrase, decryptWithPassphrase } from '../extension/lib/crypto.js';
import { writeSync, readSync, merge, mergeMarks, emptyState, SyncKeyError, BUDGET_BYTES, PREFIX } from '../extension/lib/sync.js';

// A stand-in for chrome.storage.sync that enforces Chrome's real limits.
function fakeSyncArea() {
  const data = {};
  const QUOTA = 102400, ITEM = 8192, MAX_ITEMS = 512;
  const size = (o) => Object.entries(o).reduce((s, [k, v]) => s + k.length + JSON.stringify(v).length, 0);
  return {
    data,
    async get() { return structuredClone(data); },
    async set(items) {
      for (const [k, v] of Object.entries(items)) if (k.length + JSON.stringify(v).length > ITEM) throw new Error('QUOTA_BYTES_PER_ITEM quota exceeded');
      const next = { ...data, ...items };
      if (size(next) > QUOTA) throw new Error('QUOTA_BYTES quota exceeded');
      if (Object.keys(next).length > MAX_ITEMS) throw new Error('MAX_ITEMS quota exceeded');
      Object.assign(data, items);
    },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  };
}

async function heavyState(feedCount, readCount) {
  const s = emptyState();
  s.updated = 1000;
  for (let i = 0; i < feedCount; i++) s.feeds.push({ url: `https://secret-site-${i}.example.com/feed.xml`, title: `Private Title ${i}`, kind: 'blog', folder: 'Secret folder' });
  s.folders = ['Secret folder'];
  for (let i = 0; i < readCount; i++) s.marks.push([await shortHash(`article-${i}`), 1, 29000000 + i]);
  return s;
}

test('SYNC IS CIPHERTEXT: no plain feed URL, title, folder or hash reaches the sync store', async () => {
  const key = generateKeyBytes();
  const area = fakeSyncArea();
  const state = await heavyState(30, 1000);
  const r = await writeSync(area, state, key);
  assert.equal(r.ok, true);
  const everything = JSON.stringify(area.data);
  for (const needle of ['http', 'secret-site', 'example.com', 'Private Title', 'Secret folder', 'feed.xml', state.marks[0][0], state.marks[500][0]]) {
    assert.ok(!everything.includes(needle), `plain text leaked: ${needle}`);
  }
  for (const k of Object.keys(area.data)) assert.ok(k.startsWith(PREFIX) && /^fr\.\d+$/.test(k), `unexpected key ${k}`);
});

test('round trip with the same key; a different key is refused', async () => {
  const key = generateKeyBytes();
  const area = fakeSyncArea();
  const state = await heavyState(5, 20);
  await writeSync(area, state, key);
  const back = await readSync(area, key);
  assert.deepEqual(back.feeds, state.feeds);
  assert.deepEqual(back.marks, state.marks);
  await assert.rejects(() => readSync(area, generateKeyBytes()), SyncKeyError);
  assert.equal(await readSync(fakeSyncArea(), key), null);
});

test('a heavy reader (50 feeds, 1000 read items) fits comfortably with nothing dropped', async () => {
  const area = fakeSyncArea();
  const r = await writeSync(area, await heavyState(50, 1000), generateKeyBytes());
  assert.equal(r.ok, true);
  assert.equal(r.droppedMarks, 0);
  assert.ok(r.bytes < BUDGET_BYTES / 2, `used ${r.bytes} bytes`);
});

test('when full, oldest read history shrinks, feeds are kept, and the user is told plainly', async () => {
  const key = generateKeyBytes();
  const area = fakeSyncArea();
  const state = await heavyState(40, 12000);
  const r = await writeSync(area, state, key);
  assert.equal(r.ok, true);
  assert.ok(r.droppedMarks > 0);
  assert.match(r.message, /nearly full/);
  assert.match(r.message, /feed list is intact/);
  const back = await readSync(area, key);
  assert.equal(back.feeds.length, 40);
  assert.deepEqual(back.marks, state.marks.slice(-back.marks.length)); // newest kept
});

test('if the feed list alone cannot fit, nothing is written and the failure is loud', async () => {
  const area = fakeSyncArea();
  const big = emptyState();
  for (let i = 0; i < 1500; i++) big.feeds.push({ url: 'https://' + Buffer.from(crypto.getRandomValues(new Uint8Array(40))).toString('hex') + '.example/feed', title: Buffer.from(crypto.getRandomValues(new Uint8Array(30))).toString('hex'), kind: 'blog', folder: '' });
  const r = await writeSync(area, big, generateKeyBytes());
  assert.equal(r.ok, false);
  assert.match(r.message, /too large/);
  assert.deepEqual(area.data, {});
});

test('rewriting with a smaller state removes stale chunks', async () => {
  const key = generateKeyBytes();
  const area = fakeSyncArea();
  await writeSync(area, await heavyState(40, 5000), key);
  const before = Object.keys(area.data).length;
  await writeSync(area, await heavyState(2, 0), key);
  assert.ok(Object.keys(area.data).length < before);
  assert.equal((await readSync(area, key)).feeds.length, 2);
});

test('merge: structure from the newer copy; read/unread marks per article, latest wins', () => {
  const a = { feeds: [{ url: 'a' }], folders: [], marks: [['x', 1, 10], ['y', 1, 20]], saves: [['s1', 1, 40]], updated: 5 };
  const b = { feeds: [{ url: 'b' }], folders: ['f'], marks: [['y', 0, 30], ['z', 1, 15]], saves: [['s1', 0, 30]], updated: 9 };
  const m = merge(a, b);
  assert.deepEqual(m.feeds, [{ url: 'b' }]);
  assert.deepEqual(m.saves, [['s1', 1, 40]], 'the save made later wins even though the other copy is newer overall');
  assert.deepEqual(m.marks, [['x', 1, 10], ['z', 1, 15], ['y', 0, 30]]); // y was un-read later, so unread wins
  assert.equal(m.updated, 9);
});

test('marking UNREAD propagates: the later action wins in either direction; ties go to read', () => {
  assert.deepEqual(mergeMarks([['h', 1, 10]], [['h', 0, 11]]), [['h', 0, 11]]);
  assert.deepEqual(mergeMarks([['h', 0, 12]], [['h', 1, 11]]), [['h', 0, 12]]);
  assert.deepEqual(mergeMarks([['h', 0, 11]], [['h', 1, 11]]), [['h', 1, 11]]);
  assert.deepEqual(mergeMarks([], []), []);
});

test('pairing code round trip, typo detection, tolerant of case and spacing', async () => {
  const key = generateKeyBytes();
  const code = await keyToPairingCode(key);
  assert.match(code, /^([A-Z2-7]{5}-){10}[A-Z2-7]{1,5}$/);
  assert.deepEqual(await pairingCodeToKey(code), key);
  assert.deepEqual(await pairingCodeToKey(code.toLowerCase().replace(/-/g, '  ')), key);
  const bad = (code[0] === 'A' ? 'B' : 'A') + code.slice(1);
  await assert.rejects(() => pairingCodeToKey(bad), /typo/);
  await assert.rejects(() => pairingCodeToKey('AAAAA'), /too short/);
});

test('passphrase backup: round trip, wrong passphrase, no plaintext in the file', async () => {
  const data = { feeds: [{ url: 'https://private.example/feed' }] };
  const file = await encryptWithPassphrase('correct horse', data, 1000);
  assert.ok(!JSON.stringify(file).includes('private.example'));
  assert.deepEqual(await decryptWithPassphrase('correct horse', file), data);
  await assert.rejects(() => decryptWithPassphrase('wrong', file), /Wrong passphrase/);
  await assert.rejects(() => decryptWithPassphrase('x', { format: 'nope' }), /not a Feed Resurrection backup/);
});
