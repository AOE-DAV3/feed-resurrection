// Instant Feed Health. Pure functions: a parsed feed in, a verdict out.
// Judges exactly three things: is it alive, is it spammy, is it readable.

export const DAY = 86400000;
export const KINDS = ['news', 'blog', 'podcast', 'newsletter'];
export const KIND_LABELS = { news: 'News', blog: 'Blog', podcast: 'Podcast', newsletter: 'Newsletter' };

// quiet/dead are days since the last post. pixels is the max tracking pixels
// per article before a feed counts as spammy. perDay is the max posts per day.
export const RULES = {
  news: { quiet: 3, dead: 7, pixels: 3, perDay: 50 },
  blog: { quiet: 60, dead: 180, pixels: 2, perDay: 5 },
  podcast: { quiet: 21, dead: 60, pixels: 2, perDay: 3 },
  newsletter: { quiet: 14, dead: 45, pixels: 2, perDay: 7 },
};

// Dead costs the most, then spam, then volume. Quiet is a small nudge, not a fault.
export const PENALTY = { dead: 60, quiet: 10, spam: 25, volume: 15 };

const TRACKER_SRC = /(pixel|beacon|tracker|tracking|open\.gif|\/b\.gif|analytics|stats\.wp\.com|doubleclick|feedburner\.com\/~|\/~\/i\/|googleadservices|facebook\.com\/tr)/i;

function attr(tag, name) {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? m[1] ?? m[2] ?? m[3] ?? '' : null;
}

function tinyDimension(tag) {
  for (const name of ['width', 'height']) {
    const v = attr(tag, name);
    if (v !== null && /^\s*[01]\s*(px)?\s*$/.test(v)) return true;
  }
  const style = attr(tag, 'style') || '';
  return /(?:width|height)\s*:\s*[01]\s*px/i.test(style);
}

/** Count tracking pixels in a piece of article HTML: 0/1px images, or images from known tracker patterns. */
export function countTrackingPixels(html) {
  if (!html) return 0;
  let n = 0;
  const imgs = String(html).match(/<img\b[^>]*>/gi) || [];
  for (const tag of imgs) {
    const src = attr(tag, 'src') || '';
    if (tinyDimension(tag) || TRACKER_SRC.test(src)) n++;
  }
  return n;
}

/** Facts about a feed, independent of kind. `now` is explicit so snapshots can be judged as of capture time. */
export function measure(feed, now = Date.now()) {
  const items = feed.items || [];
  const dates = items.map((i) => i.date).filter((d) => typeof d === 'number');
  const latest = dates.length ? Math.max(...dates) : null;
  const oldest = dates.length ? Math.min(...dates) : null;
  // A latest post slightly in the future counts as today, never as negative days.
  const days = latest === null ? null : Math.max(0, Math.floor((now - latest) / DAY));
  // Posts per day. N posts spread over a span have N-1 gaps between them, so a feed posting exactly
  // 50 a day reads as 50, not 50.03. Bursts inside a single day count every post in that day.
  const span = latest === null ? null : (latest - oldest) / DAY;
  const rawPerDay = dates.length >= 2 ? (span >= 1 ? (dates.length - 1) / span : dates.length) : dates.length === 1 ? 1 / 30 : null;
  // round off floating-point noise so a rate of exactly 50 compares as 50
  const perDay = rawPerDay === null ? null : Math.round(rawPerDay * 1000) / 1000;
  // stored articles carry a precomputed count (px); freshly parsed ones are counted here
  const pixels = items.reduce((sum, i) => sum + (typeof i.px === 'number' ? i.px : countTrackingPixels(i.html)), 0);
  return {
    count: items.length,
    latest,
    days,
    perDay,
    pixels,
    pixelsPerArticle: items.length ? pixels / items.length : 0,
  };
}

export function freshnessLine(days, count) {
  if (!count) return 'No posts in this feed.';
  if (days === null) return "This feed doesn't date its posts, so freshness can't be judged.";
  if (days === 0) return 'Last post: today';
  return `Last post: ${days} ${days === 1 ? 'day' : 'days'} ago`;
}

const round1 = (n) => Math.round(n * 10) / 10;

/** Judge a measured feed as one kind. */
export function assess(m, kind) {
  const rule = RULES[kind];
  if (!rule) throw new Error(`Unknown kind: ${kind}`);

  let alive;
  if (!m.count) alive = { state: 'dead', days: null };
  else if (m.days === null) alive = { state: 'unknown', days: null };
  else if (m.days >= rule.dead) alive = { state: 'dead', days: m.days };
  else if (m.days >= rule.quiet) alive = { state: 'quiet', days: m.days };
  else alive = { state: 'fresh', days: m.days };

  const spammy = m.count > 0 && m.pixelsPerArticle > rule.pixels;
  const heavy = m.perDay !== null && m.perDay > rule.perDay;

  let score = 100;
  if (alive.state === 'dead') score -= PENALTY.dead;
  else if (alive.state === 'quiet') score -= PENALTY.quiet;
  if (spammy) score -= PENALTY.spam;
  if (heavy) score -= PENALTY.volume;
  score = Math.max(0, score);

  // Advice order: dead, spam, volume.
  const advice = [];
  if (alive.state === 'dead') {
    advice.push(
      alive.days === null
        ? 'This feed has no posts. Consider unsubscribing.'
        : `This feed hasn't posted in ${alive.days} ${alive.days === 1 ? 'day' : 'days'}. Consider unsubscribing.`
    );
  }
  if (spammy) {
    advice.push(
      `Its articles carry about ${round1(m.pixelsPerArticle)} tracking pixels each. Consider whether it is worth following.`
    );
  }
  if (heavy) {
    advice.push(
      `It posts about ${Math.round(m.perDay)} times a day, more than anyone can keep up with. Consider moving it to a folder you skim.`
    );
  }

  const verdict = score >= 80 ? 'healthy' : score >= 50 ? 'mixed' : 'poor';
  return {
    kind,
    score,
    verdict,
    alive,
    spammy,
    heavy,
    freshness: freshnessLine(m.days, m.count),
    advice,
    summary: advice.length ? advice.join(' ') : 'Healthy — no issues detected.',
  };
}

/** Score one feed as every kind from the same fetch. */
export function assessAll(feed, now = Date.now()) {
  const m = measure(feed, now);
  const byKind = {};
  for (const k of KINDS) byKind[k] = assess(m, k);
  return { measure: m, byKind };
}

const NEWS_HOSTS = /(bbci?\.|cnn\.|nytimes|reuters|theguardian|apnews|npr\.org|washingtonpost|bloomberg|theverge|techcrunch|arstechnica|wired\.com|aljazeera|news)/i;
const NEWSLETTER_HOSTS = /(substack\.com|beehiiv|buttondown|mailchi|revue|ghost\.io|convertkit)/i;

/** A sensible default for the kind picker. The user can always change it. */
export function guessKind(url, feed, now = Date.now()) {
  const host = String(url || '');
  if (NEWSLETTER_HOSTS.test(host)) return 'newsletter';
  const items = (feed && feed.items) || [];
  const audio = items.filter((i) => i.enclosure && /audio|mpeg|mp3|m4a/i.test(i.enclosure.type + i.enclosure.url)).length;
  if (feed && (feed.isPodcast || (items.length && audio / items.length >= 0.5))) return 'podcast';
  if (NEWS_HOSTS.test(host)) return 'news';
  if (feed) {
    const m = measure(feed, now);
    if (m.perDay !== null && m.perDay >= 10) return 'news';
  }
  return 'blog';
}
