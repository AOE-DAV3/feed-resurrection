// PLACEHOLDER data for when real snapshots can't be captured (no internet).
// Every title says it is a placeholder, and the demo page shows a notice while this data is in place.
// Replace it with real feeds: npm run snapshots
import { SOURCES, writeSnapshots } from './snapshot-feeds.mjs';

const now = Date.now();
const MIN = 60000, DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');
const rfc822 = (ms) => {
  const d = new Date(ms);
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]}, ${pad(d.getUTCDate())} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]} ${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} GMT`;
};
// ISO with a -05:00 offset, so raw text order differs from time order
const isoOffset = (ms) => {
  const d = new Date(ms - 5 * 3600000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-05:00`;
};

const bbc = Array.from({ length: 20 }, (_, i) => {
  const t = now - (12 + i * 47) * MIN;
  return `<item><title>Placeholder BBC News story ${i + 1}</title><link>https://www.bbc.co.uk/news/placeholder-${i + 1}</link><guid isPermaLink="false">bbc-placeholder-${i + 1}</guid><description>Placeholder text. Run npm run snapshots to capture the real feed.</description><pubDate>${rfc822(t)}</pubDate></item>`;
});
const verge = Array.from({ length: 20 }, (_, i) => {
  const t = now - (30 + i * 55) * MIN;
  return `<entry><title type="html">Placeholder Verge story ${i + 1}</title><link rel="alternate" type="text/html" href="https://www.theverge.com/placeholder-${i + 1}"/><id>verge-placeholder-${i + 1}</id><updated>${isoOffset(t)}</updated><published>${isoOffset(t)}</published><content type="html">&lt;p&gt;Placeholder text. Run npm run snapshots to capture the real feed.&lt;/p&gt;</content></entry>`;
});
const wbw = Array.from({ length: 6 }, (_, i) => {
  const t = now - (40 + i * 70) * DAY;
  return `<item><title>Placeholder Wait But Why post ${i + 1}</title><link>https://waitbutwhy.com/placeholder-${i + 1}</link><guid isPermaLink="false">wbw-placeholder-${i + 1}</guid><description>Placeholder text. Run npm run snapshots to capture the real feed.</description><pubDate>${rfc822(t)}</pubDate></item>`;
});

const xml = {
  bbc: `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>BBC News</title><link>https://www.bbc.co.uk/news</link><description>Placeholder</description>\n${bbc.join('\n')}\n</channel></rss>`,
  verge: `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>The Verge</title><link rel="alternate" href="https://www.theverge.com/"/><id>verge-placeholder</id>\n${verge.join('\n')}\n</feed>`,
  wbw: `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Wait But Why</title><link>https://waitbutwhy.com</link><description>Placeholder</description>\n${wbw.join('\n')}\n</channel></rss>`,
};

const feeds = SOURCES.map((s) => ({ ...s, fetchedAt: now, synthetic: true, xml: xml[s.id] }));
console.log('wrote placeholder snapshots to', await writeSnapshots(feeds, { synthetic: true }));
