// The real-world check of the extension's live Wayback lookup, run where the archive can be reached
// (GitHub Actions): look up AllThingsD's dead feed with the extension's own lookupArchive and real
// network requests, and check its last post comes back as its 31 December 2013 farewell.
// Prints what came back as one JSON line; exits 1 if it doesn't match.
//   node scripts/check-wayback.mjs
import { lookupArchive } from '../extension/lib/cdx.js';

const FEED = 'http://allthingsd.com/feed/';
const WANT = { title: 'You Say Goodbye and We Say Hello', day: '2013-12-31' };

let r;
for (let attempt = 1; attempt <= 3; attempt++) {
  r = await lookupArchive(FEED, { timeoutMs: 45000 });
  if (r.ok || r.reason !== 'unreachable') break;
  await new Promise((done) => setTimeout(done, 15000 * attempt)); // the archive is often slow or busy
}
const top = r.ok ? r.feed.items[0] : null;
const day = top?.date ? new Date(top.date).toISOString().slice(0, 10) : null;
const pass = !!top && top.title === WANT.title && day === WANT.day;
console.log(JSON.stringify({
  feed: FEED, pass, ok: r.ok, message: r.message, capture: r.timestamp, archivedFeedUrl: r.archivedFeedUrl,
  posts: r.ok ? r.feed.items.length : 0, lastPost: top ? { title: top.title, day, link: top.link } : null,
}));
if (!pass) process.exit(1);
