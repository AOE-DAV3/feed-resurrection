import test from 'node:test';
import assert from 'node:assert/strict';
import { bootApp } from './dom-stub.js';
import { encryptWithPassphrase, RESURRECT_FORMAT } from '../../core/crypto.js';
import { PAYLOAD_APP } from '../../app/state.js';

const fileOf = async (payload) => {
  const f = await encryptWithPassphrase('pass phrase 1', payload, { iterations: 1000, format: RESURRECT_FORMAT });
  return { text: async () => JSON.stringify(f) };
};

test('import keeps local read marks and saves when none of the file\'s feeds can load; commits them when one does', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  try {
    const { byId, app } = await bootApp();
    app.state.setRead('mine|1');
    app.state.save({ id: 'mine|2', title: 'Mine', link: 'https://mine.example/2' });
    byId('file-pass').value = 'pass phrase 1';
    const incoming = { app: PAYLOAD_APP, version: 1, read: ['theirs|1'], saved: [{ id: 'theirs|2', title: 'Theirs', link: 'https://t.example/2' }] };
    byId('import-file').files = [await fileOf({ ...incoming, feeds: [{ url: 'https://unreachable.example/feed', name: 'Gone' }] })];
    await byId('import-btn').click();
    assert.equal(byId('file-status').textContent, "None of the file's feeds could be loaded here, so your read marks and saved articles on this page were left as they were.");
    assert.deepEqual(app.state.readIds(), ['mine|1']);
    assert.deepEqual(app.state.saved().map((s) => s.id), ['mine|2']);

    byId('import-file').files = [await fileOf({ ...incoming, feeds: [{ url: 'https://www.theverge.com/rss/index.xml', name: 'The Verge', kind: 'news' }, { url: 'https://unreachable.example/feed', name: 'Gone' }] })];
    await byId('import-btn').click();
    assert.match(byId('file-status').textContent, /^Opened the file: 1 of 2 feeds are on the page, and your read marks and 1 saved articles were restored\. Not loaded: Gone\./);
    assert.ok(app.entries.some((e) => e.id === 'verge'));
    assert.deepEqual(app.state.readIds(), ['theirs|1']);
    assert.deepEqual(app.state.saved().map((s) => s.id), ['theirs|2']);

    byId('file-pass').value = 'wrong phrase';
    await byId('import-btn').click();
    assert.equal(byId('file-status').textContent, 'Wrong passphrase, or the backup file is damaged');
    byId('import-file').files = [{ text: async () => 'not json' }];
    await byId('import-btn').click();
    assert.equal(byId('file-status').textContent, "That isn't a .resurrect file.");
  } finally {
    globalThis.fetch = real;
  }
});
