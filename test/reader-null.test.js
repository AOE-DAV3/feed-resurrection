import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installDom } from './web/dom-stub.js';
import { fakeSyncArea, makeDevice, as } from './helpers/fake-chrome.js';
import * as store from '../extension/lib/store.js';

// Round 8, bug 2: a raw Element.append(null) prints the text "null". el() drops null children, but
// panels built with clear(p).append(...) don't. This boots the real extension reader page on a stub DOM
// whose append() behaves like the browser's (null becomes a "null" text node).

const vault = await readFile(new URL('../app/data/vault.json', import.meta.url), 'utf8');
const settle = () => new Promise((r) => setTimeout(r, 30));
/** Every piece of text in a subtree, so a stray "null" text node can't hide inside a longer string. */
const texts = (n) => (n.nodeType === 3 ? [n.data] : (n.childNodes || []).flatMap(texts));

/** Boot extension/reader/reader.js with a healthy vault, on a fresh simulated computer. */
async function bootReader(setup = async () => {}) {
  const device = makeDevice(fakeSyncArea());
  return as(device, async () => {
    await setup();
    const { doc, byId } = installDom();
    doc.addEventListener = () => {};
    doc.contains = () => true;
    const proto = Object.getPrototypeOf(doc.createElement('div'));
    proto.closest ||= function () { return null; }; // the reader's focus helpers ask; this stub has no selectors
    proto.querySelector ||= function () { return null; };
    proto.querySelectorAll ||= function () { return []; };
    globalThis.window = { matchMedia: () => ({ matches: false }), addEventListener: () => {}, open: () => {}, requestIdleCallback: () => {} };
    globalThis.location = { hash: '' };
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
    globalThis.CSS = { escape: (s) => s };
    globalThis.chrome.storage.onChanged = { addListener: () => {} };
    globalThis.fetch = async (u) => (String(u).endsWith('data/vault.json')
      ? { ok: true, json: async () => JSON.parse(vault) }
      : (() => { throw new Error(`no network in this test: ${u}`); })());
    await import(`../extension/reader/reader.js?boot=${Math.random()}`);
    for (let i = 0; i < 20 && !byId('nav').textContent.includes('Graveyard'); i++) await settle();
    return { byId, device };
  });
}

test('reader: the Graveyard panel with a healthy vault shows no "null" text anywhere', async () => {
  const { byId } = await bootReader();
  await byId('graveyard-btn').click();
  await settle();
  const panel = byId('graveyard-panel');
  assert.equal(panel.hidden, false);
  assert.ok(panel.textContent.includes('AllThingsD'), 'the five dead feeds are listed');
  assert.ok(!panel.textContent.includes("couldn't be loaded"), 'the vault is healthy');
  assert.deepEqual(texts(panel).filter((t) => t.trim() === 'null'), [], 'a bare "null" text node in the Graveyard');
  assert.ok(!/\bnull\b/.test(panel.textContent), panel.textContent.slice(0, 200));
  // a dead feed's tools row too (its archive link is passed to a raw append)
  await byId('graveyard-panel').find('button', 'Read its 10 posts')[0].click();
  await settle();
  assert.equal(byId('feed-tools').hidden, false);
  assert.deepEqual(texts(byId('feed-tools')).filter((t) => t.trim() === 'null'), []);
});

test('reader: the Folders, Starter feeds and feed tools panels show no "null" text either', async () => {
  const FEED = 'https://healthy.example/feed';
  const { byId } = await bootReader(async () => {
    await store.addFeed({ url: FEED, title: 'Healthy feed', kind: 'blog' }); // refreshed fine: no lastError
    await store.addFolder('Reading');
  });
  await byId('manage-folders').click();
  await settle();
  assert.ok(byId('folders-panel').textContent.includes('0 feeds'), 'the Reading folder row is drawn');
  assert.deepEqual(texts(byId('folders-panel')).filter((t) => t.trim() === 'null'), [], 'Folders');
  await byId('browse').click();
  await settle();
  assert.ok(byId('directory-panel').textContent.includes('Starter feeds'));
  assert.deepEqual(texts(byId('directory-panel')).filter((t) => t.trim() === 'null'), [], 'Starter feeds');
  const item = byId('nav').all().find((n) => n.dataset?.key === `feed:${FEED}`);
  await item.click();
  await settle();
  assert.equal(byId('feed-tools').hidden, false);
  assert.ok(byId('feed-tools').textContent.includes('Check health'));
  assert.deepEqual(texts(byId('feed-tools')).filter((t) => t.trim() === 'null'), [], 'feed tools of a feed whose last refresh worked');
});
