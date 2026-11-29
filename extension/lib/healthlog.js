// Records each feed's daily health score on this computer, so the dashboard can show a feed's
// score dropping as it goes quiet. Local only: the history is never synced.
import { listFeeds, updateFeed, articlesByFeed } from './store.js';
import { feedHealth, recordPoint } from './dashboard.js';

/** Score the given feeds (default: all) as of `now` and store today's point. Returns the rows. */
export async function scoreAndRecord({ urls = null, now = Date.now() } = {}) {
  const [feeds, byFeed] = await Promise.all([listFeeds(), articlesByFeed()]);
  const rows = [];
  for (const feed of feeds) {
    if (urls && !urls.includes(feed.url)) continue;
    const row = feedHealth(feed, byFeed.get(feed.url) || [], now);
    if (row.state === 'scored') {
      const history = recordPoint(feed.health?.history, now, row.result.score);
      await updateFeed(feed.url, { health: { history } });
      row.feed = { ...feed, health: { history } };
    }
    rows.push(row);
  }
  return rows;
}
