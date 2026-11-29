import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptWithPassphrase, decryptWithPassphrase, RESURRECT_FORMAT, BACKUP_FORMAT, sealJson, openJson, generateKeyBytes } from '../../core/crypto.js';

const FAST = { iterations: 1000, format: RESURRECT_FORMAT };
const payload = { app: 'feed-resurrection-web', version: 1, feeds: [{ url: 'https://private.example/feed', name: 'Private', kind: 'blog' }], read: ['bbc|1'], saved: [{ id: 'bbc|2', title: 'Kept', link: 'https://private.example/2' }] };

test('.resurrect round trip: feeds, read marks and saved articles come back; nothing readable in the file', async () => {
  const file = await encryptWithPassphrase('correct horse battery', payload, FAST);
  assert.equal(file.format, 'feed-resurrection-resurrect');
  assert.ok(!JSON.stringify(file).includes('private.example'));
  assert.deepEqual(await decryptWithPassphrase('correct horse battery', file, { format: RESURRECT_FORMAT }), payload);
});

test('a wrong passphrase is refused in plain words', async () => {
  const file = await encryptWithPassphrase('correct horse battery', payload, FAST);
  await assert.rejects(() => decryptWithPassphrase('wrong one', file, { format: RESURRECT_FORMAT }), /^Error: Wrong passphrase, or the backup file is damaged$/);
});

test('a backup will not open as a .resurrect file, nor the other way round; old backups still open', async () => {
  const backup = await encryptWithPassphrase('pass phrase', payload, 1000);
  const resurrect = await encryptWithPassphrase('pass phrase', payload, FAST);
  assert.equal(backup.format, BACKUP_FORMAT);
  await assert.rejects(() => decryptWithPassphrase('pass phrase', backup, { format: RESURRECT_FORMAT }), /This is not a \.resurrect file from Feed Resurrection/);
  await assert.rejects(() => decryptWithPassphrase('pass phrase', resurrect), /This is not a Feed Resurrection backup file/);
  assert.deepEqual(await decryptWithPassphrase('pass phrase', backup), payload);
});

test('the device-key path still round-trips (sealJson / openJson)', async () => {
  const key = generateKeyBytes();
  const blob = await sealJson(key, payload);
  assert.deepEqual(await openJson(key, blob), payload);
  await assert.rejects(() => openJson(generateKeyBytes(), blob));
});

test('a damaged file says damaged, not "wrong passphrase"; a good file with a wrong passphrase still says wrong passphrase', async () => {
  const good = await encryptWithPassphrase('pass phrase', payload, FAST);
  const damaged = /^Error: This file is damaged and can't be opened\. Try downloading it again, or use a fresh export\.$/;
  const opts = { format: RESURRECT_FORMAT };
  await assert.rejects(() => decryptWithPassphrase('pass phrase', { ...good, data: '%%not base64%%' }, opts), damaged);
  await assert.rejects(() => decryptWithPassphrase('pass phrase', { ...good, data: good.data.slice(0, 16) }, opts), damaged);
  const noSalt = { ...good };
  delete noSalt.salt;
  await assert.rejects(() => decryptWithPassphrase('pass phrase', noSalt, opts), damaged);
  await assert.rejects(() => decryptWithPassphrase('pass phrase', { ...good, iterations: 1.5 }, opts), damaged);
  await assert.rejects(() => decryptWithPassphrase('pass phrase', { ...good, iterations: '1000' }, opts), damaged);
  await assert.rejects(() => decryptWithPassphrase('other phrase', good, opts), /Wrong passphrase/);
});

test('options object and the old positional forms both work; omitted options default to a backup', async () => {
  const a = await encryptWithPassphrase('pass phrase', payload, { iterations: 1000, format: RESURRECT_FORMAT });
  assert.equal(a.iterations, 1000);
  assert.deepEqual(await decryptWithPassphrase('pass phrase', a, RESURRECT_FORMAT), payload, 'positional format string');
  const b = await encryptWithPassphrase('pass phrase', payload, 1000);
  assert.deepEqual([b.format, b.iterations], [BACKUP_FORMAT, 1000], 'positional iteration count');
  const c = await encryptWithPassphrase('pass phrase', payload, { iterations: 1000 });
  assert.equal(c.format, BACKUP_FORMAT);
  assert.deepEqual(await decryptWithPassphrase('pass phrase', c, {}), payload);
});
