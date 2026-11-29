import test from 'node:test';
import assert from 'node:assert/strict';
import { assessAll, guessKind, DAY } from '../../core/health.js';
import { parseFeed } from '../../core/feed.js';
import { SNAPSHOTS } from '../../app/data/snapshots.js';

const snap = (id) => SNAPSHOTS.feeds.find((s) => s.id === id);

test('the bundled BBC capture scores as news, as of its capture time, with a plain-words summary', () => {
  const s = snap('bbc');
  const all = assessAll(parseFeed(s.xml, s.url), s.fetchedAt);
  const r = all.byKind.news;
  assert.equal(typeof r.score, 'number');
  assert.ok(r.score >= 0 && r.score <= 100);
  assert.ok(['healthy', 'mixed', 'poor'].includes(r.verdict));
  assert.ok(r.summary.length > 10);
  assert.match(r.freshness, /^Last post: (today|\d+ days? ago)$/);
});

test('the kind picker re-scores the same fetch: a burst of 20 posts in a day is fine for news, too much for a blog', () => {
  const now = Date.UTC(2026, 10, 29, 12);
  const burst = { items: Array.from({ length: 20 }, (_, i) => ({ date: now - i * 3600000, html: '' })) };
  const all = assessAll(burst, now);
  assert.equal(all.byKind.news.score, 100);
  assert.equal(all.byKind.blog.score, 85);
  assert.equal(all.byKind.blog.heavy, true);
  assert.match(all.byKind.blog.summary, /posts about \d+ times a day/);
});

test('an undated feed gets an honest freshness line, not a made-up age', () => {
  const all = assessAll(parseFeed('<rss><channel><title>T</title><item><title>a</title></item><item><title>b</title></item></channel></rss>'), Date.now());
  assert.match(all.byKind.blog.freshness, /doesn't date its posts/);
  assert.equal(typeof all.byKind.blog.score, 'number');
  void DAY;
});

test('the kind picker\'s default guess for the bundled feeds: BBC and The Verge are news, Wait But Why a blog', () => {
  for (const [id, want] of [['bbc', 'news'], ['verge', 'news'], ['wbw', 'blog']]) {
    const s = snap(id);
    assert.equal(guessKind(s.url, parseFeed(s.xml, s.url), s.fetchedAt), want, s.name);
  }
});
