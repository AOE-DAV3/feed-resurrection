import test from 'node:test';
import assert from 'node:assert/strict';
import { normaliseUrl, explainStatus, fetchFeed } from '../../core/fetcher.js';

test('addresses are refused in plain words before any request', () => {
  assert.throws(() => normaliseUrl(''), /Paste a feed or site address first/);
  assert.throws(() => normaliseUrl('two words'), /has spaces in it/);
  assert.throws(() => normaliseUrl('ftp://x.example/f'), /Only web addresses/);
  assert.throws(() => normaliseUrl('javascript:alert(1)'), /Only web addresses/);
  assert.throws(() => normaliseUrl('localfeed'), /full site name/);
  assert.equal(normaliseUrl('example.com/feed'), 'https://example.com/feed');
});

test('HTTP failures are explained in words', () => {
  assert.match(explainStatus(404), /^Nothing was found at that address/);
  assert.match(explainStatus(403), /refused to share this feed/);
  assert.match(explainStatus(403, 'page'), /refused to share this page/);
  assert.match(explainStatus(429), /too many requests/);
  assert.match(explainStatus(503), /having problems right now/);
});

test('network failures: unreachable, 404, slow and oversized each say why', async () => {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    await assert.rejects(() => fetchFeed('https://gone.example/feed'), /Couldn't reach that site/);
    globalThis.fetch = async (url) => ({ ok: false, status: 404, url, headers: { get: () => null }, text: async () => '' });
    await assert.rejects(() => fetchFeed('https://x.example/missing'), /Nothing was found/);
    globalThis.fetch = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    await assert.rejects(() => fetchFeed('https://slow.example/feed', { timeoutMs: 40 }), /took longer than 1 second/);
    globalThis.fetch = async (url) => ({ ok: true, status: 200, url, headers: { get: () => 'application/rss+xml' }, text: async () => 'x'.repeat(9 * 1024 * 1024) });
    await assert.rejects(() => fetchFeed('https://huge.example/feed'), /larger than 8 MB/);
  } finally {
    globalThis.fetch = real;
  }
});
