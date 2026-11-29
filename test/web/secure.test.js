import test from 'node:test';
import assert from 'node:assert/strict';
import { bootApp } from './dom-stub.js';

test('without WebCrypto (plain HTTP), the file controls are off with a plain notice, and the reader still works', async () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value: { getRandomValues: (a) => a }, configurable: true, writable: true });
  try {
    const { byId, app } = await bootApp();
    assert.equal(app.subtleAvailable(), false);
    assert.equal(byId('file-status').textContent, 'This page must be served over HTTPS or localhost for the encrypted file to work. The reader still works — only the encrypted file is off.');
    assert.equal(byId('export-btn').disabled, true);
    assert.equal(byId('import-btn').disabled, true);
    assert.equal(byId('reader-list').children.length, 20);
    assert.match(byId('check-result').textContent, /\/100/);
  } finally {
    Object.defineProperty(globalThis, 'crypto', real);
  }
  assert.ok(globalThis.crypto.subtle, 'crypto restored');
});
