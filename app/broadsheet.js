// "Today's edition": a five-minute read of what's unread, newest first.
// Rule (D6): add unread articles, newest first, while the running total of reading time fits the
// budget. If the newest unread article alone is longer than the budget, the edition is that one
// article, so the edition is never empty while there is something to read. Podcasts have no
// reading time, so they stay in the reader and never go in the edition.

export const BUDGET_MINUTES = 5;

/**
 * articles: [{ id, date, minutes, podcast }]; isRead(id) -> boolean.
 * Returns { items, minutes, caughtUp, onlyPodcasts }:
 *   caughtUp      nothing at all is unread (podcasts included)
 *   onlyPodcasts  the edition is empty only because every unread article is a podcast
 */
export function selectEdition(articles, { isRead = () => false, budget = BUDGET_MINUTES } = {}) {
  const unread = articles.filter((a) => !isRead(a.id));
  const readable = unread.filter((a) => !a.podcast).sort((a, b) => (b.date ?? -Infinity) - (a.date ?? -Infinity));
  const items = [];
  let minutes = 0;
  for (const a of readable) {
    const m = Math.max(1, a.minutes || 0);
    if (!items.length && m > budget) { items.push(a); minutes = m; break; }
    if (minutes + m > budget) break;
    items.push(a);
    minutes += m;
  }
  return { items, minutes, caughtUp: unread.length === 0, onlyPodcasts: !items.length && unread.length > 0 && readable.length === 0 };
}
