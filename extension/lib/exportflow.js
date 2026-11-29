// One-click OPML export, shared by the reader and the settings page.
import { listFeeds } from './store.js';
import { exportOpml, opmlFileName } from '../../core/opml.js';
import { downloadText } from './download.js';

/** Download every subscribed feed as an OPML file. Returns a plain-words result for a status line. */
export async function exportSubscriptions(now = Date.now()) {
  const feeds = await listFeeds();
  if (!feeds.length) return { count: 0, message: 'You have no feeds to export yet.' };
  const name = opmlFileName(now);
  downloadText(name, exportOpml(feeds, { now }), 'text/x-opml');
  return { count: feeds.length, name, message: `Saved ${feeds.length} ${feeds.length === 1 ? 'feed' : 'feeds'} to ${name}. Any reader that imports OPML can use it.` };
}
