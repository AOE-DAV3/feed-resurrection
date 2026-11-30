import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { longDate, monthYear, deathLine, autopsy, certificate, loadVault, UNDATED } from '../../core/wayback.js';
import { autopsyView, certificateView } from '../../core/graveyardview.js';
import { installDom } from './dom-stub.js';

const vault = loadVault(JSON.parse(await readFile(new URL('../../app/data/vault.json', import.meta.url), 'utf8')));

test('dates: a missing or impossible date shows "undated" instead of crashing', () => {
  for (const bad of [undefined, null, '', 'not a date', NaN, Infinity, 8.64e15 + 1, new Date('x')]) {
    assert.equal(longDate(bad), UNDATED, String(bad));
    assert.equal(monthYear(bad), UNDATED, String(bad));
  }
  assert.equal(UNDATED, 'undated');
  assert.equal(longDate(Date.UTC(2013, 11, 31, 22)), '31 December 2013');
  assert.equal(longDate('2013-12-31T22:00:59.000Z'), '31 December 2013');
  assert.equal(monthYear(1493914869000), 'May 2017');
});

test('dates: a feed with no dates gets a death line, autopsy and certificate that say "undated", and they render', () => {
  installDom();
  const base = vault.feeds.find((f) => f.id === 'awl');
  const parsed = { ...base.parsed, items: base.parsed.items.map((it) => ({ ...it, date: null })) };
  const looked = { ...base, deathYear: undefined, farewellPost: undefined, lastPostDate: undefined, fetchedAt: NaN, parsed, lookedUp: true };
  const withDeath = { ...base, lastPostDate: 'garbage', parsed };
  for (const f of [looked, withDeath]) {
    const line = deathLine(f);
    assert.match(line, /undated/);
    const a = autopsy(f, { now: Date.UTC(2026, 10, 29) });
    const all = a.lines.map((l) => l.text).join(' ');
    assert.match(all, /undated/);
    assert.ok(!/NaN|Invalid/.test(all), all);
    const c = certificate(f);
    assert.ok(c.rows.some(([, v]) => v === UNDATED), JSON.stringify(c.rows));
    assert.ok(!/NaN|Invalid/.test(autopsyView(f).textContent + certificateView(f).textContent));
  }
  assert.match(autopsy(looked).lines.find((l) => l.key === 'health').text, /Its newest post has no date\.$/);
});
