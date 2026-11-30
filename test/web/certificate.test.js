import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { bootApp } from './dom-stub.js';
import { loadVault, certificate } from '../../core/wayback.js';

const vault = loadVault(JSON.parse(await readFile(new URL('../../app/data/vault.json', import.meta.url), 'utf8')));
const feed = (id) => vault.feeds.find((f) => f.id === id);
const hasBadge = (node) => node.all().some((n) => n.className === 'badge-resurrected' && n.textContent === 'RESURRECTED');

test('certificate: name, year it died, last post, capture date and posts brought back, for every dead feed', () => {
  const expect = {
    allthingsd: ['AllThingsD', '2013', '31 December 2013', '16 May 2021'],
    gawker: ['Gawker', '2016', '22 August 2016', '29 August 2016'],
    toast: ['The Toast', '2016', '1 July 2016', '5 July 2016'],
    awl: ['The Awl', '2018', '31 January 2018', '8 October 2026'],
  };
  for (const [id, [name, died, last, captured]] of Object.entries(expect)) {
    assert.deepEqual(certificate(feed(id)), {
      name,
      rows: [['Died', died], ['Last post', last], ['Archive copy captured', captured], ['Posts brought back', '10']],
      line: 'Brought back from the Wayback Machine.',
    }, id);
  }
  assert.deepEqual(certificate(feed('hairpin')).rows, [
    ['Died', '2018'], ['Newest post in the archive copy', '4 May 2017'], ['Said goodbye', '31 January 2018'],
    ['Archive copy captured', '4 May 2017'], ['Posts brought back', '10']]);
});

test('certificate and badge: every grave shows its certificate, and RESURRECTED marks dead feeds in the graveyard and the reader, never live ones', async () => {
  const { byId } = await bootApp();
  for (const li of byId('graveyard-list').children) {
    const name = li.find('h3')[0].textContent.replace(/\s*RESURRECTED$/, '');
    const f = vault.feeds.find((x) => x.name === name);
    assert.ok(f, name);
    assert.ok(hasBadge(li.find('h3')[0]), `${name}: badge in the graveyard`);
    const cert = li.find('details').find((d) => d.find('summary')[0].textContent === `Resurrection certificate: ${name}`);
    assert.ok(cert, `${name} has a certificate`);
    const t = cert.textContent;
    for (const part of ['Certificate of resurrection', name, `Died${f.deathYear}`, `Archive copy captured${certificate(f).rows.find((r) => r[0] === 'Archive copy captured')[1]}`, 'Posts brought back10', 'Brought back from the Wayback Machine.']) {
      assert.ok(t.includes(part), `${name}: "${part}" in "${t}"`);
    }
    assert.ok(hasBadge(cert), `${name}: badge on the certificate`);
  }

  const live = byId('reader-list').children;
  assert.ok(live.length && live.every((li) => !hasBadge(li)), 'live BBC rows carry no badge');
  await live[0].find('button')[0].click();
  assert.ok(!hasBadge(byId('article')), 'a live article carries no badge');

  for (const li of byId('graveyard-list').children) {
    await li.find('button', 'Read its last 10 posts')[0].click();
    const list = byId('reader-list').children;
    assert.ok(list.every(hasBadge), 'every resurrected row has the badge');
    await list[3].find('button')[0].click();
    assert.ok(hasBadge(byId('article')), 'the open resurrected article has the badge');
  }
  assert.ok(byId('reader-filter').children.slice(2).every((o) => o.textContent.endsWith('(resurrected)')));
});

test('certificate: "Posts brought back" is the number of posts actually parsed, whatever the vault file declares', async () => {
  const { loadVault: load } = await import('../../core/wayback.js');
  const raw = JSON.parse(await readFile(new URL('../../app/data/vault.json', import.meta.url), 'utf8'));
  // the file says 10 for each; make it lie in both directions
  const atd = raw.feeds.find((f) => f.id === 'allthingsd');
  const toast = raw.feeds.find((f) => f.id === 'toast');
  atd.postCount = 99;
  const items = toast.xml.split('<item>');
  toast.xml = [items[0], ...items.slice(1, 4)].join('<item>').replace(/(<\/item>)(?![\s\S]*<\/item>)[\s\S]*$/, '$1</channel></rss>');
  const v = load(raw);
  const f = (id) => v.feeds.find((x) => x.id === id);
  assert.equal(f('allthingsd').postCount, 10);
  assert.equal(f('toast').parsed.items.length, 3);
  assert.equal(f('toast').postCount, 3);
  for (const x of v.feeds) {
    assert.equal(x.postCount, x.parsed.items.length, x.id);
    assert.deepEqual(certificate(x).rows.at(-1), ['Posts brought back', String(x.parsed.items.length)], x.id);
  }
});
