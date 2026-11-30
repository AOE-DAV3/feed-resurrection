import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { bootApp } from './dom-stub.js';
import { loadVault, autopsy } from '../../core/wayback.js';
import { assessAll } from '../../core/health.js';

const vault = loadVault(JSON.parse(await readFile(new URL('../../app/data/vault.json', import.meta.url), 'utf8')));
const feed = (id) => vault.feeds.find((f) => f.id === id);
const NOW = Date.UTC(2026, 10, 29, 12);
const text = (f, now = NOW) => autopsy(f, { now }).lines.map((l) => l.text).join(' ');
const fact = (f, key) => autopsy(f, { now: NOW }).lines.find((l) => l.key === key)?.text;

test('autopsy: every dead feed shows what it was, its death year, its last post and how long it has been dead, worked out from today', () => {
  const expect = {
    allthingsd: [2013, 'You Say Goodbye and We Say Hello', '31 December 2013', 13],
    gawker: [2016, 'How Things Work', '22 August 2016', 10],
    toast: [2016, 'Go On, Get Out Of Here', '1 July 2016', 10],
    awl: [2018, 'New York City, January 30, 2018', '31 January 2018', 8],
    hairpin: [2018, 'When Do Seasonal Allergies End', '4 May 2017', 8],
  };
  for (const [id, [year, title, date, years]] of Object.entries(expect)) {
    const f = feed(id);
    assert.equal(fact(f, 'what'), `${f.name} was a blog.`);
    assert.equal(fact(f, 'died'), `It died in ${year}.`);
    assert.equal(fact(f, 'dead-for'), `It has been dead for ${years} years.`);
    assert.ok(fact(f, 'last-post').includes(`"${title}"`) && fact(f, 'last-post').includes(date), `${id}: ${fact(f, 'last-post')}`);
    if (id !== 'hairpin') assert.equal(fact(f, 'farewell'), undefined, `${id} has no farewell post in the vault`);
  }
  assert.equal(fact(feed('allthingsd'), 'last-post'), 'Its last post was "You Say Goodbye and We Say Hello", on 31 December 2013. It stopped posting after that.');
  // not hard-coded: a later today gives a longer death
  assert.equal(autopsy(feed('allthingsd'), { now: Date.UTC(2030, 0, 1) }).lines.find((l) => l.key === 'dead-for').text, 'It has been dead for 17 years.');
  assert.equal(autopsy(feed('allthingsd'), { now: Date.UTC(2013, 11, 31) }).lines.find((l) => l.key === 'dead-for').text, 'It died this year.');
});

test('autopsy: The Hairpin says both dates, feed last captured May 2017 and goodbye on 31 January 2018, and never mixes them up', () => {
  const h = feed('hairpin');
  assert.equal(fact(h, 'died'), 'It died in 2018.');
  assert.equal(fact(h, 'last-post'), 'The feed was last captured in May 2017. The newest post in that copy is "When Do Seasonal Allergies End", from 4 May 2017.');
  assert.equal(fact(h, 'farewell'), 'It said goodbye on 31 January 2018 with a post called "Bye".');
  const all = text(h);
  assert.ok(!/died in 2017/.test(all), 'does not say it died in 2017');
  assert.ok(!/last post was[^.]*2018/.test(all), 'does not say its last post was in 2018');
});

test('autopsy: no cause of death is invented, and health is judged as of the archive date by the shared scorer, with today beside it', () => {
  for (const f of vault.feeds) {
    const all = text(f);
    assert.ok(!/\b(because|due to|reason|shut|closed|clos(ing|ure)|bankrupt|sold|lawsuit|acquired|owner|money|fired|staff)\b/i.test(all), `${f.id} gives a cause: ${all}`);
    const a = autopsy(f, { now: NOW });
    const capture = assessAll(f.parsed, f.fetchedAt).byKind.blog;
    assert.equal(a.atCapture.score, capture.score, f.id);
    assert.ok(fact(f, 'health').startsWith(`Health score on the day the archive copy was made (`), f.id);
    const then = { healthy: 'Healthy', mixed: 'Mixed', poor: 'Poor' }[capture.verdict];
    assert.ok(fact(f, 'health').includes(`${capture.score}/100, ${then} then.`), `${f.id}: ${fact(f, 'health')}`);
    assert.equal(fact(f, 'health-today'), `The same copy judged today: ${a.today.score}/100, ${a.today.verdict}.`, 'the today line is unchanged');
    assert.equal(a.today.verdict, 'poor', `${f.id}: judged today, a dead feed scores poor`);
  }
  assert.equal(autopsy(feed('allthingsd')).atCapture.verdict, 'poor', 'archived years after its last post, it scored poor on the day');
  assert.match(fact(feed('toast'), 'health'), /Its newest post was 3 days old then\.$/);
  assert.match(fact(feed('hairpin'), 'health'), /Its newest post was from that same day\.$/);
  assert.match(fact(feed('allthingsd'), 'health'), /Its newest post was about 7 years old then\.$/);
});

test('graveyard: the web app shows each feed\'s autopsy report', async () => {
  const { byId } = await bootApp();
  const graves = byId('graveyard-list').children;
  for (const f of vault.feeds) {
    const g = graves.find((li) => li.find('h3')[0].textContent.startsWith(f.name));
    const report = g.find('details')[0];
    assert.equal(report.find('summary')[0].textContent, `Autopsy report: ${f.name}`);
    for (const key of ['what', 'died', 'dead-for', 'last-post', 'health', 'health-today']) {
      assert.ok(report.all().some((n) => n.dataset.fact === key && n.textContent), `${f.id}: ${key}`);
    }
  }
  const hairpin = graves.find((li) => li.textContent.startsWith('The Hairpin')).textContent;
  assert.ok(hairpin.includes('last captured in May 2017') && hairpin.includes('said goodbye on 31 January 2018'));
});

test('autopsy: the at-capture score is labelled as the then-score, so it is not taken for today\'s', () => {
  assert.equal(fact(feed('toast'), 'health'), 'Health score on the day the archive copy was made (5 July 2016): 85/100, Healthy then. Its newest post was 3 days old then.');
  assert.match(fact(feed('hairpin'), 'health'), /: 100\/100, Healthy then\. /);
  assert.match(fact(feed('allthingsd'), 'health'), /: 25\/100, Poor then\. /);
  assert.equal(fact(feed('toast'), 'health-today'), 'The same copy judged today: 25/100, poor.');
});
