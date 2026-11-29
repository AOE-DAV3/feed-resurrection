import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { cleanFolderName, checkFolderName, groupFeeds, UNFILED } from '../extension/lib/folders.js';
import { fakeSyncArea, makeDevice, as } from './helpers/fake-chrome.js';
import * as store from '../extension/lib/store.js';
import * as syncer from '../extension/lib/syncer.js';

const DAY = 86400000;
const NOW = Date.now();

test('folder names: tidied, never empty, never "Unfiled", no two the same (ignoring capitals)', () => {
  assert.equal(cleanFolderName('  Tech   News  '), 'Tech News');
  assert.equal(cleanFolderName('x'.repeat(60)).length, 40);
  assert.deepEqual(checkFolderName('  ', []), { ok: false, message: 'Give the folder a name.' });
  assert.match(checkFolderName('unfiled', []).message, /where feeds without a folder go/);
  assert.match(checkFolderName('news', ['News']).message, /already a folder called "News"/);
  assert.equal(checkFolderName('Café', ['Cafe']).ok, true, 'an accented name is a different name');
  assert.deepEqual(checkFolderName('Blogs', ['News']), { ok: true, name: 'Blogs' });
  // renaming a folder to itself, or changing only its capitals, is allowed
  assert.deepEqual(checkFolderName('NEWS', ['News', 'Tech'], 'News'), { ok: true, name: 'NEWS' });
  assert.equal(checkFolderName('Tech', ['News', 'Tech'], 'News').ok, false);
});

test('sidebar groups: every folder in order (empty ones too), Unfiled last, unread per folder', () => {
  const feeds = [
    { url: 'b', title: 'Bravo', folder: 'Tech' }, { url: 'a', title: 'Alpha', folder: 'Tech' },
    { url: 'n', title: 'News One', folder: 'News' }, { url: 'u', title: 'Loose', folder: '' },
    { url: 'g', title: 'Ghost', folder: 'Imported' }, // its folder isn't in the list yet
  ];
  const groups = groupFeeds(feeds, ['News', 'Tech', 'Empty'], { a: 3, b: 2, n: 5, u: 1, g: 4 });
  assert.deepEqual(groups.map((g) => [g.name, g.feeds.map((f) => f.title), g.unread, g.unfiled]), [
    ['News', ['News One'], 5, false],
    ['Tech', ['Alpha', 'Bravo'], 5, false],
    ['Empty', [], 0, false],
    ['Imported', ['Ghost'], 4, false],
    [UNFILED, ['Loose'], 1, true],
  ]);
  assert.ok(!groupFeeds([{ url: 'x', folder: 'News' }], ['News']).some((g) => g.unfiled), 'no Unfiled group when nothing is unfiled');
});

async function seed() {
  for (const [url, title, folder] of [['https://n.example/f', 'News One', ''], ['https://t.example/f', 'Tech One', ''], ['https://b.example/f', 'Blog One', '']]) {
    await store.addFeed({ url, title, kind: 'blog', folder });
    await store.saveArticles(url, title, [1, 2].map((i) => ({ id: `${title}-${i}`, title: `${title} story ${i}`, date: NOW - i * DAY, html: '' })));
  }
}

test('create, move, rename, delete: feeds follow, articles are never touched', async () => {
  await as(makeDevice(fakeSyncArea()), async () => {
    await seed();
    assert.equal((await store.addFolder('News')).ok, true);
    assert.equal((await store.addFolder(' tech ')).name, 'tech');
    assert.match((await store.addFolder('NEWS')).message, /already/);
    assert.deepEqual(await store.listFolders(), ['News', 'tech']);

    assert.equal((await store.moveFeed('https://n.example/f', 'News')).ok, true);
    assert.equal((await store.moveFeed('https://t.example/f', 'tech')).ok, true);
    assert.match((await store.moveFeed('https://b.example/f', 'Nope')).message, /no folder called "Nope"/);

    const r = await store.renameFolder('tech', 'Technology');
    assert.deepEqual(r, { ok: true, name: 'Technology', moved: 1 });
    assert.equal((await store.listFeeds()).find((f) => f.title === 'Tech One').folder, 'Technology');
    assert.match((await store.renameFolder('Technology', 'news')).message, /already/);

    assert.deepEqual(await store.deleteFolder('News'), { ok: true, moved: 1 });
    assert.deepEqual(await store.listFolders(), ['Technology']);
    assert.equal((await store.listFeeds()).find((f) => f.title === 'News One').folder, '');
    assert.equal((await store.listArticles({ limit: 100 })).length, 6, 'deleting a folder must not remove articles');
    assert.equal((await store.listFeeds()).length, 3, 'deleting a folder must not remove feeds');
  });
});

test('one folder at a time: folder view and Unfiled view list only their feeds\' articles, newest first', async () => {
  await as(makeDevice(fakeSyncArea()), async () => {
    await seed();
    await store.addFolder('Tech');
    await store.moveFeed('https://t.example/f', 'Tech');
    const tech = await store.listArticles({ folder: 'Tech' });
    assert.deepEqual(tech.map((a) => a.title), ['Tech One story 1', 'Tech One story 2']);
    const loose = await store.listArticles({ unfiled: true });
    assert.deepEqual([...new Set(loose.map((a) => a.source))].sort(), ['Blog One', 'News One']);
    for (let i = 1; i < loose.length; i++) assert.ok(loose[i - 1].sortDate >= loose[i].sortDate);
    assert.equal((await store.listArticles()).length, 6, 'All articles still shows every feed');
  });
});

test('per-folder unread counts follow read marks', async () => {
  await as(makeDevice(fakeSyncArea()), async () => {
    await seed();
    await store.addFolder('Tech');
    await store.moveFeed('https://t.example/f', 'Tech');
    const [first] = await store.listArticles({ folder: 'Tech' });
    await store.setRead(first.id, true);
    const groups = groupFeeds(await store.listFeeds(), await store.listFolders(), await store.unreadCounts());
    assert.deepEqual(groups.map((g) => [g.name, g.unread]), [['Tech', 1], [UNFILED, 4]]);
  });
});

test('folders and moves travel to the other computer', async () => {
  const sync = fakeSyncArea();
  const A = makeDevice(sync), B = makeDevice(sync);
  await as(A, async () => { await seed(); await syncer.pushNow(); });
  const code = await as(A, () => syncer.getPairingCode());
  await as(B, () => syncer.adoptPairingCode(code));
  await as(A, async () => {
    await store.addFolder('Reading');
    await store.moveFeed('https://b.example/f', 'Reading');
    await syncer.pushNow();
  });
  await as(B, () => syncer.pull());
  assert.deepEqual(await as(B, () => store.listFolders()), ['Reading']);
  assert.equal((await as(B, () => store.listFeeds())).find((f) => f.title === 'Blog One').folder, 'Reading');
  await as(B, async () => { await store.renameFolder('Reading', 'Long reads'); await syncer.pushNow(); });
  await as(A, () => syncer.pull());
  assert.deepEqual(await as(A, () => store.listFolders()), ['Long reads']);
  assert.equal((await as(A, () => store.listFeeds())).find((f) => f.title === 'Blog One').folder, 'Long reads');
});

test('typed folder names are tidied when a feed is added or moved', async () => {
  await as(makeDevice(fakeSyncArea()), async () => {
    await store.addFeed({ url: 'https://x.example/f', title: 'X', kind: 'blog', folder: '  Deep   Dives ' });
    assert.equal((await store.listFeeds())[0].folder, 'Deep Dives');
    assert.deepEqual(await store.listFolders(), ['Deep Dives']);
  });
});

test('the reader: folder rows with counts and a labelled show/hide toggle, a manage panel, a move menu', async () => {
  const js = await readFile(new URL('../extension/reader/reader.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../extension/reader/reader.html', import.meta.url), 'utf8');
  assert.match(js, /for \(const g of groupFeeds\(feeds, folders, counts\)\)/);
  assert.match(js, /'aria-expanded': String\(open\), 'aria-controls': listId/);
  assert.match(js, /'aria-label': `\$\{open \? 'Hide' : 'Show'\} the feeds in \$\{g\.name\}`/);
  assert.match(js, /navItem\(g\.name, g\.unread, type,/);
  assert.match(js, /'Manage folders'/);
  assert.match(js, /Its \$\{n\} \$\{n === 1 \? 'feed moves' : 'feeds move'\} to \$\{UNFILED\}\. No feeds or articles are removed\./);
  assert.match(js, /announce\(e\.target\.value \? `Moved to \$\{e\.target\.value\}\.` : `Moved to \$\{UNFILED\}\.`\)/);
  assert.match(html, /<section id="folders-panel" class="panel" aria-labelledby="folders-title" hidden><\/section>/);
});

test('the folders panel puts focus back after create, rename and delete (it redraws itself)', async () => {
  const js = await readFile(new URL('../extension/reader/reader.js', import.meta.url), 'utf8');
  assert.match(js, /await renderFolders\(`Created[^;]*, '#new-folder'\)/);
  assert.match(js, /await renderFolders\(r\.name === name[^;]*`input\[aria-label="New name for \$\{CSS\.escape\(r\.name\)\}"\]`\)/);
  assert.match(js, /await renderFolders\(`Deleted[^;]*, '#new-folder'\)/);
  assert.match(js, /if \(focus\) p\.querySelector\(focus\)\?\.focus\(\);/);
  assert.match(js, /await renderNav\(\); \/\/ the sidebar is redrawn: put focus back on this toggle\s*\[\.\.\.\$\('nav'\)\.querySelectorAll\('button\.disclose'\)\]\.find\(\(b\) => b\.dataset\.disclose === key\)\?\.focus\(\);/);
});
