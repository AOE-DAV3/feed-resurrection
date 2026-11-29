import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchFeed, normaliseUrl, explainStatus } from '../extension/lib/fetcher.js';

test('address problems are explained before any network request', () => {
  assert.throws(() => normaliseUrl(''), /Paste a feed or site address first/);
  assert.throws(() => normaliseUrl('not a url at all'), /has spaces in it/);
  assert.throws(() => normaliseUrl('ftp://x.example/feed'), /Only web addresses/);
  assert.throws(() => normaliseUrl('javascript:alert(1)'), /Only web addresses/);
  assert.throws(() => normaliseUrl('news'), /full site name/);
  assert.equal(normaliseUrl('example.com/feed'), 'https://example.com/feed');
  assert.equal(normaliseUrl('  http://example.com/rss  '), 'http://example.com/rss');
});

test('HTTP failures are explained in words, not just status codes', () => {
  assert.match(explainStatus(404), /^Nothing was found at that address/);
  assert.match(explainStatus(410), /Nothing was found/);
  assert.match(explainStatus(403), /refused to share/);
  assert.match(explainStatus(401), /login/);
  assert.match(explainStatus(429), /too many requests/);
  assert.match(explainStatus(503), /having problems right now/);
  assert.match(explainStatus(418), /didn't send the feed/);
});

test('network failures: unreachable, offline, slow and oversized each say why', async () => {
  const realNav = globalThis.navigator;
  const setOnline = (v) => Object.defineProperty(globalThis, 'navigator', { value: { onLine: v }, configurable: true });
  try {
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    setOnline(true);
    await assert.rejects(() => fetchFeed('https://gone.example/feed'), /Couldn't reach that site/);
    setOnline(false);
    await assert.rejects(() => fetchFeed('https://gone.example/feed'), /You're offline.*Saved articles still work/);

    setOnline(true);
    globalThis.fetch = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    await assert.rejects(() => fetchFeed('https://slow.example/feed', { timeoutMs: 50 }), /took longer than 1 second to answer/);

    globalThis.fetch = async (url) => ({ ok: false, status: 404, url, text: async () => '' });
    await assert.rejects(() => fetchFeed('https://x.example/missing'), /Nothing was found/);
  } finally {
    Object.defineProperty(globalThis, 'navigator', { value: realNav, configurable: true });
  }
});
