import test from 'node:test';
import assert from 'node:assert/strict';
import { detectRevival } from '../extension/lib/revival.js';
import { DAY } from '../extension/lib/health.js';
import { fakeSyncArea, makeDevice, as } from './helpers/fake-chrome.js';
import * as store from '../extension/lib/store.js';
import { refreshFeed } from '../extension/lib/refresh.js';

const NOW = Date.UTC(2026, 10, 28, 12);
const post = (id, daysAgo) => ({ id, title: `Post ${id}`, date: NOW - daysAgo * DAY, html: '' });

test('revival rule: a new post after at least the kind\'s dead-line silence', () => {
  const hit = detectRevival({ previousLatest: NOW - 200 * DAY, newItems: [post('new', 0)], kind: 'blog', now: NOW });
  assert.equal(hit.silenceDays, 200);
  assert.equal(hit.item.id, 'new');
  // exactly on the line counts; one day short does not
  assert.ok(detectRevival({ previousLatest: NOW - 180 * DAY, newItems: [post('n', 0)], kind: 'blog', now: NOW }));
  assert.equal(detectRevival({ previousLatest: NOW - 179 * DAY, newItems: [post('n', 0)], kind: 'blog', now: NOW }), null);
});

test('revival rule follows the kind: 10 quiet days revive news but not a blog', () => {
  const args = { previousLatest: NOW - 10 * DAY, newItems: [post('n', 0)], now: NOW };
  assert.ok(detectRevival({ ...args, kind: 'news' }));
  assert.equal(detectRevival({ ...args, kind: 'blog' }), null);
  assert.equal(detectRevival({ ...args, kind: 'newsletter' }), null);
});

test('no notification for: first fetch, no newer post, undated posts, backdated old posts, unknown kind', () => {
  assert.equal(detectRevival({ previousLatest: null, newItems: [post('n', 0)], kind: 'blog', now: NOW }), null);
  assert.equal(detectRevival({ previousLatest: NOW, newItems: [post('old', 5)], kind: 'news', now: NOW }), null);
  assert.equal(detectRevival({ previousLatest: NOW - 300 * DAY, newItems: [{ id: 'u', title: 'u', date: null }], kind: 'blog', now: NOW }), null);
  assert.equal(detectRevival({ previousLatest: NOW - 300 * DAY, newItems: [post('back', 30)], kind: 'blog', now: NOW }), null);
  assert.equal(detectRevival({ previousLatest: NOW - 300 * DAY, newItems: [post('n', 0)], kind: 'zine', now: NOW }), null);
});

// ---- end to end through refreshFeed, with a stubbed network --------------------------------

const FEED = 'https://slow-blog.example/feed.xml';
const rss = (items) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Slow Blog</title><link>https://slow-blog.example/</link>${items
  .map((i) => `<item><title>${i.title}</title><guid>${i.id}</guid><link>https://slow-blog.example/${i.id}</link><pubDate>${new Date(i.date).toUTCString()}</pubDate></item>`)
  .join('')}</channel></rss>`;

function serve(xml) {
  globalThis.fetch = async () => ({ ok: true, status: 200, url: FEED, text: async () => xml });
}

async function setup(device, { enabled }) {
  await as(device, async () => {
    await chrome.storage.local.set({ notifyRevival: enabled });
    await store.addFeed({ url: FEED, title: 'Slow Blog', kind: 'blog' });
    serve(rss([{ id: 'a', title: 'An old post', date: Date.now() - 400 * DAY }]));
    await refreshFeed((await store.listFeeds())[0]); // first fetch: never notifies
  });
}

test('end to end: a long-silent feed posting again raises exactly one quiet notification', async () => {
  const dev = makeDevice(fakeSyncArea());
  await setup(dev, { enabled: true });
  assert.equal(dev.notifications.length, 0, 'the first fetch must not notify');
  await as(dev, async () => {
    serve(rss([{ id: 'b', title: 'We are back', date: Date.now() - 3600000 }, { id: 'a', title: 'An old post', date: Date.now() - 400 * DAY }]));
    const r = await refreshFeed((await store.listFeeds())[0]);
    assert.equal(r.added, 1);
    await refreshFeed((await store.listFeeds())[0]); // same content again: nothing new, no repeat
  });
  assert.equal(dev.notifications.length, 1);
  const n = dev.notifications[0];
  assert.equal(n.title, 'Slow Blog is posting again');
  assert.match(n.message, /We are back/);
  assert.match(n.message, /first new post in 39\d days/);
  assert.equal(n.silent, true);
  assert.match(n.iconUrl, /icons\/icon128\.png$/);
});

test('end to end: off by default, so nothing is shown unless the setting is turned on', async () => {
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    await store.addFeed({ url: FEED, title: 'Slow Blog', kind: 'blog' });
    serve(rss([{ id: 'a', title: 'old', date: Date.now() - 400 * DAY }]));
    await refreshFeed((await store.listFeeds())[0]);
    serve(rss([{ id: 'b', title: 'back', date: Date.now() }, { id: 'a', title: 'old', date: Date.now() - 400 * DAY }]));
    await refreshFeed((await store.listFeeds())[0]);
  });
  assert.equal(dev.notifications.length, 0);
});

test('end to end: an ordinary new post from an active feed does not notify', async () => {
  const dev = makeDevice(fakeSyncArea());
  await as(dev, async () => {
    await chrome.storage.local.set({ notifyRevival: true });
    await store.addFeed({ url: FEED, title: 'Slow Blog', kind: 'blog' });
    serve(rss([{ id: 'a', title: 'last week', date: Date.now() - 7 * DAY }]));
    await refreshFeed((await store.listFeeds())[0]);
    serve(rss([{ id: 'b', title: 'today', date: Date.now() }, { id: 'a', title: 'last week', date: Date.now() - 7 * DAY }]));
    await refreshFeed((await store.listFeeds())[0]);
  });
  assert.equal(dev.notifications.length, 0);
});

test('a broken notification API never breaks a refresh', async () => {
  const dev = makeDevice(fakeSyncArea());
  await setup(dev, { enabled: true });
  await as(dev, async () => {
    chrome.notifications.create = async () => { throw new Error('notifications blocked'); };
    serve(rss([{ id: 'b', title: 'back', date: Date.now() }, { id: 'a', title: 'old', date: Date.now() - 400 * DAY }]));
    const r = await refreshFeed((await store.listFeeds())[0]);
    assert.equal(r.added, 1);
    assert.equal(r.error, undefined);
  });
});
