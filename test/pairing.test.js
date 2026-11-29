import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeSyncArea, makeDevice, as } from './helpers/fake-chrome.js';
import * as store from '../extension/lib/store.js';
import * as syncer from '../extension/lib/syncer.js';
import { writeSync, readSync, emptyState, PREFIX } from '../core/sync.js';
import { pairingCodeToKey } from '../core/crypto.js';

// Round 8, bug 1: a new computer's own empty copy (or a stale one from an old pairing) in the sync
// area made "Use code" fail for ever with "encrypted with a different key", and pushes failed too.

const FEED = 'https://first-computer.example/feed.xml';
const ours = (sync) => Object.keys(sync.data).filter((k) => k.startsWith(PREFIX));

/** A has real data but hasn't synced yet; B is fresh. Returns A's pairing code too. */
async function twoComputers() {
  const sync = fakeSyncArea();
  const A = makeDevice(sync), B = makeDevice(sync);
  await as(A, () => store.addFeed({ url: FEED, title: 'First computer feed', kind: 'blog' }));
  const code = await as(A, () => syncer.getPairingCode());
  const keyA = await pairingCodeToKey(code);
  return { sync, A, B, code, keyA };
}

/** What the old startup pull left behind: an empty state sealed with B's own install-time key. */
async function claimedByOwnEmptyState(B, sync) {
  await as(B, async () => { await writeSync(chrome.storage.sync, emptyState(), await syncer.ensureKey()); });
  assert.equal(ours(sync).length, 1, 'fr.0 holds B\'s own empty copy');
}

test('pairing: adopting the other computer\'s code over this computer\'s own empty copy succeeds, and the shared key claims the area', async () => {
  const { sync, A, B, code, keyA } = await twoComputers();
  await claimedByOwnEmptyState(B, sync);
  const keyBefore = await as(B, () => syncer.ensureKey());
  const r = await as(B, () => syncer.adoptPairingCode(code));
  assert.equal(r.ok, true, r.message);
  assert.doesNotMatch(r.message, /different key/);
  const area = await readSync(sync, keyA); // readable with the adopted (shared) key ...
  assert.ok(area, 'the area holds a copy');
  await assert.rejects(readSync(sync, keyBefore), /different key/, '... and no longer with B\'s old key');
  // both directions work again: A pulls and pushes, and B sees A's feed
  const pa = await as(A, () => syncer.pull());
  assert.equal(pa.ok, true, pa.message);
  assert.equal((await as(A, () => syncer.pushNow())).ok, true);
  const pb = await as(B, () => syncer.pull());
  assert.equal(pb.ok, true, pb.message);
  assert.deepEqual((await as(B, () => store.listFeeds())).map((f) => f.url), [FEED]);

  // a stale copy from an old pairing (some third key) is overwritten the same way
  const { sync: s2, B: B2, code: c2, keyA: k2 } = await twoComputers();
  await writeSync(s2, { ...emptyState(), feeds: [{ url: 'https://old.example/feed', title: 'old' }], updated: 1 }, crypto.getRandomValues(new Uint8Array(32)));
  const r2 = await as(B2, () => syncer.adoptPairingCode(c2));
  assert.equal(r2.ok, true, r2.message);
  assert.ok(await readSync(s2, k2));
});

test('pairing: the startup pull writes nothing while there is nothing to sync, and never says "Synced." for it', async () => {
  const sync = fakeSyncArea();
  const B = makeDevice(sync);
  const r = await as(B, () => syncer.pull()); // what the background does 1.5 seconds after start
  assert.equal(r.ok, true, r.message);
  assert.equal(sync.writes, 0, 'no empty blob was written');
  assert.deepEqual(ours(sync), []);
  assert.notEqual(r.message, 'Synced.');
  assert.match((await as(B, () => syncer.getStatus())).message, /Nothing to sync yet/);
  assert.equal((await as(B, () => syncer.pushNow())).ok, true);
  assert.equal(sync.writes, 0, 'pushNow with nothing to push writes nothing either');

  // a device that already holds only its own empty copy (written by an older version) doesn't claim "Synced." either
  const s2 = fakeSyncArea();
  const C = makeDevice(s2);
  await claimedByOwnEmptyState(C, s2);
  const r2 = await as(C, () => syncer.pull());
  assert.equal(r2.ok, true);
  assert.notEqual(r2.message, 'Synced.');

  // as soon as there is something, it syncs
  await as(B, () => store.addFeed({ url: FEED, title: 'A feed', kind: 'blog' }));
  const r3 = await as(B, () => syncer.pushNow());
  assert.equal(r3.message, 'Synced.');
  assert.equal(ours(sync).length, 1);
});

test('pairing: after an adopt that failed, entering the same code again succeeds', async () => {
  const { sync, B, code, keyA } = await twoComputers();
  await claimedByOwnEmptyState(B, sync);
  const set = sync.set.bind(sync);
  let failNext = true;
  sync.set = async (items) => { if (failNext) { failNext = false; throw new Error('Sync is temporarily unavailable'); } return set(items); };
  const first = await as(B, () => syncer.adoptPairingCode(code));
  assert.equal(first.ok, false, 'the first try fails (the write was refused)');
  const again = await as(B, () => syncer.adoptPairingCode(code));
  assert.equal(again.ok, true, again.message);
  assert.ok(await readSync(sync, keyA), 'the area is claimed with the adopted key');
  assert.equal((await as(B, () => syncer.getStatus())).ok, true);
});

test('pairing: "Clear synced data" removes only this extension\'s synced copy, so a stuck device can start again', async () => {
  const { sync, A, B, code, keyA } = await twoComputers();
  await claimedByOwnEmptyState(B, sync);
  sync.data.otherExtensionSetting = 'kept';
  const r = await as(B, () => syncer.clearSyncedData());
  assert.equal(r.ok, true);
  assert.match(r.message, /cleared/);
  assert.deepEqual(ours(sync), []);
  assert.equal(sync.data.otherExtensionSetting, 'kept');
  assert.equal((await as(B, () => store.listFeeds())).length, 0, 'local data is not touched (B had none)');
  assert.equal((await as(B, () => syncer.adoptPairingCode(code))).ok, true);
  assert.deepEqual(ours(sync), [], 'B has nothing to push, so the cleared area stays empty for the first computer');
  assert.equal((await as(A, () => syncer.pushNow())).message, 'Synced.');
  assert.ok(await readSync(sync, keyA));
  assert.equal((await as(B, () => syncer.pull())).ok, true);
  assert.deepEqual((await as(B, () => store.listFeeds())).map((f) => f.url), [FEED]);
});
