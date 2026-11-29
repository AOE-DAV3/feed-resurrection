import test from 'node:test';
import assert from 'node:assert/strict';
import { feedHealth, recordPoint, trend, sortRows, summaryLine, dayNumber, HISTORY_DAYS } from '../extension/lib/dashboard.js';
import { DAY } from '../extension/lib/health.js';
import { fakeSyncArea, makeDevice, as } from './helpers/fake-chrome.js';
import * as store from '../extension/lib/store.js';
import { scoreAndRecord } from '../extension/lib/healthlog.js';
import { refreshFeed } from '../extension/lib/refresh.js';

const NOW = Date.UTC(2026, 10, 28, 12);
const posts = (...daysAgo) => daysAgo.map((d) => ({ date: NOW - d * DAY, html: '' }));
const fetched = (o = {}) => ({ url: 'https://x.example/feed', title: 'X', kind: 'blog', lastFetched: NOW, lastError: '', ...o });

test('each feed is judged as the kind the user chose, with the plain-words reason', () => {
  const f = feedHealth(fetched({ kind: 'blog' }), posts(90, 180, 270), NOW);
  assert.equal(f.state, 'scored');
  assert.equal(f.result.score, 90);
  assert.equal(f.result.verdict, 'healthy');
  assert.equal(f.result.summary, 'Healthy — no issues detected.');
  const n = feedHealth(fetched({ kind: 'news' }), posts(90, 180, 270), NOW);
  assert.equal(n.result.score, 40);
  assert.match(n.result.summary, /hasn't posted in 90 days\. Consider unsubscribing\./);
});

test('a feed never fetched, or failing with nothing saved, is not given a made-up score', () => {
  const w = feedHealth(fetched({ lastFetched: 0 }), [], NOW);
  assert.equal(w.state, 'waiting');
  assert.match(w.message, /Not fetched yet/);
  const e = feedHealth(fetched({ lastError: 'Nothing was found at that address (the site said 404).' }), [], NOW);
  assert.equal(e.state, 'error');
  assert.match(e.message, /Couldn't fetch it: Nothing was found/);
  // fetched fine but genuinely empty: that is a real verdict
  assert.equal(feedHealth(fetched(), [], NOW).result.alive.state, 'dead');
});

test('history: one point per day, newest last, capped, old points dropped', () => {
  let h = [];
  h = recordPoint(h, NOW, 100);
  h = recordPoint(h, NOW + 3600000, 95); // same day: replaces
  assert.deepEqual(h, [[dayNumber(NOW), 95]]);
  for (let d = 1; d <= 80; d++) h = recordPoint(h, NOW + d * DAY, 100 - d);
  assert.ok(h.length <= HISTORY_DAYS);
  assert.equal(h.at(-1)[0], dayNumber(NOW + 80 * DAY));
  for (let i = 1; i < h.length; i++) assert.ok(h[i][0] > h[i - 1][0]);
});

test('trend in plain words: down, up, no change, first time', () => {
  const day = dayNumber(NOW);
  assert.equal(trend([], 90, NOW).direction, 'new');
  assert.match(trend([], 90, NOW).text, /First score recorded today/);
  const down = trend([[day - 20, 100], [day - 5, 90]], 40, NOW);
  assert.equal(down.direction, 'down');
  assert.equal(down.delta, -60);
  assert.match(down.text, /^Down 60 points since 8 Nov \(was 100\)\.$/);
  assert.match(trend([[day - 3, 75]], 100, NOW).text, /^Up 25 points since 25 Nov/);
  assert.match(trend([[day - 3, 90]], 90, NOW).text, /^No change since/);
  assert.match(trend([[day - 3, 91]], 90, NOW).text, /^Down 1 point since/);
  // points older than 30 days, and today's own point, are not the baseline
  assert.equal(trend([[day - 45, 10], [day, 90]], 90, NOW).direction, 'new');
});

test('a blog going quiet shows its score dropping day by day, through the real store', async () => {
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    const url = 'https://quiet.example/feed';
    await store.addFeed({ url, title: 'Quiet Blog', kind: 'blog' });
    await store.updateFeed(url, { lastFetched: NOW });
    // last post 170 days ago: quiet now, and it crosses the blog's 180-day dead line during the test
    await store.saveArticles(url, 'Quiet Blog', [{ id: 'last', title: 'Last post', date: NOW - 170 * DAY, html: '' }, { id: 'prev', title: 'Prev', date: NOW - 200 * DAY, html: '' }]);
    const seen = [];
    for (const later of [0, 5, 10, 20]) {
      const [row] = await scoreAndRecord({ now: NOW + later * DAY });
      seen.push([row.result.score, row.result.alive.state, row.result.alive.days]);
    }
    assert.deepEqual(seen, [[90, 'quiet', 170], [90, 'quiet', 175], [40, 'dead', 180], [40, 'dead', 190]]);
    const feed = (await store.listFeeds())[0];
    assert.equal(feed.health.history.length, 4);
    const t = trend(feed.health.history, 40, NOW + 20 * DAY);
    assert.equal(t.direction, 'down');
    assert.match(t.text, /^Down 50 points since 28 Nov \(was 90\)\.$/);
  });
});

test('every refresh records the day\'s score, including a refresh that fails', async () => {
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    const url = 'https://r.example/feed';
    globalThis.fetch = async (u) => ({ ok: true, status: 200, url: u, text: async () => `<rss><channel><title>R</title><item><title>a</title><guid>a</guid><pubDate>${new Date(Date.now() - DAY).toUTCString()}</pubDate></item></channel></rss>` });
    await store.addFeed({ url, title: 'R', kind: 'news' });
    await refreshFeed((await store.listFeeds())[0]);
    let f = (await store.listFeeds())[0];
    assert.deepEqual(f.health.history, [[dayNumber(Date.now()), 100]]);
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    await refreshFeed(f);
    f = (await store.listFeeds())[0];
    assert.equal(f.health.history.length, 1, 'same day: still one point');
    assert.match(f.lastError, /Couldn't reach/);
  });
});

test('the score history stays on this computer: it never reaches the sync store', async () => {
  const sync = fakeSyncArea();
  const dev = makeDevice(sync);
  await as(dev, async () => {
    const { pushNow, readSync } = { ...(await import('../extension/lib/syncer.js')), ...(await import('../extension/lib/sync.js')) };
    await store.addFeed({ url: 'https://h.example/feed', title: 'H', kind: 'blog' });
    await store.updateFeed('https://h.example/feed', { lastFetched: NOW, health: { history: [[1, 2]] } });
    await pushNow();
    const { ensureKey } = await import('../extension/lib/syncer.js');
    const remote = await readSync(sync, await ensureKey());
    assert.deepEqual(Object.keys(remote.feeds[0]).sort(), ['folder', 'kind', 'title', 'url']);
  });
});

test('sorting: worst first (unscored last, errors first), longest silent, name; summary line', () => {
  const mk = (title, state, score, days, verdict) => ({ feed: { title, url: title }, state, result: state === 'scored' ? { score, verdict } : undefined, measure: { days } });
  const rows = [mk('B', 'scored', 90, 70, 'healthy'), mk('A', 'scored', 40, 200, 'poor'), mk('C', 'waiting'), mk('D', 'error'), mk('E', 'scored', 75, 4, 'mixed')];
  assert.deepEqual(sortRows(rows, 'worst').map((r) => r.feed.title), ['D', 'A', 'E', 'B', 'C']);
  assert.deepEqual(sortRows(rows, 'quiet').map((r) => r.feed.title).slice(0, 3), ['A', 'B', 'E']);
  assert.deepEqual(sortRows(rows, 'name').map((r) => r.feed.title), ['A', 'B', 'C', 'D', 'E']);
  assert.equal(summaryLine(rows), '5 feeds: 1 healthy, 1 mixed, 1 poor, 2 not scored yet.');
  assert.equal(summaryLine([]), 'No feeds yet.');
  assert.equal(summaryLine([rows[0]]), '1 feed: 1 healthy.');
});

test('the dashboard page explains the rules from the scorer itself, and labels every control', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../extension/dashboard/dashboard.html', import.meta.url), 'utf8');
  const js = await readFile(new URL('../extension/dashboard/dashboard.js', import.meta.url), 'utf8');
  assert.match(js, /RULES\[k\]\.quiet/);
  assert.match(js, /PENALTY\.dead/);
  assert.match(html, /<th scope="col">Score<\/th>/);
  assert.match(js, /'aria-label': `What is \$\{name\}\?`/);
  assert.match(js, /'aria-label': `Unsubscribe from \$\{name\}`/);
  assert.match(html, /weak signal/);
});

test('on narrow screens each card still says what its values are', async () => {
  const { readFile } = await import('node:fs/promises');
  const js = await readFile(new URL('../extension/dashboard/dashboard.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../extension/dashboard/dashboard.css', import.meta.url), 'utf8');
  assert.match(js, /'data-label': 'Last post'/);
  assert.match(js, /'data-label': 'Kind'/);
  assert.match(css, /td\[data-label\]::before \{ content: attr\(data-label\)/);
});
