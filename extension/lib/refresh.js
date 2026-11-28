import { fetchFeed } from './fetcher.js';
import { listFeeds, updateFeed, saveArticles } from './store.js';

/** Fetch one subscribed feed and save its articles. Never throws; errors are stored on the feed. */
export async function refreshFeed(feed) {
  try {
    const { feed: parsed } = await fetchFeed(feed.url, { timeoutMs: 15000 });
    const title = feed.title || parsed.title || feed.url;
    const added = await saveArticles(feed.url, title, parsed.items);
    await updateFeed(feed.url, { title, lastFetched: Date.now(), lastError: '', siteUrl: parsed.link || feed.siteUrl || '' });
    return { url: feed.url, added };
  } catch (e) {
    await updateFeed(feed.url, { lastError: e.message });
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
