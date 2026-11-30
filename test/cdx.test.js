import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { cdxQueryUrl, capturesFrom, lookupArchive, NOT_FOUND, UNREACHABLE } from '../extension/lib/cdx.js';
import { combine, rebuild, resurrect, deadArticles, listDeadFeeds, deadKey } from '../extension/lib/graveyard.js';
import { loadVault, autopsy, certificate } from '../core/wayback.js';

const vaultText = await readFile(new URL('../app/data/vault.json', import.meta.url), 'utf8');
const raw = JSON.parse(vaultText);
const atdXml = raw.feeds.find((f) => f.id === 'allthingsd').xml;
const ATD = 'http://allthingsd.com/feed/';
const HEAD = ['timestamp', 'original', 'statuscode'];

/** A fake archive: `routes` maps a URL to { status, body } or to an Error to throw. Records every request. */
function archive(routes) {
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(String(url));
    const r = routes[String(url)];
    if (r instanceof Error) throw r;
    if (!r) return { ok: false, status: 404, text: async () => 'not here' };
    return { ok: (r.status ?? 200) < 300, status: r.status ?? 200, text: async () => r.body, json: async () => JSON.parse(r.body) };
  };
  return { fetchImpl, asked };
}
const cdx = (url) => cdxQueryUrl(url);
const copy = (ts, url) => `https://web.archive.org/web/${ts}id_/${url}`;
const noCode = (m) => assert.ok(!/\b[45]\d\d\b|error|status/i.test(m), `no error code in "${m}"`);

test('cdx: the query asks for 200 captures as JSON, and the newest capture comes first', () => {
  assert.equal(cdx(ATD), 'https://web.archive.org/cdx/search/cdx?url=http%3A%2F%2Fallthingsd.com%2Ffeed%2F&output=json&fl=timestamp,original,statuscode&filter=statuscode:200&limit=-3');
  const rows = [HEAD, ['20140101000000', ATD, '200'], ['20210516093414', ATD, '200'], ['2021', ATD, '200'], ['20220101000000', ATD, '302'], 'junk'];
  assert.deepEqual(capturesFrom(rows), [{ timestamp: '20210516093414', original: ATD }, { timestamp: '20140101000000', original: ATD }]);
  assert.deepEqual(capturesFrom([]), []);
  assert.deepEqual(capturesFrom({}), []);
  assert.deepEqual(capturesFrom([['urlkey'], ['x']]), []);
});

test('cdx lookup (archive stubbed): AllThingsD is rebuilt from its newest capture, last post "You Say Goodbye and We Say Hello", 31 December 2013', async () => {
  const { fetchImpl, asked } = archive({
    [cdx(ATD)]: { body: JSON.stringify([HEAD, ['20131001000000', ATD, '200'], ['20210516093414', ATD, '200']]) },
    [copy('20210516093414', ATD)]: { body: atdXml },
  });
  const r = await lookupArchive(ATD, { fetchImpl });
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(asked, [cdx(ATD), copy('20210516093414', ATD)], 'the index, then the newest capture exactly as saved (id_)');
  assert.equal(r.feed.items.length, 10);
  assert.equal(r.feed.items[0].title, 'You Say Goodbye and We Say Hello');
  assert.equal(new Date(r.feed.items[0].date).toISOString().slice(0, 10), '2013-12-31');
  assert.equal(r.capturedAt, 1621157654000);
  assert.equal(r.archivedFeedUrl, 'https://web.archive.org/web/20210516093414/http://allthingsd.com/feed/');
  assert.equal(r.url, ATD);
});

test('cdx lookup (archive stubbed): no copy and no archive are said in plain words, never as an empty feed or an error code', async () => {
  for (const body of ['', '[]', JSON.stringify([HEAD])]) {
    const r = await lookupArchive(ATD, archive({ [cdx(ATD)]: { body } }));
    assert.deepEqual([r.ok, r.reason, r.message], [false, 'none', NOT_FOUND], JSON.stringify(body));
    assert.equal(r.feed, undefined);
  }
  assert.equal(NOT_FOUND, 'No archived copy was found.');
  const down = [
    archive({ [cdx(ATD)]: new TypeError('Failed to fetch') }),
    archive({ [cdx(ATD)]: { status: 503, body: 'busy' } }),
    archive({ [cdx(ATD)]: { body: '<html>maintenance</html>' } }),
    archive({ [cdx(ATD)]: { body: JSON.stringify([HEAD, ['20210516093414', ATD, '200']]) }, [copy('20210516093414', ATD)]: new TypeError('Failed to fetch') }),
  ];
  for (const a of down) {
    const r = await lookupArchive(ATD, a);
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'unreachable');
    assert.ok(r.message.startsWith(UNREACHABLE), r.message);
    noCode(r.message);
  }
  assert.equal(UNREACHABLE, 'The archive could not be reached.');
  // a capture that isn't a feed (the archive saved an error page): the next older one is used
  const html = archive({
    [cdx(ATD)]: { body: JSON.stringify([HEAD, ['20200101000000', ATD, '200'], ['20210516093414', ATD, '200']]) },
    [copy('20210516093414', ATD)]: { body: '<!doctype html><html><body>Forbidden</body></html>' },
    [copy('20200101000000', ATD)]: { body: atdXml },
  });
  const older = await lookupArchive(ATD, html);
  assert.equal(older.ok, true);
  assert.equal(older.timestamp, '20200101000000');
  // none readable
  const junk = await lookupArchive(ATD, archive({ [cdx(ATD)]: { body: JSON.stringify([HEAD, ['20210516093414', ATD, '200']]) }, [copy('20210516093414', ATD)]: { body: 'nope' } }));
  assert.equal(junk.reason, 'none');
  assert.ok(junk.message.startsWith(NOT_FOUND));
  noCode(junk.message);
  const bad = await lookupArchive('javascript:alert(1)', archive({}));
  assert.equal(bad.reason, 'input');
});

test('extension graveyard: the bundled vault and looked-up feeds combine, one per address; a lookup keeps the vault\'s facts', async () => {
  const vault = loadVault(raw);
  const store = new Map();
  const storage = { get: async (k) => ({ [k]: store.get(k) }), set: async (o) => { for (const [k, v] of Object.entries(o)) store.set(k, v); } };
  const served = async (url) => ({ ok: url === 'chrome-extension://x/data/vault.json', json: async () => JSON.parse(vaultText) });
  globalThis.chrome = { runtime: { getURL: (p) => `chrome-extension://x/${p}` }, storage: { local: storage } };
  try {
    const first = await listDeadFeeds({ storage, fetchImpl: served });
    assert.equal(first.error, '');
    assert.equal(first.feeds.length, 5);
    const missing = await listDeadFeeds({ storage, fetchImpl: async () => ({ ok: false }) });
    assert.match(missing.error, /couldn't be loaded/);
    assert.equal(missing.feeds.length, 0);

    // AllThingsD looked up live (archive stubbed): it replaces the bundled copy, keeping its death year
    const a = archive({ [cdx(ATD)]: { body: JSON.stringify([HEAD, ['20210516093414', ATD, '200']]) }, [copy('20210516093414', ATD)]: { body: atdXml } });
    const r = await resurrect(ATD, { storage, fetchImpl: a.fetchImpl, vault });
    assert.equal(r.ok, true);
    assert.equal(r.feed.deathYear, 2013);
    assert.equal(r.feed.lookedUp, true);
    assert.equal(store.get('resurrected').length, 1);
    const after = await listDeadFeeds({ storage, fetchImpl: served });
    assert.equal(after.feeds.length, 5, 'still one AllThingsD');
    assert.equal(after.feeds.find((f) => f.key === deadKey(ATD)).lastPostTitle, 'You Say Goodbye and We Say Hello');

    // a feed that isn't in the vault: its own entry, with the capture date and last post but no death year
    const other = 'https://example.org/feed';
    const b = archive({ [cdx(other)]: { body: JSON.stringify([HEAD, ['20190302101112', other, '200']]) }, [copy('20190302101112', other)]: { body: atdXml } });
    const r2 = await resurrect(other, { storage, fetchImpl: b.fetchImpl, vault });
    assert.equal(r2.ok, true);
    const all = combine(vault, store.get('resurrected'));
    assert.equal(all.length, 6);
    const f = all.find((x) => x.key === 'example.org/feed');
    assert.equal(f.deathYear, undefined);
    assert.equal(f.fetchedAt, Date.UTC(2019, 2, 2, 10, 11, 12));
    const lines = autopsy(f, { now: Date.UTC(2026, 10, 29) }).lines;
    assert.ok(!lines.some((l) => l.key === 'died' || l.key === 'dead-for'), 'no death year is invented for a looked-up feed');
    assert.equal(lines.find((l) => l.key === 'last-post').text, 'The archive copy was captured on 2 March 2019. Its newest post is "You Say Goodbye and We Say Hello", from 31 December 2013.');
    assert.deepEqual(certificate(f).rows.map((x) => x[0]), ['Newest post in the archive copy', 'Archive copy captured', 'Posts brought back']);
    const failed = await resurrect(other, { storage, fetchImpl: archive({ [cdx('https://example.org/feed')]: { body: '' } }).fetchImpl });
    assert.equal(failed.message, NOT_FOUND);
    assert.equal(store.get('resurrected').length, 2, 'a failed lookup keeps what was there');

    // reader rows: newest first, archived links, never stored marks
    const rows = deadArticles(after.feeds.find((x) => x.key === deadKey(ATD)));
    assert.equal(rows.length, 10);
    assert.ok(rows.every((x) => x.resurrected && x.archived.startsWith('https://web.archive.org/web/20210516093414/http')));
    assert.equal(rebuild(store.get('resurrected')[1]).postCount, 10);
  } finally {
    delete globalThis.chrome;
  }
});

test('extension: the zip carries the one vault file, the reader has the graveyard, and resurrected posts are never marked, saved or fetched', async () => {
  const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
  const js = await read('extension/reader/reader.js');
  assert.match(js, /from '\.\.\/lib\/graveyard\.js'/);
  for (const guard of ["if (!a || a.resurrected) return;\n  const keep = focusKey();\n  await setRead", "if (!a || a.resurrected) return;\n  const keep = focusKey();\n  await setSaved", '!keepRead && !a.resurrected', 'a.stub || a.resurrected) return']) {
    assert.ok(js.includes(guard), `missing guard: ${guard}`);
  }
  assert.match(js, /a\.resurrected \? badge\(\) : null/);
  const { readdir } = await import('node:fs/promises');
  const vaults = [];
  const walk = async (d) => { for (const e of await readdir(new URL(`../${d}`, import.meta.url), { withFileTypes: true })) { if (e.name === '.git' || e.name === 'node_modules') continue; if (e.isDirectory()) await walk(`${d}${e.name}/`); else if (e.name === 'vault.json') vaults.push(`${d}${e.name}`); } };
  await walk('');
  assert.deepEqual(vaults, ['app/data/vault.json'], 'one vault file in the repo');

  const { inflateRawSync } = await import('node:zlib');
  const buf = await readFile(new URL('../demo/feed-resurrection-extension.zip', import.meta.url));
  const fileText = (name) => {
    for (let i = 0; i + 30 < buf.length; i++) {
      if (buf.readUInt32LE(i) !== 0x04034b50) continue;
      const n = buf.readUInt16LE(i + 26), extra = buf.readUInt16LE(i + 28), size = buf.readUInt32LE(i + 18);
      if (buf.toString('utf8', i + 30, i + 30 + n) === name) return inflateRawSync(buf.subarray(i + 30 + n + extra, i + 30 + n + extra + size)).toString('utf8');
    }
    return null;
  };
  assert.equal(fileText('feed-resurrection/data/vault.json'), vaultText, 'the zip carries the vault, unchanged');
  assert.equal(fileText('feed-resurrection/lib/wayback.js'), await read('core/wayback.js'));
  assert.equal(fileText('feed-resurrection/lib/cdx.js'), await read('extension/lib/cdx.js'));
});

test('cdx lookup (archive stubbed): a network error on one capture moves on to the next, up to all three', async () => {
  const caps = ['20190101000000', '20200101000000', '20210516093414'];
  const index = { [cdx(ATD)]: { body: JSON.stringify([HEAD, ...caps.map((t) => [t, ATD, '200'])]) } };
  const down = new TypeError('Failed to fetch');
  // newest two fail on the network, the oldest is the feed: it comes back
  const a = archive({ ...index, [copy(caps[2], ATD)]: down, [copy(caps[1], ATD)]: down, [copy(caps[0], ATD)]: { body: atdXml } });
  const r = await lookupArchive(ATD, a);
  assert.equal(r.ok, true, r.message);
  assert.equal(r.timestamp, caps[0]);
  assert.deepEqual(a.asked.slice(1), [copy(caps[2], ATD), copy(caps[1], ATD), copy(caps[0], ATD)], 'all three were tried, newest first');
  assert.equal(r.feed.items[0].title, 'You Say Goodbye and We Say Hello');
  // every try failed on the network: unreachable
  const b = await lookupArchive(ATD, archive({ ...index, ...Object.fromEntries(caps.map((t) => [copy(t, ATD), down])) }));
  assert.equal(b.reason, 'unreachable');
  assert.ok(b.message.startsWith(UNREACHABLE));
  // a mix of network errors and unreadable copies: tried everything, none readable, so no archived copy
  const c = await lookupArchive(ATD, archive({ ...index, [copy(caps[2], ATD)]: down, [copy(caps[1], ATD)]: { body: 'not a feed' }, [copy(caps[0], ATD)]: { status: 404, body: 'gone' } }));
  assert.equal(c.reason, 'none');
  assert.ok(c.message.startsWith(NOT_FOUND));
  noCode(c.message);
});

test('extension graveyard: an empty looked-up feed does not crash rebuild or the list', async () => {
  const empty = { url: 'https://empty.example/feed', capturedAt: 1621157654000, archivedFeedUrl: 'https://web.archive.org/web/20210516093414/https://empty.example/feed', xml: '<rss><channel><title>Empty</title></channel></rss>' };
  assert.equal(rebuild(empty), null, 'no posts: nothing to rebuild, and no crash');
  const vault = loadVault(raw);
  const good = { url: ATD, capturedAt: 1621157654000, archivedFeedUrl: 'https://web.archive.org/web/20210516093414/http://allthingsd.com/feed/', xml: atdXml };
  const list = combine(vault, [empty, good]);
  assert.equal(list.length, 5, 'the empty feed is left out, the rest are listed');
  assert.ok(!list.some((f) => f.key === 'empty.example/feed'));
  const store = new Map();
  const storage = { get: async (k) => ({ [k]: store.get(k) }), set: async (o) => { for (const [k, v] of Object.entries(o)) store.set(k, v); } };
  const served = async () => ({ ok: true, json: async () => JSON.parse(vaultText) });
  store.set('resurrected', [empty]);
  const shown = await listDeadFeeds({ storage, fetchImpl: served });
  assert.equal(shown.feeds.length, 5);
  assert.equal(shown.error, '');
});
