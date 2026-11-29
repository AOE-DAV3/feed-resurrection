import { RULES, DAY } from '../../core/health.js';

/**
 * Has a feed just come back to life? True when its newest new post arrives after a silence at least
 * as long as the "dead" line for its kind (News 7 days, Blog 180, Podcast 60, Newsletter 45),
 * and that post is itself recent. A feed's first fetch never counts: there is nothing to compare to.
 */
export function detectRevival({ previousLatest, newItems, kind, now = Date.now() }) {
  if (typeof previousLatest !== 'number') return null;
  const rule = RULES[kind];
  if (!rule) return null;
  const fresh = newItems
    .filter((i) => typeof i.date === 'number' && i.date > previousLatest)
    .sort((a, b) => b.date - a.date);
  const newest = fresh[0];
  if (!newest) return null;
  const silenceDays = Math.floor((newest.date - previousLatest) / DAY);
  if (silenceDays < rule.dead) return null;
  if (now - newest.date > 7 * DAY) return null; // an old backdated post is not "coming back"
  return { item: newest, silenceDays };
}
