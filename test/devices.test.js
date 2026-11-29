import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeSyncArea, makeDevice, as } from './helpers/fake-chrome.js';
import * as store from '../extension/lib/store.js';
import * as syncer from '../extension/lib/syncer.js';

const FEED = 'https://private-blog.example/feed.xml';
const item = (n, ageDays = n) => ({ id: `post-${n}`, title: `Post ${n}`, link: `https://private-blog.example/${n}`, date: Date.now() - ageDays * 86400000, html: `<p>Body ${n}</p>` });
const ITEMS = [1, 2, 3].map((n) => item(n));

async function subscribe() {
  await store.addFeed({ url: FEED, title: 'Private Blog', kind: 'blog', folder: 'Reading' });
  await store.saveArticles(FEED, 'Private Blog', ITEMS);
}
const readState = async () => Object.fromEntries((await store.listArticles()).map((a) => [a.title, a.read]));

/** Two computers sharing one Chrome sync store: B adopts A's key via the pairing code. */
async function pairedDevices() {
  const sync = fakeSyncArea();
  const A = makeDevice(sync), B = makeDevice(sync);
  await as(A, async () => { await subscribe(); await syncer.pushNow(); });
  const code = await as(A, () => syncer.getPairingCode());
  // B starts with its own random key, so it can't read A's data, and must not overwrite it
  const before = JSON.stringify(sync.data);
  await as(B, async () => {
    const r = await syncer.pull();
    assert.equal(r.ok, false);
    assert.match(r.message, /different key/);
    await store.addFeed({ url: 'https://b-only.example/feed', title: 'B only', kind: 'blog' });
    await syncer.pushNow(); // must be refused while B holds the wrong key
  });
  assert.equal(JSON.stringify(sync.data), before, 'an unpaired device overwrote the synced data');
  await as(B, async () => {
    const r = await syncer.adoptPairingCode(code);
    assert.equal(r.ok, true, r.message);
    await store.saveArticles(FEED, 'Private Blog', ITEMS); // what B's own refresh would fetch
  });
  return { A, B, sync };
}

test('pairing joins the two feed lists: nothing from either computer is lost', async () => {
  const { A, B } = await pairedDevices();
  const row = (f) => [f.url, f.title, f.kind, f.folder];
  const want = [['https://b-only.example/feed', 'B only', 'blog', ''], [FEED, 'Private Blog', 'blog', 'Reading']];
  assert.deepEqual((await as(B, () => store.listFeeds())).map(row), want);
  await as(A, () => syncer.pull());
  assert.deepEqual((await as(A, () => store.listFeeds())).map(row), want, 'the first computer lost feeds after pairing');
});

test('READ travels between devices', async () => {
  const { A, B } = await pairedDevices();
  await as(A, async () => { const [a] = await store.listArticles(); await store.setRead(a.id, true); await syncer.pushNow(); });
  await as(B, () => syncer.pull());
  const stateB = await as(B, readState);
  assert.equal(Object.values(stateB).filter(Boolean).length, 1);
  assert.deepEqual(await as(A, readState), stateB, 'devices disagree');
});

test('UNREAD travels between devices, and the later action wins', async () => {
  const { A, B } = await pairedDevices();
  // A reads two posts
  await as(A, async () => { for (const a of (await store.listArticles()).slice(0, 2)) await store.setRead(a.id, true); await syncer.pushNow(); });
  await as(B, () => syncer.pull());
  const readOnB = await as(B, readState);
  assert.equal(Object.values(readOnB).filter(Boolean).length, 2);

  // B changes its mind about one of them
  const target = Object.keys(readOnB).find((t) => readOnB[t]);
  await as(B, async () => {
    const a = (await store.listArticles()).find((x) => x.title === target);
    await store.setRead(a.id, false);
    await syncer.pushNow();
  });
  await as(A, () => syncer.pull());
  const stateA = await as(A, readState);
  assert.equal(stateA[target], false, 'marking unread did not reach the other device');
  assert.deepEqual(stateA, await as(B, readState), 'devices disagree');

  // and back again: A re-reads it, B follows
  await as(A, async () => {
    const a = (await store.listArticles()).find((x) => x.title === target);
    await store.setRead(a.id, true);
    await syncer.pushNow();
  });
  await as(B, () => syncer.pull());
  assert.equal((await as(B, readState))[target], true);
});

test('rapid read then unread on one device within the same minute still ends unread elsewhere', async () => {
  const { A, B } = await pairedDevices();
  await as(A, async () => {
    const [a] = await store.listArticles();
    await store.setRead(a.id, true);
    await store.setRead(a.id, false);
    await syncer.pushNow();
  });
  await as(B, () => syncer.pull());
  assert.ok(Object.values(await as(B, readState)).every((r) => !r));
});

test('stars, folders and feed removal travel too', async () => {
  const { A, B } = await pairedDevices();
  await as(A, async () => { const [a] = await store.listArticles(); await store.setStar(a.id, true); await store.updateFeed(FEED, { folder: 'Later' }); await syncer.pushNow(); });
  await as(B, () => syncer.pull());
  assert.equal((await as(B, () => store.listArticles({ starred: true }))).length, 1);
  assert.equal((await as(B, () => store.listFeeds()))[0].folder, 'Later');
  await as(A, async () => { await store.removeFeed(FEED); await syncer.pushNow(); });
  await as(B, () => syncer.pull());
  assert.equal((await as(B, () => store.listFeeds())).length, 0);
});

test('converged devices stop writing: pulling again does not ping-pong', async () => {
  const { A, B, sync } = await pairedDevices();
  await as(A, async () => { const [a] = await store.listArticles(); await store.setRead(a.id, true); await syncer.pushNow(); });
  for (let round = 0; round < 3; round++) {
    await as(B, () => syncer.pull());
    await as(A, () => syncer.pull());
  }
  const writes = sync.writes;
  for (let round = 0; round < 3; round++) {
    await as(B, () => syncer.pull());
    await as(A, () => syncer.pull());
  }
  assert.equal(sync.writes, writes, 'devices keep re-writing identical state to each other');
});

test('nothing in the shared sync store is readable text', async () => {
  const { sync } = await pairedDevices();
  const everything = JSON.stringify(sync.data);
  for (const needle of ['private-blog', 'Private Blog', 'Reading', 'http', 'b-only']) assert.ok(!everything.includes(needle), `leaked: ${needle}`);
});

test('the device key never appears in the sync store, only in local storage', async () => {
  const { A, sync } = await pairedDevices();
  const keyB64 = A.local.data.deviceKey;
  assert.ok(keyB64 && keyB64.length > 20);
  assert.ok(!JSON.stringify(sync.data).includes(keyB64));
});
