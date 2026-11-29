import test from 'node:test';
import assert from 'node:assert/strict';
import { bootApp } from './dom-stub.js';

test('vault: a saved javascript: link is never opened (a note says why); a saved https link opens in a new tab', async () => {
  const { byId, app, opened } = await bootApp();
  app.state.save({ id: 'elsewhere|1', title: 'Good link', link: 'https://good.example/post', source: 'Elsewhere' });
  app.state.save({ id: 'elsewhere|2', title: 'Bad link', link: 'javascript:alert(1)', source: 'Elsewhere' });
  app.renderAll();
  const item = (t) => byId('vault-list').children.find((li) => li.textContent.includes(t));
  await item('Bad link').find('button', 'Open')[0].click();
  assert.deepEqual(opened, []);
  assert.equal(byId('vault-status').textContent, "That saved link isn't a web address, so it wasn't opened.");
  await item('Good link').find('button', 'Open')[0].click();
  assert.deepEqual(opened, [['https://good.example/post', '_blank', 'noopener']]);
  assert.equal(byId('vault-status').textContent, '');
  await item('Good link').find('button', 'Remove')[0].click();
  assert.deepEqual(app.state.saved().map((s) => s.id), ['elsewhere|2']);
});
