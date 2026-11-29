import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { bootApp, rows } from './dom-stub.js';

test('boot: BBC only, checker first with a score, 20 articles newest first, radar, edition, file controls on; every id exists in index.html', async () => {
  const { byId, app } = await bootApp();
  assert.deepEqual(app.entries.map((e) => e.id), ['bbc']);
  assert.match(byId('check-status').textContent, /^BBC News: scored from the saved copy captured/);
  assert.match(byId('check-result').textContent, /\/100/);
  assert.match(byId('check-result').textContent, /Same feed, judged as something else/);
  const list = byId('reader-list');
  assert.equal(list.children.length, 20);
  assert.match(byId('reader-count').textContent, /^20 articles from 1 feed, newest first\.$/);
  const dates = app.entries[0].articles.map((a) => a.date).sort((a, b) => b - a);
  assert.match(rows(list)[0], new RegExp(app.entries[0].articles.find((a) => a.date === dates[0]).title.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.ok(rows(list).every((r) => /min read · unread$/.test(r)));
  assert.equal(byId('radar-list').children.length, 1);
  assert.match(byId('radar-summary').textContent, /^1 feed: /);
  assert.ok(byId('edition-list').children.length > 0, 'the edition is not empty');
  assert.match(byId('edition-status').textContent, /about \d+ minutes?\.$/);
  assert.equal(byId('export-btn').disabled, false);
  assert.equal(byId('import-btn').disabled, false);
  assert.equal(byId('file-status').textContent, '');
  // static checks on the page itself
  const html = await readFile(new URL('../../app/index.html', import.meta.url), 'utf8');
  const js = await readFile(new URL('../../app/app.js', import.meta.url), 'utf8');
  for (const id of new Set([...js.matchAll(/\$\('([\w-]+)'\)/g)].map((m) => m[1]))) assert.ok(html.includes(`id="${id}"`), `#${id} is missing from index.html`);
  assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,[^"]+"/, 'inline favicon missing, the browser would request /favicon.ico');
  const order = ['checker', 'reader', 'radar', 'broadsheet', 'vault', 'file', 'companion'].map((s) => html.indexOf(`<section id="${s}"`));
  assert.ok(order.every((i, k) => i > 0 && (k === 0 || i > order[k - 1])), 'sections out of order');
  for (const f of await readdir(new URL('../../app/', import.meta.url))) {
    if (!/\.(js|html|css)$/.test(f)) continue;
    const text = await readFile(new URL(`../../app/${f}`, import.meta.url), 'utf8');
    assert.ok(!/duplicate|coming soon|ad detection|read[- ]rate/i.test(text), `app/${f} mentions a cut feature`);
  }
  assert.ok(!/sync between|syncs? your/i.test(html.replace(/syncs between your computers with end-to-end encryption/, '')) && /This web page does not sync\./.test(html), 'the web app must not claim sync');
});
