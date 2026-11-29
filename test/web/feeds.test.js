import test from 'node:test';
import assert from 'node:assert/strict';
import { bootApp } from './dom-stub.js';

const fake = (i) => ({ id: `https://f${i}.example/feed`, name: `Feed ${i}`, url: `https://f${i}.example/feed`, parsed: { items: [{ id: `x${i}`, title: `Post ${i}`, link: `https://f${i}.example/1`, date: Date.now() - i * 60000, html: '<p>words here</p>' }] }, asOf: Date.now(), origin: 'live' });

test('twelve feeds at most: the 13th is refused in words, Remove frees a slot, and a new feed fits again', async () => {
  const { byId, app } = await bootApp();
  for (let i = 1; i <= 11; i++) assert.ok(app.addEntry(fake(i), 'blog'), `feed ${i}`);
  assert.equal(app.entries.length, app.MAX_FEEDS);
  assert.equal(app.addEntry(fake(13), 'blog'), null);
  byId('check-url').value = 'https://www.theverge.com/rss/index.xml';
  await byId('check-form').fire('submit');
  assert.match(byId('check-status').textContent, /^That's 12 feeds, the most this page shows at once\. Remove one under Feed health to add another\.$/);
  // Remove from the radar card
  const card = byId('radar-list').children.find((li) => li.textContent.includes('Feed 3'));
  const remove = card.find('button', 'Remove')[0];
  assert.equal(remove.getAttribute('aria-label'), 'Remove Feed 3');
  await remove.click();
  assert.equal(app.entries.length, 11);
  assert.ok(!app.entries.some((e) => e.name === 'Feed 3'));
  assert.match(byId('check-status').textContent, /^Removed Feed 3\.$/);
  assert.ok(app.addEntry(fake(13), 'blog'));
  assert.equal(app.removeEntry('no-such-feed'), false);
  assert.equal(app.entries.length, 12);
});
