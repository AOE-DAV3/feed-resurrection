import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { bootApp } from './dom-stub.js';
import { plainText } from '../../core/search.js';

// Regression: sanitizeHtml returns a DocumentFragment. Assigning it to innerHTML shows the literal
// text "[object DocumentFragment]" in a real browser; it must be appended. Both article bodies are checked.
test('opening an article shows its real text, for the feed version and the full article, never "[object DocumentFragment]"', async () => {
  const real = globalThis.fetch;
  const para = (i) => `<p>Paragraph ${i} of the full story on the publisher's own page, long enough to read like a real article, with commas.</p>`;
  const page = `<html><head><title>Full story</title></head><body><nav><a href="/">Home</a></nav><article>${[1, 2, 3, 4].map(para).join('')}</article></body></html>`;
  globalThis.fetch = async (url) => ({ ok: true, status: 200, url, headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'text/html' : null) }, text: async () => page });
  try {
    const { byId, app } = await bootApp();
    const first = byId('reader-list').children[0];
    await first.find('button')[0].click();
    const article = byId('article');
    const body = () => article.all().find((n) => n.className === 'body');
    const a = app.entries[0].articles.find((x) => first.textContent.startsWith(x.title));
    const expected = plainText(a.html).slice(0, 30);
    assert.ok(expected.length > 10, 'the BBC item has feed text to show');
    assert.ok(body().textContent.includes(expected), `feed version shows: "${body().textContent.slice(0, 60)}"`);
    assert.ok(!article.textContent.includes('[object'), 'the feed version printed an object instead of the article');

    await article.find('button', 'Read full article')[0].click();
    assert.match(article.textContent, /Full article, cleaned of navigation and clutter\./);
    assert.ok(body().textContent.includes('Paragraph 4 of the full story'), `full article shows: "${body().textContent.slice(0, 60)}"`);
    assert.ok(!body().textContent.includes('Home'), 'navigation was kept');
    assert.ok(!article.textContent.includes('[object'), 'the full article printed an object instead of the article');

    const js = await readFile(new URL('../../app/app.js', import.meta.url), 'utf8');
    assert.ok(!/innerHTML/.test(js), 'app.js must append sanitised fragments, never assign innerHTML');
  } finally {
    globalThis.fetch = real;
  }
});
