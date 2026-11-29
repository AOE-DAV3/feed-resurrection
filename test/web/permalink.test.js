import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { bootApp } from './dom-stub.js';
import { loadVault, waybackTimestamp, timestampMs, archivedUrl, articleArchiveUrl, feedArchiveUrl, ARCHIVE_NOTE } from '../../core/wayback.js';

const vault = loadVault(JSON.parse(await readFile(new URL('../../app/data/vault.json', import.meta.url), 'utf8')));
const feed = (id) => vault.feeds.find((f) => f.id === id);

test('permalink builder: capture time to timestamp, and the archived URL for a feed and for an article', () => {
  assert.equal(waybackTimestamp(1621157654000), '20210516093414');
  assert.equal(timestampMs('20210516093414'), 1621157654000);
  assert.equal(timestampMs('2013'), Date.UTC(2013, 0, 1));
  assert.ok(Number.isNaN(timestampMs('2013-12-31')));
  assert.throws(() => waybackTimestamp(NaN), /not a date/);
  for (const f of vault.feeds) {
    // the vault's own archive link was captured at fetchedAt: the builder must agree with it
    assert.equal(f.archivedFeedUrl.split('/')[4], waybackTimestamp(f.fetchedAt), f.id);
    assert.equal(feedArchiveUrl(f), f.archivedFeedUrl, f.id);
  }
  const atd = feed('allthingsd');
  assert.equal(articleArchiveUrl(atd, atd.parsed.items[0].link), 'https://web.archive.org/web/20210516093414/http://allthingsd.com/20131231/you-say-goodbye-and-we-say-hello/');
  assert.equal(articleArchiveUrl(feed('hairpin'), feed('hairpin').parsed.items[0].link), 'https://web.archive.org/web/20170504162109/https://thehairpin.com/when-do-seasonal-allergies-end-d7d2a27c0809?source=rss----4437ad82209d---4');
  assert.equal(archivedUrl('20210516093414', 'http://allthingsd.com/feed/', { raw: true }), 'https://web.archive.org/web/20210516093414id_/http://allthingsd.com/feed/');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', '/relative', '', undefined]) assert.equal(archivedUrl(1621157654000, bad), null, String(bad));
  assert.equal(archivedUrl('2021-05-16', 'http://allthingsd.com/feed/'), null);
  assert.equal(feedArchiveUrl({ ...atd, archivedFeedUrl: 'javascript:alert(1)' }), 'https://web.archive.org/web/20210516093414/http://allthingsd.com/feed/', 'a link that is not the archive is rebuilt');
});

test('permalink launcher: every dead feed and every resurrected article links to its archived copy, in a new tab, saying so', async () => {
  const { byId, app } = await bootApp();
  for (const li of byId('graveyard-list').children) {
    const f = vault.feeds.find((x) => li.find('h3')[0].textContent.startsWith(x.name));
    const a = li.find('a', 'Archived feed')[0];
    assert.equal(a.getAttribute('href'), f.archivedFeedUrl, f.id);
    assert.equal(a.getAttribute('target'), '_blank');
    assert.equal(a.getAttribute('rel'), 'noopener noreferrer');
    assert.ok(a.parentNode.textContent.includes(ARCHIVE_NOTE), f.id);
    assert.equal(ARCHIVE_NOTE, 'Opens the archived copy on web.archive.org, in a new tab.');

    await li.find('button', 'Read its last 10 posts')[0].click();
    const rowsNow = byId('reader-list').children;
    for (const [i, it] of f.parsed.items.entries()) {
      await rowsNow[i].find('button')[0].click();
      const link = byId('article').find('a', 'Open the archived copy')[0];
      assert.equal(link.getAttribute('href'), `https://web.archive.org/web/${waybackTimestamp(f.fetchedAt)}/${new URL(it.link).href}`, `${f.id} #${i}`);
      assert.equal(link.getAttribute('target'), '_blank');
      assert.ok(link.parentNode.textContent.includes(ARCHIVE_NOTE));
    }
  }
  // saving a resurrected post keeps the archived link, not the dead site's address
  const atd = app.raised.find((e) => e.dead.id === 'allthingsd');
  await byId('graveyard-list').children[0].find('button', 'Read its last 10 posts')[0].click();
  await byId('reader-list').children[0].find('button')[0].click();
  await byId('article').find('button', 'Save for later')[0].click();
  assert.equal(app.state.saved()[0].link, atd.articles[0].archived);
  assert.match(app.state.saved()[0].link, /^https:\/\/web\.archive\.org\/web\/20210516093414\/http:\/\/allthingsd\.com\//);
});
