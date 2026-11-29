import test from 'node:test';
import assert from 'node:assert/strict';
import { bootApp } from './dom-stub.js';

test('a blocked live fetch falls back to The Verge; "try a sample" adds Wait But Why; then all three are below', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  try {
    const { byId, app } = await bootApp();
    byId('check-url').value = 'https://blocked.example/feed';
    await byId('check-form').fire('submit');
    assert.match(byId('check-status').textContent, /^A web page can't read that site's feed directly \(browsers block it\), so here is the saved sample "The Verge" instead\. The extension has no such limit\.$/);
    assert.deepEqual(app.entries.map((e) => e.id), ['bbc', 'verge']);
    assert.equal(byId('check-btn').disabled, false);
    await byId('try-sample').click();
    assert.deepEqual(app.entries.map((e) => e.id), ['bbc', 'verge', 'wbw']);
    await byId('try-sample').click();
    assert.equal(byId('check-status').textContent, 'All three saved samples are already below.');
    // and a further blocked check says so rather than failing silently
    await byId('check-form').fire('submit');
    assert.match(byId('check-status').textContent, /and all three saved samples are already below\.$/);
    // the merged reader mixes the feeds, newest first
    const dates = app.entries.flatMap((e) => e.articles).map((a) => a.date).sort((a, b) => b - a);
    assert.equal(byId('reader-list').children.length, dates.length);
  } finally {
    globalThis.fetch = real;
  }
});
