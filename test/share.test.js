import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { copyText, canShare, shareLink } from '../extension/lib/share.js';

test('copy: writes exactly the link; refusal and missing clipboard are explained in words', async () => {
  let got = null;
  assert.deepEqual(await copyText('https://a.example/x', { writeText: async (t) => { got = t; } }), { ok: true });
  assert.equal(got, 'https://a.example/x');
  assert.deepEqual(await copyText('x', { writeText: async () => { throw new DOMException('denied', 'NotAllowedError'); } }), { ok: false, message: 'The browser blocked copying.' });
  assert.match((await copyText('x', undefined)).message, /won't let the page copy/);
  assert.match((await copyText('x', {})).message, /won't let the page copy/);
});

test('share sheet: offered only where the browser has one', () => {
  assert.equal(canShare({}), false);
  assert.equal(canShare({ share: async () => {} }), true);
  assert.equal(canShare({ share: async () => {}, canShare: () => false }), false);
  assert.equal(canShare({ share: async () => {}, canShare: () => { throw new Error('x'); } }), false);
  assert.equal(canShare(undefined), false);
});

test('share sheet: passes title and link; closing it is not an error; refusal is explained', async () => {
  let sent = null;
  assert.deepEqual(await shareLink({ title: 'T', url: 'https://a.example/' }, { share: async (d) => { sent = d; } }), { ok: true });
  assert.deepEqual(sent, { title: 'T', url: 'https://a.example/' });
  assert.deepEqual(await shareLink({ url: 'u' }, { share: async () => { throw new DOMException('closed', 'AbortError'); } }), { ok: false, cancelled: true });
  assert.match((await shareLink({ url: 'u' }, { share: async () => { throw new DOMException('no', 'NotAllowedError'); } })).message, /couldn't open the share sheet/);
  assert.match((await shareLink({ url: 'u' }, {})).message, /doesn't have a share sheet/);
});

test('the reader: Copy link with a visible "Link copied", Share… only where supported, c as the shortcut, a fallback', async () => {
  const js = await readFile(new URL('../extension/reader/reader.js', import.meta.url), 'utf8');
  assert.match(js, /a\.link \? el\('button', \{ type: 'button', id: 'copy-link', title: 'Keyboard: c', dataset: \{ action: 'copy' \}, onclick: \(\) => copyLink\(i\) \}, 'Copy link'\) : null/);
  assert.match(js, /a\.link && canShare\(\) \? el\('button', \{ type: 'button', dataset: \{ action: 'share' \}, onclick: \(\) => shareArticle\(i\) \}, 'Share…'\) : null/);
  assert.match(js, /el\('div', \{ id: 'share-status', class: 'share-status', role: 'status' \}\)/);
  assert.match(js, /box\.textContent = 'Link copied';\s*if \(btn\) btn\.textContent = 'Link copied';/);
  assert.match(js, /press Ctrl\+C \(or Cmd\+C on a Mac\) to copy it/);
  assert.match(js, /if \(r\.ok \|\| r\.cancelled\) return; \/\/ closing the share sheet is a normal choice, not an error/);
  assert.match(js, /case 'c': if \(articles\[selected\]\?\.link\) go\(\(\) => copyLink\(selected\)\)/);
  // only the link goes out: the share button never sends the article's text
  assert.ok(!/share\(\{[^}]*text:/.test(js));
});
