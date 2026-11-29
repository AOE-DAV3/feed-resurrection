// Checks every starter-directory feed from a machine with internet access (GitHub Actions):
// fetch it, parse it as a feed, check the title is the publisher we expect, and that it posts.
// Also tries full-text extraction on two real article pages per feed, as a real-world check of
// the "Read full article" feature. Prints one JSON line per feed; exits 1 if any feed fails.
//   node scripts/check-directory.mjs [--candidates]   (default: the published directory)
import { parseFeed } from '../extension/lib/feed.js';
import { assessAll, KIND_LABELS } from '../extension/lib/health.js';
import { extractArticle, explainExtraction } from '../extension/lib/readable.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const useCandidates = process.argv.includes('--candidates');
const list = useCandidates ? (await import('./directory-candidates.mjs')).CANDIDATES : (await import('../extension/lib/directory.js')).DIRECTORY.flatMap((t) => t.feeds.map((f) => ({ ...f, topic: t.topic })));

async function get(url, accept) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: accept }, redirect: 'follow', signal: ctl.signal });
    return { status: res.status, url: res.url, type: res.headers.get('content-type') || '', text: res.ok ? await res.text() : '' };
  } finally {
    clearTimeout(timer);
  }
}

async function check(c) {
  const out = { topic: c.topic, name: c.name, url: c.url };
  try {
    const r = await get(c.url, 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5');
    out.status = r.status;
    if (r.status !== 200) return { ...out, ok: false, why: `HTTP ${r.status}` };
    if (r.url !== c.url) out.redirectedTo = r.url;
    const feed = parseFeed(r.text, r.url);
    out.title = feed.title;
    out.items = feed.items.length;
    if (!feed.items.length) return { ...out, ok: false, why: 'no items' };
    if (c.expect && !(c.expect instanceof RegExp ? c.expect : new RegExp(c.expect, 'i')).test(feed.title)) return { ...out, ok: false, why: `unexpected title "${feed.title}"` };
    const all = assessAll(feed, Date.now());
    const h = all.byKind[c.kind];
    out.lastPostDaysAgo = all.measure.days;
    out.health = `${h.score} as ${KIND_LABELS[c.kind]}: ${h.summary}`;
    if (h.alive.state === 'dead') return { ...out, ok: false, why: `dead as ${c.kind}: last post ${all.measure.days} days ago` };
    // real-world check of full-text extraction (informational: never fails a feed)
    out.fullText = [];
    for (const it of feed.items.filter((i) => i.link).slice(0, 2)) {
      try {
        const p = await get(it.link, 'text/html, application/xhtml+xml;q=0.9, */*;q=0.1');
        if (p.status !== 200) { out.fullText.push({ link: it.link, ok: false, why: `HTTP ${p.status}` }); continue; }
        const x = extractArticle(p.text, { baseUrl: p.url, excerpt: it.html, title: it.title });
        const entry = x.ok ? { link: it.link, ok: true, same: !!x.same, chars: x.text.length, start: x.text.slice(0, 70) } : { link: it.link, ok: false, why: x.reason };
        entry.debug = explainExtraction(p.text, { excerpt: it.html, find: x.ok ? x.text.slice(0, 24).trim() : '' }); // what was chosen, and where the text starts
        out.fullText.push(entry);
      } catch (e) {
        out.fullText.push({ link: it.link, ok: false, why: e.name === 'AbortError' ? 'timeout' : e.message });
      }
    }
    return { ...out, ok: true };
  } catch (e) {
    return { ...out, ok: false, why: e.name === 'AbortError' ? 'timeout after 20 s' : e.message };
  }
}

const results = [];
const queue = [...list];
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) results.push(await check(queue.shift())); }));
results.sort((a, b) => list.findIndex((x) => x.url === a.url) - list.findIndex((x) => x.url === b.url));
for (const r of results) console.log('FEEDCHECK ' + JSON.stringify(r));
const bad = results.filter((r) => !r.ok);
const ft = results.flatMap((r) => r.fullText || []);
console.log(`SUMMARY feeds ok ${results.length - bad.length}/${results.length}; full text ok ${ft.filter((x) => x.ok).length}/${ft.length} pages (${ft.filter((x) => x.ok && x.same).length} already full in the feed)`);
if (bad.length) process.exit(1);
