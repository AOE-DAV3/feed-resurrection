import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { RULES, PENALTY, assessAll, measure, assess, DAY } from '../../core/health.js';
import { parseFeed } from '../../core/feed.js';
import { SNAPSHOTS } from '../../app/data/snapshots.js';

const CORE = ['xml', 'feed', 'health', 'fetcher', 'crypto', 'sanitize', 'dom', 'html', 'readable', 'search', 'readtime', 'folders', 'opml', 'sync', 'healthview'];

test('all 15 core modules import, and each extension/lib file is a one-line shim to the same module (no forks)', async () => {
  for (const m of CORE) {
    const core = await import(`../../core/${m}.js`);
    const shim = await import(`../../extension/lib/${m}.js`);
    assert.ok(Object.keys(core).length > 0, `${m} exports nothing`);
    assert.deepEqual(Object.keys(shim).sort(), Object.keys(core).sort(), `${m}: shim exports differ`);
    for (const k of Object.keys(core)) assert.equal(shim[k], core[k], `${m}.${k} is a different copy`);
    const src = await readFile(new URL(`../../extension/lib/${m}.js`, import.meta.url), 'utf8');
    assert.equal(src, `export * from '../../core/${m}.js';\n`, `${m}: extension/lib must hold only the shim`);
  }
});

test('health RULES are exactly the brief\'s lines', () => {
  assert.deepEqual(RULES, {
    news: { quiet: 3, dead: 7, pixels: 3, perDay: 50 },
    blog: { quiet: 60, dead: 180, pixels: 2, perDay: 5 },
    podcast: { quiet: 21, dead: 60, pixels: 2, perDay: 3 },
    newsletter: { quiet: 14, dead: 45, pixels: 2, perDay: 7 },
  });
});

test('PENALTY is exact: dead costs most, then spam, then volume', () => {
  assert.deepEqual(PENALTY, { dead: 60, quiet: 10, spam: 25, volume: 15 });
});

test('a quarterly journal (blog, last post 90 days ago) is healthy at 90; a dead, spammy, flooding news feed scores 20 or less', () => {
  const now = Date.UTC(2026, 10, 29);
  const journal = assessAll({ items: [90, 180, 270, 360].map((d) => ({ date: now - d * DAY, html: '' })) }, now).byKind.blog;
  assert.equal(journal.score, 90);
  assert.equal(journal.verdict, 'healthy');
  assert.equal(journal.alive.state, 'quiet');
  const pixel = '<img src="https://t.example/p.gif" width="1" height="1">'.repeat(5);
  const flood = { items: Array.from({ length: 47 }, (_, i) => ({ date: now - 210 * DAY - (i * DAY) / 47, html: pixel })) };
  const r = assess(measure(flood, now), 'news');
  assert.ok(r.score <= 20, `scored ${r.score}`);
  assert.match(r.advice[0], /hasn't posted in 2\d\d days/);
});

test('the bundled real captures parse (RSS and Atom): BBC 20, Verge 10, Wait But Why 10, every item with title, link and date', () => {
  assert.equal(SNAPSHOTS.synthetic, false);
  const want = { bbc: 20, verge: 10, wbw: 10 };
  assert.deepEqual(SNAPSHOTS.feeds.map((s) => s.id), ['bbc', 'verge', 'wbw']);
  for (const s of SNAPSHOTS.feeds) {
    assert.equal(s.synthetic, false, `${s.name} is placeholder data`);
    const f = parseFeed(s.xml, s.url);
    assert.equal(f.items.length, want[s.id], s.name);
    for (const it of f.items) {
      assert.ok(it.title && it.title !== '(untitled)', `${s.name}: untitled item`);
      assert.match(it.link, /^https:\/\//, `${s.name}: ${it.title}`);
      assert.equal(typeof it.date, 'number', `${s.name}: undated item ${it.title}`);
    }
  }
  assert.equal(parseFeed(SNAPSHOTS.feeds[1].xml).format, 'atom');
  assert.equal(parseFeed(SNAPSHOTS.feeds[0].xml).format, 'rss');
});
