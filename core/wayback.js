// Dead feeds brought back from the Wayback Machine: the bundled vault, and the plain facts about each
// feed. Shared by the web app and the extension. Nothing in this file talks to the network.
import { parseFeed } from './feed.js';

const long = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const month = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const toMs = (d) => (typeof d === 'number' ? d : Date.parse(d));

/** "31 December 2013". Dates are shown in UTC, so a post's day is the same everywhere. */
export const longDate = (d) => long.format(new Date(toMs(d)));
/** "May 2017". */
export const monthYear = (d) => month.format(new Date(toMs(d)));

/**
 * The bundled vault (app/data/vault.json) -> { capturedAt, source, feeds }. Each feed keeps the vault's
 * fields (without the raw XML) plus `parsed`, the archived feed read by the same parser live feeds use,
 * with its items newest first. Throws if the vault isn't usable, so a broken file is never shown as empty.
 */
export function loadVault(vault) {
  if (!vault || !Array.isArray(vault.feeds) || !vault.feeds.length) throw new Error('The vault has no feeds in it.');
  const feeds = vault.feeds.map((f) => {
    if (!f || typeof f.xml !== 'string' || !f.id || !f.url) throw new Error('A feed in the vault is missing its archived copy.');
    const parsed = parseFeed(f.xml, f.url);
    if (!parsed.items.length) throw new Error(`The archived copy of ${f.name || f.url} has no posts in it.`);
    parsed.items = [...parsed.items].sort((a, b) => (b.date ?? -Infinity) - (a.date ?? -Infinity));
    const meta = { ...f };
    delete meta.xml;
    return { ...meta, parsed };
  });
  return { capturedAt: vault.capturedAt, source: vault.source, feeds };
}

/** One line for a list of dead feeds: when it died and its last post. */
export function deathLine(f) {
  const post = `"${f.lastPostTitle}", ${longDate(f.lastPostDate)}`;
  if (!f.deathYear) return `Last post in the archive copy: ${post}.`;
  if (new Date(toMs(f.lastPostDate)).getUTCFullYear() !== f.deathYear) return `Died ${f.deathYear}. Newest post in the archived feed: ${post}.`;
  return `Died ${f.deathYear}. Last post: ${post}.`;
}
