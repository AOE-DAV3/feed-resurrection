import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { countText, readingMinutes, readingLabel, WORDS_PER_MINUTE } from '../extension/lib/readtime.js';
import { fakeSyncArea, makeDevice, as } from './helpers/fake-chrome.js';
import * as store from '../extension/lib/store.js';

const words = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

test('word counting: punctuation, contractions, hyphens, numbers, other alphabets', () => {
  assert.deepEqual(countText("Don't panic — it's a well-known 3.5% rise, says the U.S. report."), { words: 11, cjk: 0 });
  assert.equal(countText('Привет, как дела? Γειά σου κόσμε.').words, 6);
  assert.equal(countText('안녕하세요 세계 여러분').words, 3, 'Korean is written with spaces: counted as words');
  assert.deepEqual(countText('   ...  —  '), { words: 0, cjk: 0 });
});

test('Chinese and Japanese characters are counted separately', () => {
  assert.deepEqual(countText('今日は良い天気です。'), { words: 0, cjk: 9 });
  assert.equal(countText('中文 text 混合').cjk, 4);
  assert.equal(countText('中文 text 混合').words, 1);
  assert.equal(readingMinutes('字'.repeat(2500)), 5);
});

test('minutes: 230 words a minute, rounded, at least 1 when there is text, 0 when none', () => {
  assert.equal(WORDS_PER_MINUTE, 230);
  assert.equal(readingMinutes(''), 0);
  assert.equal(readingMinutes('   '), 0);
  assert.equal(readingMinutes(words(5)), 1);
  assert.equal(readingMinutes(words(230)), 1);
  assert.equal(readingMinutes(words(920)), 4);
  assert.equal(readingMinutes(words(1000)), 4);
  assert.equal(readingMinutes(words(1050)), 5);
  assert.equal(readingLabel(4), '4 min read');
  assert.equal(readingLabel(0), '');
});

test('each saved article carries its reading time, from its text without the HTML', async () => {
  await as(makeDevice(fakeSyncArea()), async () => {
    await store.addFeed({ url: 'https://r.example/f', title: 'R', kind: 'blog' });
    await store.saveArticles('https://r.example/f', 'R', [
      { id: 'long', title: 'Long', date: Date.now(), html: `<p>${words(920)}</p><script>${words(5000)}</script>` },
      { id: 'none', title: 'Title only', date: Date.now() - 1000, html: '' },
    ]);
    const rows = await store.listArticles();
    assert.equal(rows.find((a) => a.title === 'Long').rt, 4, 'script text must not count');
    assert.equal(rows.find((a) => a.title === 'Title only').rt, 0);
  });
});

test('fetching the full article updates the reading time', async () => {
  await as(makeDevice(fakeSyncArea()), async () => {
    await store.addFeed({ url: 'https://r.example/f', title: 'R', kind: 'blog' });
    await store.saveArticles('https://r.example/f', 'R', [{ id: 'x', title: 'Excerpt', date: Date.now(), html: `<p>${words(40)}</p>` }]);
    const [a] = await store.listArticles();
    assert.equal(a.rt, 1);
    await store.saveFullText(a.id, { html: `<p>${words(1840)}</p>`, from: 'https://r.example/x' });
    assert.equal((await store.listArticles())[0].rt, 8);
  });
});

test('articles saved before reading times existed get them when the database is upgraded', async () => {
  await as(makeDevice(fakeSyncArea()), async () => {
    // a layout-2 database: heads without reading time
    const r = indexedDB.open('feed-resurrection', 2);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('feeds', { keyPath: 'url' });
      d.createObjectStore('articles', { keyPath: 'id' }).createIndex('feed', 'feed');
      d.createObjectStore('meta', { keyPath: 'key' });
      d.createObjectStore('heads', { keyPath: 'id' }).createIndex('feed', 'feed');
      d.createObjectStore('texts', { keyPath: 'id' }).createIndex('feed', 'feed');
    };
    const d = await new Promise((res) => { r.onsuccess = () => res(r.result); });
    const tx = d.transaction(['articles', 'heads', 'meta'], 'readwrite');
    const art = { id: 'old', feed: 'https://r.example/f', source: 'R', title: 'Old one', link: '', date: Date.now(), sortDate: Date.now(), html: `<p>${words(690)}</p>` };
    tx.objectStore('articles').put(art);
    tx.objectStore('heads').put({ id: 'old', feed: art.feed, source: 'R', title: 'Old one', link: '', date: art.date, sortDate: art.sortDate, px: 0 });
    tx.objectStore('meta').put({ key: 'layout', n: 2 });
    await new Promise((res) => { tx.oncomplete = res; });
    d.close();
    assert.equal((await store.listArticles())[0].rt, 3);
  });
});

test('the reader shows "N min read" in the list and the article view, but not for podcasts', async () => {
  const js = await readFile(new URL('../extension/reader/reader.js', import.meta.url), 'utf8');
  assert.match(js, /rt \? el\('span', \{ class: 'rt' \}, rt\) : null/);
  assert.match(js, /readTimeOf\(a, showFull \? page\.html : full\.html\)/);
  assert.match(js, /if \(a\.stub \|\| feedKinds\.get\(a\.feed\) === 'podcast'\) return '';/);
  assert.match(js, /const rt = !a\.stub && !podcast\.has\(a\.feed\) \? readingLabel\(a\.rt \|\| 0\) : '';/);
  assert.match(js, /await refresh\(true\); \/\/ the list row's reading time now counts the full text/);
});
