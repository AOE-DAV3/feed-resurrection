import test from 'node:test';
import assert from 'node:assert/strict';
import { selectEdition, BUDGET_MINUTES } from '../../app/broadsheet.js';

const NOW = Date.UTC(2026, 10, 29, 12);
const art = (id, ageMin, minutes, podcast = false) => ({ id, date: NOW - ageMin * 60000, minutes, podcast });
const none = () => false;

test('the budget is five minutes and the running total never goes over it', () => {
  assert.equal(BUDGET_MINUTES, 5);
  const ed = selectEdition([art('a', 1, 2), art('b', 2, 2), art('c', 3, 2), art('d', 4, 1)], { isRead: none });
  assert.deepEqual(ed.items.map((a) => a.id), ['a', 'b']);
  assert.equal(ed.minutes, 4);
  assert.ok(ed.minutes <= 5);
});

test('newest first, whatever order the articles come in', () => {
  const ed = selectEdition([art('old', 90, 1), art('new', 1, 1), art('mid', 30, 1)], { isRead: none });
  assert.deepEqual(ed.items.map((a) => a.id), ['new', 'mid', 'old']);
});

test('nothing unread: an empty edition that is "caught up"', () => {
  const ed = selectEdition([art('a', 1, 2), art('b', 2, 2)], { isRead: () => true });
  assert.deepEqual(ed, { items: [], minutes: 0, caughtUp: true, onlyPodcasts: false });
  assert.equal(selectEdition([], {}).caughtUp, true);
});

test('podcasts never go in the edition; read articles are skipped', () => {
  const ed = selectEdition([art('pod', 1, 0, true), art('read', 2, 1), art('ok', 3, 1)], { isRead: (id) => id === 'read' });
  assert.deepEqual(ed.items.map((a) => a.id), ['ok']);
});

test('when the newest unread article alone is longer than five minutes, the edition is that one article', () => {
  const ed = selectEdition([art('long', 1, 12), art('short', 5, 1)], { isRead: none });
  assert.deepEqual(ed.items.map((a) => a.id), ['long']);
  assert.equal(ed.minutes, 12);
  assert.equal(ed.caughtUp, false);
});

test('only podcasts unread: not "caught up", and flagged as podcast-only', () => {
  const ed = selectEdition([art('p1', 1, 0, true), art('p2', 2, 0, true), art('done', 3, 2)], { isRead: (id) => id === 'done' });
  assert.equal(ed.items.length, 0);
  assert.equal(ed.caughtUp, false);
  assert.equal(ed.onlyPodcasts, true);
});

test('mixed unread (podcasts and articles): a normal edition, not podcast-only', () => {
  const ed = selectEdition([art('p1', 1, 0, true), art('a', 2, 3)], { isRead: none });
  assert.deepEqual(ed.items.map((a) => a.id), ['a']);
  assert.equal(ed.onlyPodcasts, false);
  assert.equal(ed.caughtUp, false);
});
