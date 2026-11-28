import test from 'node:test';
import assert from 'node:assert/strict';
import { exportOpml, importOpml } from '../extension/lib/opml.js';

test('OPML round trip keeps folders, escapes markup, drops non-http and duplicates', () => {
  const feeds = [
    { url: 'https://a.example/feed?x=1&y=2', title: 'A & "B"', folder: 'News' },
    { url: 'https://b.example/rss', title: 'B', folder: '' },
    { url: 'https://c.example/rss', title: 'C', folder: 'News' },
  ];
  const back = importOpml(exportOpml(feeds));
  // folders are written as groups, so folder members come first
  assert.deepEqual(back, [feeds[0], feeds[2], feeds[1]]);

  const messy = `<opml version="1.0"><body>
    <outline text="Group"><outline text="Sub"><outline text="x" xmlUrl="https://x.example/f"/></outline></outline>
    <outline text="dup" xmlUrl="https://x.example/f"/>
    <outline text="bad" xmlUrl="javascript:alert(1)"/>
    <outline text="ftp" xmlUrl="ftp://x.example/f"/></body></opml>`;
  assert.deepEqual(importOpml(messy), [{ url: 'https://x.example/f', title: 'x', folder: 'Sub' }]);
  assert.throws(() => importOpml('<html/>'), /not an OPML/);
});
