import test from 'node:test';
import assert from 'node:assert/strict';
import { bootApp, rows } from './dom-stub.js';
import { plainText } from '../../core/search.js';

const graveOf = (byId, name) => byId('graveyard-list').children.find((li) => li.find('h3')[0].textContent.startsWith(name));

test('resurrected: opening a dead feed shows its 10 archived posts newest first in the existing reader, with their real text', async () => {
  const { byId, app } = await bootApp();
  const fetched = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => { fetched.push(String(u)); throw new Error('no network in this test'); };
  try {
    for (const f of app.graveyard.feeds) {
      await graveOf(byId, f.name).find('button', 'Read its last 10 posts')[0].click();
      assert.equal(byId('reader-filter').value, `wayback:${f.id}`, f.id);
      const list = byId('reader-list').children;
      assert.equal(list.length, 10, f.id);
      assert.deepEqual(list.map((li) => li.find('span')[0].textContent), f.parsed.items.map((it) => it.title), `${f.id}: newest first`);
      assert.ok(list[0].textContent.startsWith(f.lastPostTitle), f.id);
      assert.match(byId('reader-count').textContent, new RegExp(`^10 posts from ${f.name}, brought back from its archive copy of .+, newest first\\.$`));

      await list[0].find('button')[0].click();
      const article = byId('article');
      const body = article.all().find((n) => n.className === 'body');
      const squash = (s) => s.replace(/\s+/g, '');
      const expected = squash(plainText(f.parsed.items[0].html)).slice(0, 40);
      assert.ok(expected.length > 20, `${f.id} has archived text`);
      assert.ok(squash(body.textContent).includes(expected), `${f.id}: "${body.textContent.slice(0, 60)}"`);
      assert.ok(!article.textContent.includes('[object'), f.id);
      assert.equal(article.find('h3')[0].textContent, f.lastPostTitle);
      // the dead site itself is never fetched or linked from the article view
      assert.equal(article.find('button', 'Read full article').length, 0, f.id);
      assert.equal(article.find('a', 'Open original').length, 0, f.id);
    }
    assert.deepEqual(fetched, [], 'opening dead feeds fetched nothing');
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(byId('reader-filter').children.length, 1 + 1 + 5, 'All feeds, BBC, and the five dead feeds');
});

test('resurrected: dead feeds join the reader only; feed health, today\'s edition and the .resurrect file are unchanged', async () => {
  const { byId, app } = await bootApp();
  const before = { radar: rows(byId('radar-list')), edition: rows(byId('edition-list')), file: app.state.exportPayload(app.entries).feeds };
  await graveOf(byId, 'Gawker').find('button', 'Read its last 10 posts')[0].click();
  assert.deepEqual(rows(byId('radar-list')), before.radar);
  assert.deepEqual(rows(byId('edition-list')), before.edition);
  assert.deepEqual(app.state.exportPayload(app.entries).feeds, before.file);
  assert.equal(app.entries.length, 1);
  assert.equal(app.raised.length, 1);
  // "All feeds" shows the live feed's articles first (newer), then the resurrected ones
  const sel = byId('reader-filter');
  sel.value = 'all';
  await sel.fire('change', { target: sel });
  const list = byId('reader-list').children;
  assert.equal(list.length, 20 + 10);
  assert.ok(list.at(-1).textContent.includes('Gawker'));
  // opening the same dead feed again doesn't add it twice
  await graveOf(byId, 'Gawker').find('button', 'Read its last 10 posts')[0].click();
  assert.equal(app.raised.length, 1);
});
