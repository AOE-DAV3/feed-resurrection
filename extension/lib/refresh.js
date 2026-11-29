import { fetchFeed } from '../../core/fetcher.js';
import { listFeeds, updateFeed, saveArticles, latestDate } from './store.js';
import { detectRevival } from './revival.js';
import { scoreAndRecord } from './healthlog.js';

/** Off by default. One toggle in settings turns it on. */
export async function notificationsEnabled() {
  const { notifyRevival } = await chrome.storage.local.get('notifyRevival');
  return notifyRevival === true;
}

async function notifyIfRevived(feed, title, previousLatest, items) {
  try {
    if (!(await notificationsEnabled())) return;
    const hit = detectRevival({ previousLatest, newItems: items, kind: feed.kind || 'blog' });
    if (!hit) return;
    await chrome.notifications.create(`revival:${feed.url}`, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title: `${title} is posting again`,
      message: `${hit.item.title}\nIts first new post in ${hit.silenceDays} days.`,
      silent: true,
    });
  } catch { /* a notification problem must never break a refresh */ }
}

/** Fetch one subscribed feed and save its articles. Never throws; errors are stored on the feed. */
export async function refreshFeed(feed) {
  try {
    const { feed: parsed } = await fetchFeed(feed.url, { timeoutMs: 15000 });
    const title = feed.title || parsed.title || feed.url;
    const previousLatest = await latestDate(feed.url); // read before saving the new items
    const added = await saveArticles(feed.url, title, parsed.items);
    await updateFeed(feed.url, { title, lastFetched: Date.now(), lastError: '', siteUrl: parsed.link || feed.siteUrl || '' });
    if (added) await notifyIfRevived(feed, title, previousLatest, parsed.items);
    await scoreAndRecord({ urls: [feed.url] }).catch(() => {});
    return { url: feed.url, added };
  } catch (e) {
    await updateFeed(feed.url, { lastError: e.message });
    // a feed that can't be fetched still ages: record its score from what is saved
    await scoreAndRecord({ urls: [feed.url] }).catch(() => {});
    return { url: feed.url, added: 0, error: e.message };
  }
}

/** Refresh every feed, a few at a time. */
export async function refreshAll(onProgress) {
  const feeds = await listFeeds();
  let done = 0, added = 0;
  const queue = [...feeds];
  const worker = async () => {
    while (queue.length) {
      const r = await refreshFeed(queue.shift());
      added += r.added;
      onProgress?.(++done, feeds.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return { feeds: feeds.length, added };
}
