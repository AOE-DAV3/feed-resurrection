import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { bootApp, rows } from './dom-stub.js';
import { parseFeed } from '../../core/feed.js';
import { loadVault, deathLine } from '../../core/wayback.js';

const raw = JSON.parse(await readFile(new URL('../../app/data/vault.json', import.meta.url), 'utf8'));

test('vault: 5 real dead feeds, 50 posts, every archived feed parses newest first and matches its recorded last post', () => {
  assert.equal(raw.synthetic, false);
  assert.equal(raw.source, 'web.archive.org');
  assert.equal(raw.feeds.length, 5);
  const v = loadVault(raw);
  assert.deepEqual(v.feeds.map((f) => f.id).sort(), ['allthingsd', 'awl', 'gawker', 'hairpin', 'toast']);
  let posts = 0;
  for (const [i, f] of v.feeds.entries()) {
    assert.equal(f.synthetic, false, f.id);
    assert.equal(f.xml, undefined, 'the raw XML is not kept once parsed');
    assert.equal(parseFeed(raw.feeds[i].xml, f.url).items.length, 10, `${f.id}: the shared feed parser reads all 10 posts`);
    assert.equal(f.parsed.items.length, f.postCount, f.id);
    assert.ok(f.parsed.items.every((it, k, all) => it.title && it.link && Number.isFinite(it.date) && (!k || all[k - 1].date >= it.date)), `${f.id}: titled, linked, dated, newest first`);
    assert.equal(f.parsed.items[0].title, f.lastPostTitle, f.id);
    assert.equal(f.parsed.items[0].date, Date.parse(f.lastPostDate), f.id);
    posts += f.parsed.items.length;
  }
  assert.equal(posts, 50);
  assert.throws(() => loadVault({ feeds: [] }), /no feeds/);
  assert.throws(() => loadVault({ feeds: [{ id: 'x', url: 'http://x.test/feed', xml: '<rss><channel></channel></rss>' }] }), /no posts/);
});

test('graveyard: the web app lists the five dead feeds with the year each died and its last post, and says the copies are bundled', async () => {
  const { byId, app } = await bootApp();
  assert.equal(app.graveyard.feeds.length, 5);
  const list = rows(byId('graveyard-list'));
  assert.equal(list.length, 5);
  const expect = {
    AllThingsD: ['Died 2013', 'You Say Goodbye and We Say Hello', '31 December 2013'],
    Gawker: ['Died 2016', 'How Things Work', '22 August 2016'],
    'The Toast': ['Died 2016', 'Go On, Get Out Of Here', '1 July 2016'],
    'The Awl': ['Died 2018', 'New York City, January 30, 2018', '31 January 2018'],
    'The Hairpin': ['Died 2018', 'When Do Seasonal Allergies End', '4 May 2017'],
  };
  assert.deepEqual(list.map((t) => Object.keys(expect).find((n) => t.startsWith(n))), Object.keys(expect), 'listed by the year each died');
  for (const [name, parts] of Object.entries(expect)) {
    const row = list.find((t) => t.startsWith(name));
    assert.ok(row, `${name} is listed`);
    for (const p of parts) assert.ok(row.includes(p), `${name}: "${p}" in "${row}"`);
  }
  assert.match(deathLine(app.graveyard.feeds.find((f) => f.id === 'hairpin')), /^Died 2018\. Newest post in the archived feed: .*4 May 2017\.$/);
  const note = byId('graveyard-note').textContent;
  assert.match(note, /saved from the Wayback Machine/);
  assert.match(note, /bundled with this page/);
  assert.match(note, /29 November 2026/);
  assert.match(note, /Nothing here is fetched from the archive while you read, unless you click 'Open the archived copy' or 'Archived feed'\.$/);
});

test('graveyard: the web app never asks the archive, and never says it does (code, page text or test names)', async () => {
  const read = (p) => readFile(new URL(`../../${p}`, import.meta.url), 'utf8');
  const { readdir } = await import('node:fs/promises');
  const app = (await Promise.all(['app/app.js', 'app/index.html', 'app/state.js', 'app/broadsheet.js', 'core/wayback.js', 'core/graveyardview.js'].map(read))).join('\n');
  assert.ok(!/cdx/i.test(app), 'no CDX lookup in the web app or the shared core');
  assert.ok(!/extension\/lib\/cdx|lib\/cdx\.js/.test(app), 'the extension-only lookup is not imported');
  const claims = /\b(live|real[- ]?time|on the fly|looks? up|lookup)\b[^.\n]{0,60}\b(archive|wayback)\b|\b(archive|wayback)\b[^.\n]{0,60}\b(live|real[- ]?time|looked up|lookup)\b/i;
  assert.ok(!claims.test(app), `claims a live lookup: ${app.match(claims)?.[0]}`);
  const names = [];
  for (const f of (await readdir(new URL('./', import.meta.url))).filter((n) => n.endsWith('.test.js'))) {
    for (const m of (await read(`test/web/${f}`)).matchAll(/^test\('((?:[^'\\]|\\.)*)'/gm)) names.push(m[1]);
  }
  assert.ok(names.length > 40);
  for (const n of names) assert.ok(!claims.test(n), `test name claims a live lookup: ${n}`);
});

test('graveyard: the app fetches its bundled vault at run time (no JSON import), and only the graveyard says so if it can\'t be read', async () => {
  const js = await readFile(new URL('../../app/app.js', import.meta.url), 'utf8');
  assert.ok(!/with\s*\{\s*type:\s*['"]json['"]\s*\}/.test(js), 'no JSON import: it only works on recent browsers');
  assert.ok(!/^import[^\n]*vault\.json/m.test(js), 'the vault is not imported as a module');
  assert.match(js, /new URL\('\.\/data\/vault\.json', import\.meta\.url\)/);

  const asked = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => { asked.push(String(u)); throw new Error('no network in this test'); };
  try {
    const ok = await bootApp();
    assert.match(ok.app.VAULT_URL, /\/app\/data\/vault\.json$/);
    assert.equal(ok.app.graveyard.feeds.length, 5);
    assert.equal(rows(ok.byId('graveyard-list')).length, 5);
    assert.deepEqual(asked, [], 'the vault came from the page\'s own folder; nothing else was asked for');
    for (const vault of ['missing', 'offline', 'corrupt']) {
      const { byId, app } = await bootApp({ vault });
      assert.equal(app.graveyard, null, vault);
      assert.equal(byId('graveyard-note').textContent, "The saved copies of dead feeds couldn't be loaded, so the graveyard is empty this time.", vault);
      assert.equal(byId('graveyard-list').children.length, 0, vault);
      assert.equal(byId('reader-list').children.length, 20, `${vault}: the rest of the app still works`);
      assert.match(byId('check-status').textContent, /^BBC News: scored from the saved copy/, vault);
    }
    assert.ok(!asked.some((u) => /archive\.org/.test(u)), 'the page never asks the archive');
  } finally {
    globalThis.fetch = real;
  }
});
