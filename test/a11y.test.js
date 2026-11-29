import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

test('reader page structure: h1, labelled landmarks, skip links first, article not a live region', async () => {
  const html = await read('extension/reader/reader.html');
  assert.match(html, /<h1 class="brand">Feed Resurrection<\/h1>/);
  assert.match(html, /<aside id="side" aria-label="Feeds">/);
  assert.match(html, /<nav id="nav" aria-label="Views and feeds">/);
  const body = html.slice(html.indexOf('<body>'));
  assert.ok(body.indexOf('id="skip-list"') < body.indexOf('id="app"'), 'skip links must be the first things to Tab to');
  assert.match(html, /id="skip-article"/);
  assert.match(html, /<article id="detail" tabindex="-1" aria-label="Open article">/);
  assert.ok(!/id="detail"[^>]*aria-live/.test(html), 'a live article would be read aloud on every j/k');
  assert.match(html, /id="announce" class="visually-hidden" role="status" aria-live="polite"/);
  assert.match(html, /<ul id="list" aria-label="Articles" aria-describedby="list-help"/);
});

test('the article list is a listbox with one Tab stop and announced state', async () => {
  const js = await read('extension/reader/reader.js');
  assert.match(js, /ul\.setAttribute\('role', articles\.length \? 'listbox' : 'list'\)/);
  assert.match(js, /role: 'option', id: `art-\$\{i\}`/);
  assert.match(js, /'aria-selected': i === selected \? 'true' : 'false', tabindex: i === rovingIndex\(\) \? '0' : '-1'/);
  assert.match(js, /el\('span', \{ class: 'visually-hidden' \}, a\.read \? '' : 'Unread\. '\)/);
  for (const k of ['ArrowDown', 'ArrowUp', 'Home', 'End']) assert.ok(js.includes(`${k}:`), `list key ${k}`);
  assert.match(js, /e\.key === 'Enter' \|\| e\.key === ' '\) \{ e\.preventDefault\(\); open\(cur, \{ focus: 'article' \}\)/);
});

test('focus is never dropped: redraws restore it, Enter goes to the article, Esc comes back', async () => {
  const js = await read('extension/reader/reader.js');
  const refresh = js.slice(js.indexOf('async function refresh('), js.indexOf('// ---- wiring'));
  assert.match(refresh, /const keep = focusKey\(\);[\s\S]*restoreFocus\(keep\);/);
  for (const fn of ['toggleRead', 'toggleSave']) {
    const body = js.slice(js.indexOf(`async function ${fn}(`), js.indexOf('}\n', js.indexOf(`async function ${fn}(`)) + 1);
    assert.match(body, /const keep = focusKey\(\);[\s\S]*restoreFocus\(keep\);[\s\S]*announce\(/, `${fn} must keep focus and announce`);
  }
  assert.match(js, /if \(focus === 'article'\) \$\('article-title'\)\.focus\(\);/);
  assert.match(js, /if \(\$\('detail'\)\.contains\(document\.activeElement\)\) \{ e\.preventDefault\(\); \(option\(rovingIndex\(\)\) \|\| \$\('list'\)\)\.focus\(\); \}/);
  assert.match(js, /\(t \|\| option\(rovingIndex\(\)\) \|\| \$\('list'\)\)\.focus\(\)/, 'fallback must never be the page body');
});

test('single-key shortcuts can be switched off (WCAG 2.1.4); list keys keep working', async () => {
  const js = await read('extension/reader/reader.js');
  assert.match(js, /if \(typing \|\| e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey \|\| !shortcutsOn\(\)\) return;/);
  assert.match(js, /localStorage\.getItem\('fr-keys'\) !== 'off'/);
  assert.match(js, /'Use single-key shortcuts \(j, k, m, s, f, c, o, \/, \?\)'/);
  const listHandler = js.slice(js.indexOf("$('list').addEventListener('keydown'"), js.indexOf("document.addEventListener('keydown'"));
  assert.ok(!listHandler.includes('shortcutsOn'), 'arrow keys in the list must not depend on the shortcut setting');
});

test('sidebar: current view announced, counts in words, failures as text not colour alone', async () => {
  const js = await read('extension/reader/reader.js');
  assert.match(js, /'aria-current': active \? 'page' : null/);
  assert.match(js, /el\('span', \{ class: 'visually-hidden' \}, ` \$\{countWord\}`\)/);
  assert.match(js, /navItem\('Saved', nSaved, 'saved', '', '', 'saved'\)/);
  assert.match(js, /error \? el\('span', \{ class: 'err-badge' \}, 'failed'\) : null/);
  assert.match(js, /title: error \? `Last refresh failed: \$\{error\}` : null/);
});

test('article view: buttons named in words (the save button says what it will do), new-tab links say so', async () => {
  const js = await read('extension/reader/reader.js');
  assert.match(js, /dataset: \{ action: 'save' \}, onclick: \(\) => toggleSave\(i\) \}, a\.saved \? 'Remove from Saved' : 'Save for later'\)/);
  assert.match(js, /' \(opens in a new tab\)'/);
  assert.match(js, /el\('h2', \{ id: 'article-title', tabindex: '-1' \}/);
});

test('focus rings are drawn inside scrolling panes so they are never cut off, and skip links appear on focus', async () => {
  const css = await read('extension/reader/reader.css');
  const shared = await read('extension/shared.css');
  assert.match(css, /#list \[role="option"\]:focus-visible, #nav button\.item:focus-visible \{ outline: 3px solid var\(--focus\); outline-offset: -3px; \}/);
  assert.match(shared, /:focus-visible \{ outline: 2px solid var\(--focus\); outline-offset: 2px; \}/);
  assert.match(shared, /\.skip-link:focus \{ top: 8px; \}/);
  assert.match(shared, /\.visually-hidden \{ position: absolute !important;/);
});

test('every form control on the settings page has a label', async () => {
  const html = await read('extension/options/options.html');
  for (const id of [...html.matchAll(/<(?:input|select|textarea)\b[^>]*\bid="([\w-]+)"/g)].map((m) => m[1])) {
    const labelled = new RegExp(`for="${id}"`).test(html) || new RegExp(`<label[^>]*>[^<]*(?:<[^>]+>[^<]*)*<(?:input|select)[^>]*id="${id}"`).test(html) || new RegExp(`id="${id}"[^>]*aria-label=`).test(html);
    assert.ok(labelled, `#${id} has no label`);
  }
});
