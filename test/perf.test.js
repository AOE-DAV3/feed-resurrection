import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { measure, DAY } from '../extension/lib/health.js';

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

// Timings were measured in Chromium (see WRITEUP-KIRO.md). These tests lock in the structure that
// made them fast, so a later change can't quietly bring back "read every article on every key press".

test('no list, count, score or search path reads the full articles store', async () => {
  const js = await read('extension/lib/store.js');
  const body = (name) => {
    const at = js.indexOf(`export async function ${name}(`);
    assert.ok(at > -1, name);
    return js.slice(at, js.indexOf('\n}\n', at));
  };
  for (const fn of ['listArticles', 'searchArticles', 'unreadCounts', 'articlesByFeed', 'latestDate']) {
    assert.ok(!/objectStore\('articles'\)\.getAll\(\)/.test(body(fn)), `${fn} reads every article's HTML`);
  }
  assert.match(body('listArticles'), /getHeads\(\)/);
  assert.match(body('unreadCounts'), /getHeads\(\)/);
  assert.match(body('getArticle'), /objectStore\('articles'\)\.get\(id\)/);
});

test('search text is read one feed at a time (no single long task) and warmed when the reader is idle', async () => {
  const js = await read('extension/lib/store.js');
  const getTexts = js.slice(js.indexOf('async function getTexts('), js.indexOf('export async function warmSearch('));
  assert.match(getTexts, /for \(const f of feeds\)[\s\S]*index\('feed'\)\.getAll\(f\)/);
  assert.ok(!/objectStore\('texts'\)\.getAll\(\)/.test(getTexts));
  const reader = await read('extension/reader/reader.js');
  assert.match(reader, /requestIdleCallback[\s\S]{0,80}warmSearch\(\)/);
});

test('caches are checked against a generation number that every article write bumps', async () => {
  const js = await read('extension/lib/store.js');
  for (const fn of ['saveArticles', 'upgradeSearchIndex']) {
    const at = js.indexOf(`export async function ${fn}(`);
    assert.match(js.slice(at, js.indexOf('\n}\n', at)), /bumpGen\(tx\)/, `${fn} must bump the generation`);
  }
  assert.match(js.slice(js.indexOf('async function deleteFeedArticles('), js.indexOf('export async function addFolder(')), /bumpGen\(tx\)/);
  assert.match(js, /if \(headCache && headCache\.gen === gen\) return headCache;/);
});

test('the reader loads one article body at a time, and a newer key press always wins', async () => {
  const js = await read('extension/reader/reader.js');
  const open = js.slice(js.indexOf('async function open('), js.indexOf('async function refresh('));
  assert.match(open, /const token = \+\+openToken;/);
  assert.match(open, /await getArticle\(a\.id\)/);
  assert.match(open, /if \(token !== openToken\) return;/);
});

test('long lists are paged: 500 rows at a time, a "Show older" button, and j/Down past the end loads more', async () => {
  const js = await read('extension/reader/reader.js');
  const html = await read('extension/reader/reader.html');
  const css = await read('extension/reader/reader.css');
  assert.match(js, /const PAGE = 500;/);
  assert.match(js, /listArticles\(\{ \.\.\.opts, limit: listLimit \+ 1 \}\)/);
  assert.match(js, /selected === articles\.length - 1 && hasMore\) go\(\(\) => showMore\(\)/);
  assert.match(js, /e\.key === 'ArrowDown' && cur === articles\.length - 1 && hasMore/);
  assert.match(html, /<button id="more" type="button" hidden>Show older articles<\/button>/);
  assert.match(css, /#list li \{ content-visibility: auto; contain-intrinsic-size: auto 62px; \}/);
  assert.match(await read('extension/lib/store.js'), /const KEEP_PER_FEED = 1000;/);
});

test('scoring uses the stored tracking-pixel count when there is no HTML', () => {
  const now = Date.UTC(2026, 10, 28);
  const m = measure({ items: [{ date: now - DAY, px: 4 }, { date: now - 2 * DAY, px: 2 }] }, now);
  assert.equal(m.pixels, 6);
  assert.equal(m.pixelsPerArticle, 3);
  // freshly parsed items (no px) are still counted from their HTML
  assert.equal(measure({ items: [{ date: now, html: '<img src="a" width="1" height="1">' }] }, now).pixels, 1);
});

test('the article list is never blank while loading: it says what is happening until the first draw', async () => {
  const html = await read('extension/reader/reader.html');
  assert.match(html, /<ul id="list"[^>]*><li class="empty" role="status">Loading your saved articles…<\/li><\/ul>/);
});
