import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

test('reader: the article view is built with el(), which drops null, so "null" can never be printed', async () => {
  const js = await read('extension/reader/reader.js');
  const openFn = js.slice(js.indexOf('async function open('), js.indexOf('async function refresh('));
  assert.match(openFn, /clear\(\$\('detail'\)\)\.append\(el\('div'/);
  assert.ok(!/clear\(\$\('detail'\)\)\.append\(\s*el\('h3'/.test(openFn), 'raw multi-argument append is back');
});

test('reader: no symbols that depend on the font (☆ ★ rendered as empty boxes in review)', async () => {
  for (const f of ['extension/reader/reader.js', 'extension/reader/reader.html', 'extension/lib/healthview.js', 'extension/popup/popup.html', 'extension/options/options.html']) {
    assert.ok(!/[☆★✓✔✗]/.test(await read(f)), `${f} uses a symbol glyph`);
  }
});

test('reader: every empty state says something useful', async () => {
  const js = await read('extension/reader/reader.js');
  for (const s of ["You're all caught up", 'Nothing saved yet', 'No saved articles from this feed yet', 'No saved article matches', 'Welcome to Feed Resurrection', 'Browse starter feeds', 'Paste a feed address', 'Import an OPML file']) {
    assert.ok(js.includes(s), `missing empty state: ${s}`);
  }
});

test('reader: keyboard shortcuts cover next, previous, mark read, star, open, mark all, search and help', async () => {
  const js = await read('extension/reader/reader.js');
  for (const k of ["case 'j'", "case 'n'", "case 'k'", "case 'p'", "case 'm'", "case 's'", "case 'o'", "case 'A'", "case '/'", "case '?'"]) {
    assert.ok(js.includes(k), `missing shortcut ${k}`);
  }
  assert.match(js, /typing \|\| e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey/, 'shortcuts must pause while typing and leave browser shortcuts alone');
  // the highlight follows the selection: the old row loses it
  assert.match(js, /querySelectorAll\('li\.sel'\)\) \{ other\.classList\.remove\('sel'\); other\.setAttribute\('aria-selected', 'false'\); \}/);
});

test('reader: one-column layout below 700px with a Feeds button', async () => {
  const css = await read('extension/reader/reader.css');
  const html = await read('extension/reader/reader.html');
  assert.match(css, /@media \(max-width: 700px\)[\s\S]*#app \{ display: block;/);
  assert.match(css, /body\.nav-open #nav \{ display: block; \}/);
  assert.match(html, /id="nav-toggle"[^>]*aria-controls="nav"/);
});

test('demo: install steps are written for someone who has never loaded an extension', async () => {
  const html = await read('demo/index.html');
  const install = html.slice(html.indexOf('id="install"'));
  for (const s of ['Extract All', 'double-click', "Don't delete this folder", 'copy this address', 'data-copy="chrome://extensions"', 'data-copy="edge://extensions"',
    'Developer mode', 'top right', 'left side', 'Load unpacked', 'manifest.json', 'puzzle-piece', 'Manifest file is missing', "doesn't work on phones"]) {
    assert.ok(install.includes(s), `install section is missing: ${s}`);
  }
  assert.match(install, /The extension fetches feeds directly from source — no proxy, no server, no tracking\./);
});

test('demo: the zip unpacks to one folder with manifest.json directly inside', async () => {
  const buf = await readFile(new URL('../demo/feed-resurrection-extension.zip', import.meta.url));
  const names = [];
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      let p = buf.readUInt32LE(i + 16);
      const n = buf.readUInt16LE(i + 10);
      for (let k = 0; k < n; k++) {
        const len = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32);
        names.push(buf.toString('utf8', p + 46, p + 46 + len));
        p += 46 + len + extra + comment;
      }
      break;
    }
  }
  assert.ok(names.length > 20);
  assert.ok(names.every((n) => n.startsWith('feed-resurrection/')), 'files outside the top folder would scatter when unzipped');
  assert.ok(names.includes('feed-resurrection/manifest.json'));
  // self-contained: the shared core/ is packed in place of the extension/lib shims
  const { inflateRawSync } = await import('node:zlib');
  const fileText = (name) => {
    for (let i = 0; i + 30 < buf.length; i++) {
      if (buf.readUInt32LE(i) !== 0x04034b50) continue;
      const n = buf.readUInt16LE(i + 26), extra = buf.readUInt16LE(i + 28), size = buf.readUInt32LE(i + 18);
      if (buf.toString('utf8', i + 30, i + 30 + n) === name) return inflateRawSync(buf.subarray(i + 30 + n + extra, i + 30 + n + extra + size)).toString('utf8');
    }
    return null;
  };
  const core = await readFile(new URL('../core/feed.js', import.meta.url), 'utf8');
  assert.equal(fileText('feed-resurrection/lib/feed.js'), core, 'lib/feed.js in the zip must be the real core module, not a shim');
  for (const n of names.filter((x) => x.endsWith('.js'))) assert.ok(!fileText(n).includes('../../core/'), `${n} points outside the extension`);
});

test('demo: placeholder samples never claim to be a real headline', async () => {
  const js = await read('demo/demo.js');
  assert.match(js, /entry\.synthetic && !live\s*\?\s*`The headline comes from the saved \$\{entry\.name\} sample, which is placeholder data/);
});
