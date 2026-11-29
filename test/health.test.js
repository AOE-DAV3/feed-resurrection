import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed, parseDate } from '../extension/lib/feed.js';
import { measure, assess, assessAll, countTrackingPixels, DAY, guessKind } from '../extension/lib/health.js';

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);

function feedOf({ lastDaysAgo, count = 5, perDay = 1, html = '' }) {
  const items = [];
  for (let i = 0; i < count; i++) {
    items.push({ title: `t${i}`, date: NOW - lastDaysAgo * DAY - (i * DAY) / perDay, html, id: String(i) });
  }
  return { items };
}

test('quarterly journal: blog, last post 90 days ago, is healthy', () => {
  // four posts a year
  const items = [90, 180, 270, 360].map((d, i) => ({ title: 'x', date: NOW - d * DAY, html: '', id: String(i) }));
  const r = assess(measure({ items }, NOW), 'blog');
  assert.equal(r.score, 90);
  assert.equal(r.verdict, 'healthy');
  assert.equal(r.alive.state, 'quiet');
  assert.equal(r.summary, 'Healthy — no issues detected.');
});

test('news silent 200+ days, tracker-heavy, 47 posts/day scores very low', () => {
  const pixel = '<img src="https://t.example/p.gif" width="1" height="1">'.repeat(5);
  const f = feedOf({ lastDaysAgo: 210, count: 47, perDay: 47, html: pixel });
  const r = assess(measure(f, NOW), 'news');
  assert.ok(r.score <= 20, `score ${r.score}`);
  assert.equal(r.verdict, 'poor');
  // advice order: dead first, then spam
  assert.match(r.advice[0], /hasn't posted in 2\d\d days/);
  assert.match(r.advice[1], /tracking pixels/);
});

test('same dead feed judged as a blog is still alive-ish at 90 days but dead at 200', () => {
  const f = feedOf({ lastDaysAgo: 200, count: 3, perDay: 0.01 });
  assert.equal(assess(measure(f, NOW), 'blog').alive.state, 'dead');
  assert.equal(assess(measure(f, NOW), 'news').alive.state, 'dead');
  const g = feedOf({ lastDaysAgo: 100, count: 3, perDay: 0.01 });
  assert.equal(assess(measure(g, NOW), 'blog').alive.state, 'quiet');
});

test('exact thresholds per kind', () => {
  const at = (d, k) => assess(measure(feedOf({ lastDaysAgo: d, count: 2, perDay: 0.1 }), NOW), k).alive.state;
  assert.equal(at(2, 'news'), 'fresh');
  assert.equal(at(3, 'news'), 'quiet');
  assert.equal(at(7, 'news'), 'dead');
  assert.equal(at(59, 'blog'), 'fresh');
  assert.equal(at(60, 'blog'), 'quiet');
  assert.equal(at(180, 'blog'), 'dead');
  assert.equal(at(21, 'podcast'), 'quiet');
  assert.equal(at(60, 'podcast'), 'dead');
  assert.equal(at(14, 'newsletter'), 'quiet');
  assert.equal(at(45, 'newsletter'), 'dead');
});

test('future-dated latest post reads "today", never negative', () => {
  const f = { items: [{ title: 'a', date: NOW + 3 * 3600000, html: '', id: 'a' }] };
  const m = measure(f, NOW);
  assert.equal(m.days, 0);
  assert.equal(assess(m, 'news').freshness, 'Last post: today');
});

test('volume thresholds differ by kind', () => {
  const f = feedOf({ lastDaysAgo: 0, count: 40, perDay: 8 });
  const m = measure(f, NOW);
  assert.equal(assess(m, 'news').heavy, false);
  assert.equal(assess(m, 'blog').heavy, true);
  assert.equal(assess(m, 'newsletter').heavy, true);
  assert.equal(assess(m, 'podcast').heavy, true);
});

test('spam thresholds: 3 for news, 2 for others', () => {
  const html = '<img src="a.gif" width="1" height="1">'.repeat(3);
  const m = measure(feedOf({ lastDaysAgo: 0, count: 3, perDay: 1, html }), NOW);
  assert.equal(assess(m, 'news').spammy, false);
  assert.equal(assess(m, 'blog').spammy, true);
});

test('tracking pixel detection', () => {
  assert.equal(countTrackingPixels('<img src="/hero.jpg" width="600">'), 0);
  assert.equal(countTrackingPixels('<img width="1" height="1" src="x">'), 1);
  assert.equal(countTrackingPixels('<img src="https://feeds.feedburner.com/~r/x/~4/abc">'), 1);
  assert.equal(countTrackingPixels("<img style='width:0px' src=x>"), 1);
  assert.equal(countTrackingPixels('<img src="/railway.jpg">'), 0);
});

test('four-kind assessment comes from one measurement', () => {
  const r = assessAll(feedOf({ lastDaysAgo: 0, count: 10, perDay: 4 }), NOW);
  assert.deepEqual(Object.keys(r.byKind), ['news', 'blog', 'podcast', 'newsletter']);
  assert.equal(r.byKind.news.score, 100);
  assert.equal(r.byKind.podcast.score, 85);
});

test('no "not enough data" state: single post, no dates, empty feed all get a verdict', () => {
  for (const f of [{ items: [{ title: 'a', date: NOW, html: '' }] }, { items: [{ title: 'a', date: null, html: '' }] }, { items: [] }]) {
    const r = assess(measure(f, NOW), 'blog');
    assert.equal(typeof r.score, 'number');
    assert.ok(r.summary.length > 0);
  }
});

test('guessKind', () => {
  assert.equal(guessKind('https://foo.substack.com/feed', { items: [] }), 'newsletter');
  assert.equal(guessKind('https://feeds.bbci.co.uk/news/rss.xml', { items: [] }), 'news');
  assert.equal(guessKind('https://example.com/feed', { isPodcast: true, items: [] }), 'podcast');
  assert.equal(guessKind('https://waitbutwhy.com/feed', { items: [] }), 'blog');
});

test('date parsing: RFC 822, zones, ISO, junk', () => {
  assert.equal(parseDate('Mon, 02 Jan 2006 15:04:05 GMT'), Date.UTC(2006, 0, 2, 15, 4, 5));
  assert.equal(parseDate('Mon, 02 Jan 2006 15:04:05 -0500'), Date.UTC(2006, 0, 2, 20, 4, 5));
  assert.equal(parseDate('Mon, 02 Jan 2006 15:04:05 EST'), Date.UTC(2006, 0, 2, 20, 4, 5));
  assert.equal(parseDate('2006-01-02T15:04:05Z'), Date.UTC(2006, 0, 2, 15, 4, 5));
  assert.equal(parseDate('2006-01-02T15:04:05+02:00'), Date.UTC(2006, 0, 2, 13, 4, 5));
  assert.equal(parseDate('banana'), null);
  assert.equal(parseDate(''), null);
  assert.equal(parseDate('12'), null);
});

test('parseFeed: RSS, Atom, RDF', () => {
  const rss = `<?xml version="1.0"?><rss version="2.0" xmlns:content="x"><channel><title>R</title><link>https://r.example/</link>
   <item><title><![CDATA[A &amp; B]]></title><link>/a</link><guid>g1</guid><pubDate>Tue, 03 Mar 2026 10:00:00 GMT</pubDate><description>&lt;p&gt;hi&lt;/p&gt;</description></item></channel></rss>`;
  const f = parseFeed(rss, 'https://r.example/feed');
  assert.equal(f.title, 'R');
  assert.equal(f.items[0].title, 'A &amp; B'); // CDATA is literal
  assert.equal(f.items[0].link, 'https://r.example/a');
  assert.equal(f.items[0].html, '<p>hi</p>');

  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><entry><title>E</title><id>i1</id>
   <link rel="alternate" href="https://a.example/e"/><updated>2026-03-03T10:00:00+01:00</updated><content type="html">&lt;b&gt;x&lt;/b&gt;</content></entry></feed>`;
  const a = parseFeed(atom);
  assert.equal(a.items[0].link, 'https://a.example/e');
  assert.equal(a.items[0].date, Date.UTC(2026, 2, 3, 9, 0, 0));
  assert.equal(a.items[0].html, '<b>x</b>');

  const rdf = `<rdf:RDF xmlns:rdf="r" xmlns:dc="d"><channel><title>D</title></channel><item><title>I</title><link>https://d.example/i</link><dc:date>2026-01-01T00:00:00Z</dc:date></item></rdf:RDF>`;
  assert.equal(parseFeed(rdf).items[0].date, Date.UTC(2026, 0, 1));

  assert.throws(() => parseFeed('<html><body>no</body></html>'), /Not a feed/);

  // entity names that exist on Object.prototype must not resolve to prototype members
  const proto = parseFeed('<rss><channel><title>a &constructor; &toString; &__proto__; b</title></channel></rss>');
  assert.equal(proto.title, 'a &constructor; &toString; &__proto__; b');
});

test('merging by parsed date sorts across formats (raw text would not)', () => {
  const items = [
    { d: parseDate('Tue, 03 Mar 2026 10:00:00 GMT'), n: 'rfc-early' },
    { d: parseDate('2026-03-03T11:00:00Z'), n: 'iso-later' },
    { d: parseDate('Tue, 03 Mar 2026 05:30:00 -0500'), n: 'rfc-offset-1030utc' },
  ];
  items.sort((a, b) => b.d - a.d);
  assert.deepEqual(items.map((i) => i.n), ['iso-later', 'rfc-offset-1030utc', 'rfc-early']);
});
