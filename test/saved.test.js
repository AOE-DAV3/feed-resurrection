import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fakeSyncArea, makeDevice, as } from './helpers/fake-chrome.js';
import * as store from '../extension/lib/store.js';
import * as syncer from '../extension/lib/syncer.js';
import { merge, readSync, writeSync, emptyState } from '../extension/lib/sync.js';
import { generateKeyBytes } from '../extension/lib/crypto.js';

const DAY = 86400000;
const NOW = Date.now();
const FEED = 'https://later.example/feed';
const items = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `p${from + i}`, title: `Private headline ${from + i}`, link: `https://later.example/${from + i}`, date: NOW - (from + i) * DAY, html: `<p>Body of article ${from + i}.</p>` }));

async function seed() {
  await store.addFeed({ url: FEED, title: 'Later Blog', kind: 'blog' });
  await store.saveArticles(FEED, 'Later Blog', items(5));
  return store.listArticles();
}

test('save, list most recently saved first, un-save removes it', async () => {
  await as(makeDevice(fakeSyncArea()), async () => {
    const list = await seed();
    await store.setSaved(list[3].id, true); // saved first
    await store.setSaved(list[0].id, true);
    await store.setSaved(list[4].id, true); // saved last
    const saved = await store.listSaved();
    assert.deepEqual(saved.map((a) => a.title), ['Private headline 4', 'Private headline 0', 'Private headline 3']);
    assert.ok(saved.every((a) => a.saved && !a.stub));
    assert.equal(await store.savedCount(), 3);
    await store.setSaved(list[0].id, false);
    assert.deepEqual((await store.listSaved()).map((a) => a.title), ['Private headline 4', 'Private headline 3']);
    assert.equal((await store.listArticles()).find((a) => a.id === list[0].id).saved, false);
    // saving twice, or removing what isn't saved, changes nothing
    await store.setSaved(list[4].id, true);
    await store.setSaved(list[1].id, false);
    assert.equal(await store.savedCount(), 2);
  });
});

test('saved articles read offline and are never pruned to make room', async () => {
  await as(makeDevice(fakeSyncArea()), async () => {
    const list = await seed();
    const oldest = list.at(-1);
    await store.setSaved(oldest.id, true);
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    const full = await store.getArticle(oldest.id);
    assert.equal(full.html, '<p>Body of article 4.</p>');
    assert.equal(full.saved, true);
    // 1,200 newer articles arrive: the unsaved old ones go, the saved one stays
    await store.saveArticles(FEED, 'Later Blog', items(1200, 5).map((a, i) => ({ ...a, date: NOW + (i + 1) * 60000 })));
    const kept = await store.listArticles({ feed: FEED, limit: 5000 });
    assert.ok(kept.some((a) => a.id === oldest.id), 'the saved article was pruned');
    assert.ok(!kept.some((a) => a.id === list[3].id), 'unsaved old articles should have been pruned');
    assert.equal((await store.getArticle(oldest.id)).html, '<p>Body of article 4.</p>');
  });
});

/** Two computers sharing one sync store; B pairs with A's key. */
async function paired({ bHasArticles = true } = {}) {
  const sync = fakeSyncArea();
  const A = makeDevice(sync), B = makeDevice(sync);
  await as(A, async () => { await seed(); await syncer.pushNow(); });
  const code = await as(A, () => syncer.getPairingCode());
  await as(B, async () => {
    assert.equal((await syncer.adoptPairingCode(code)).ok, true);
    if (bHasArticles) await store.saveArticles(FEED, 'Later Blog', items(5));
  });
  return { A, B, sync };
}
const titles = (rows) => rows.map((a) => a.title);

test('saving on one computer shows up on the other; un-saving there comes back', async () => {
  const { A, B } = await paired();
  await as(A, async () => { const [a] = await store.listArticles(); await store.setSaved(a.id, true); await syncer.pushNow(); });
  await as(B, () => syncer.pull());
  assert.deepEqual(titles(await as(B, () => store.listSaved())), ['Private headline 0']);
  await as(B, async () => { const [a] = await store.listSaved(); await store.setSaved(a.id, false); await syncer.pushNow(); });
  await as(A, () => syncer.pull());
  assert.deepEqual(await as(A, () => store.listSaved()), []);
});

test('saves made on both computers before syncing are all kept (the old whole-list star sync lost one)', async () => {
  const { A, B } = await paired();
  await as(A, async () => { const l = await store.listArticles(); await store.setSaved(l[0].id, true); });
  await as(B, async () => { const l = await store.listArticles(); await store.setSaved(l[2].id, true); await store.updateFeed(FEED, { folder: 'Reading' }); await syncer.pushNow(); });
  await as(A, async () => { await syncer.pull(); await syncer.pushNow(); });
  await as(B, () => syncer.pull());
  for (const dev of [A, B]) assert.deepEqual(titles(await as(dev, () => store.listSaved())).sort(), ['Private headline 0', 'Private headline 2']);
});

test('a computer that never downloaded a saved article still lists it, with title and link', async () => {
  const { A, B } = await paired({ bHasArticles: false });
  await as(A, async () => { const l = await store.listArticles(); await store.setSaved(l[1].id, true); await syncer.pushNow(); });
  await as(B, () => syncer.pull());
  const [stub] = await as(B, () => store.listSaved());
  assert.equal(stub.stub, true);
  assert.equal(stub.title, 'Private headline 1');
  assert.equal(stub.link, 'https://later.example/1');
  assert.equal(stub.source, 'Later Blog');
  // once B fetches it, it becomes a normal saved article it can read offline
  await as(B, () => store.saveArticles(FEED, 'Later Blog', items(5)));
  const [real] = await as(B, () => store.listSaved());
  assert.equal(real.stub, undefined);
  assert.equal((await as(B, () => store.getArticle(real.id))).html, '<p>Body of article 1.</p>');
  // and B can un-save the stub without ever having downloaded it
  await as(B, async () => { await store.setSaved(real.id, false); await syncer.pushNow(); });
  await as(A, () => syncer.pull());
  assert.equal((await as(A, () => store.listSaved())).length, 0);
});

test('saved titles and links are encrypted in sync storage like everything else', async () => {
  const { A, sync } = await paired();
  await as(A, async () => { for (const a of await store.listArticles()) await store.setSaved(a.id, true); await syncer.pushNow(); });
  const everything = JSON.stringify(sync.data);
  for (const needle of ['Private headline', 'later.example', 'Later Blog', 'https']) assert.ok(!everything.includes(needle), `leaked: ${needle}`);
});

test('upgrading: starred articles become saved, locally and from an older computer\'s sync copy', async () => {
  // local: an old meta row with starred
  await as(makeDevice(fakeSyncArea()), async () => {
    const list = await seed();
    const d = await new Promise((r) => { const q = indexedDB.open('feed-resurrection', 2); q.onsuccess = () => r(q.result); });
    const tx = d.transaction(['meta'], 'readwrite');
    const os = tx.objectStore('meta');
    const m = await new Promise((r) => { const q = os.get('state'); q.onsuccess = () => r(q.result); });
    os.put({ ...m, saves: undefined, starred: [list[2].id] });
    await new Promise((r) => { tx.oncomplete = r; });
    assert.deepEqual(titles(await store.listSaved()), ['Private headline 2']);
  });
  // sync: a version 2 payload had starred: [hash]
  const local = { ...emptyState(), saves: [['b', 1, 50]], updated: 1 };
  const old = { feeds: [], folders: [], marks: [], starred: ['a'], updated: 2 };
  assert.deepEqual(merge(local, old).saves.map((x) => x[0]).sort(), ['a', 'b']);
});

test('when sync is full, saves are trimmed after read marks, and the user is told in words', async () => {
  const key = generateKeyBytes();
  const area = fakeSyncArea({ quota: 102400 });
  const s = { ...emptyState(), updated: 1 };
  s.feeds.push({ url: 'https://x.example/f', title: 'X', kind: 'blog', folder: '' });
  const hex = (n) => Buffer.from(crypto.getRandomValues(new Uint8Array(n))).toString('hex');
  for (let i = 0; i < 2000; i++) s.saves.push([hex(4), 1, i, { t: hex(30), l: `https://${hex(20)}.example/`, s: 'X', d: i }]);
  const r = await writeSync(area, s, key);
  assert.equal(r.ok, true);
  assert.ok(r.droppedSaves > 0);
  assert.match(r.message, /oldest \d+ saved articles were left out/);
  const back = await readSync(area, key);
  assert.deepEqual(back.saves.at(-1), s.saves.at(-1), 'the newest save must be kept');
});

test('the reader has a Saved view, a save button that says what it does, and s as the shortcut', async () => {
  const js = await readFile(new URL('../extension/reader/reader.js', import.meta.url), 'utf8');
  assert.match(js, /navItem\('Saved', nSaved, 'saved'/);
  assert.match(js, /view\.type === 'saved' \? await listSaved\(/);
  assert.match(js, /a\.saved \? 'Remove from Saved' : 'Save for later'/);
  assert.match(js, /case 's': if \(selected >= 0\) go\(\(\) => toggleSave\(selected\)\)/);
  assert.match(js, /announce\(a\.saved \? 'Saved for later\.' : 'Removed from Saved\.'\)/);
  assert.match(js, /You saved this on another computer, and it isn't downloaded on this one/);
  assert.ok(!/setStar|toggleStar|'Starred'/.test(js), 'the old star feature should be gone, not running alongside');
});
