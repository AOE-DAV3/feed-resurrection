import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Every element id a page script looks up must exist in that page's HTML (or be created by the script).
const PAGES = [
  ['extension/options/options.html', 'extension/options/options.js'],
  ['extension/reader/reader.html', 'extension/reader/reader.js'],
  ['extension/popup/popup.html', 'extension/popup/popup.js'],
  ['extension/dashboard/dashboard.html', 'extension/dashboard/dashboard.js'],
  ['demo/index.html', 'demo/demo.js'],
];

for (const [htmlPath, jsPath] of PAGES) {
  test(`wiring: ${jsPath} only uses ids that exist in ${htmlPath}`, async () => {
    const root = new URL('../', import.meta.url);
    const html = await readFile(new URL(htmlPath, root), 'utf8');
    const js = await readFile(new URL(jsPath, root), 'utf8');
    const used = new Set([...js.matchAll(/(?:\$|getElementById)\(\s*'([\w-]+)'\s*\)/g)].map((m) => m[1]));
    assert.ok(used.size > 0);
    for (const id of used) {
      const inHtml = new RegExp(`id="${id}"`).test(html);
      const createdByScript = new RegExp(`id: '${id}'`).test(js);
      assert.ok(inHtml || createdByScript, `${jsPath} uses #${id}, which ${htmlPath} does not define`);
    }
  });
}

test('every script and stylesheet a page loads exists', async () => {
  const { access } = await import('node:fs/promises');
  for (const [htmlPath] of PAGES) {
    const html = await readFile(new URL(`../${htmlPath}`, import.meta.url), 'utf8');
    const dir = htmlPath.slice(0, htmlPath.lastIndexOf('/') + 1);
    for (const m of html.matchAll(/(?:src|href)="([^"#?:]+\.(?:js|css))"/g)) {
      await access(new URL(`../${dir}${m[1]}`, import.meta.url)).catch(() => assert.fail(`${htmlPath} loads missing file ${m[1]}`));
    }
  }
});

test('manifest points at files that exist and declares the permissions the code uses', async () => {
  const { access } = await import('node:fs/promises');
  const man = JSON.parse(await readFile(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
  const files = [man.background.service_worker, man.action.default_popup, man.options_ui.page, ...Object.values(man.icons), ...Object.values(man.action.default_icon)];
  for (const f of files) await access(new URL(`../extension/${f}`, import.meta.url)).catch(() => assert.fail(`manifest references missing ${f}`));
  for (const p of ['storage', 'alarms', 'notifications', 'unlimitedStorage']) assert.ok(man.permissions.includes(p), `missing permission ${p}`);
  assert.equal(man.manifest_version, 3);
});
