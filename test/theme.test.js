import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

function fakeEnv() {
  const store = {};
  const attrs = {};
  globalThis.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  };
  const root = { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; }, getAttribute: (k) => attrs[k] ?? null };
  globalThis.document = { documentElement: root };
  return { store, attrs, root };
}

test('theme choice: system by default, light/dark saved per computer, junk ignored', async () => {
  const env = fakeEnv();
  const { getTheme, setTheme } = await import('../extension/lib/theme.js');
  assert.equal(getTheme(), 'system');
  assert.equal(setTheme('dark'), 'dark');
  assert.equal(env.store['fr-theme'], 'dark');
  assert.equal(env.attrs['data-theme'], 'dark');
  assert.equal(setTheme('light'), 'light');
  assert.equal(env.attrs['data-theme'], 'light');
  assert.equal(setTheme('system'), 'system');
  assert.equal(env.store['fr-theme'], undefined, 'system is the absence of a choice');
  assert.equal(env.attrs['data-theme'], undefined, 'system leaves it to prefers-color-scheme');
  env.store['fr-theme'] = 'purple';
  assert.equal(getTheme(), 'system');
  assert.equal(setTheme('purple'), 'system');
});

test('the boot script applies a saved choice before the page draws, and ignores junk', async () => {
  const src = await read('extension/lib/theme-boot.js');
  for (const [saved, want] of [['dark', 'dark'], ['light', 'light'], ['purple', undefined], [null, undefined]]) {
    const env = fakeEnv();
    if (saved) env.store['fr-theme'] = saved;
    new Function(src)();
    assert.equal(env.attrs['data-theme'], want, `saved ${saved}`);
  }
  // storage throwing (blocked) must not break the page
  globalThis.localStorage = { getItem: () => { throw new Error('blocked'); } };
  assert.doesNotThrow(() => new Function(src)());
});

test('every extension page loads the boot script first in <head>, before any stylesheet', async () => {
  for (const p of ['extension/reader/reader.html', 'extension/popup/popup.html', 'extension/options/options.html', 'extension/dashboard/dashboard.html']) {
    const html = await read(p);
    const boot = html.indexOf('lib/theme-boot.js');
    assert.ok(boot > -1, `${p} has no theme boot`);
    assert.ok(boot < html.indexOf('<link rel="stylesheet"'), `${p}: boot must come before stylesheets to avoid a flash`);
    assert.ok(boot < html.indexOf('</head>'));
  }
});

test('reader, popup and settings each have the manual toggle; the dashboard follows it', async () => {
  for (const p of ['extension/reader/reader', 'extension/popup/popup', 'extension/options/options']) {
    assert.match(await read(`${p}.html`), /<select id="theme"><option value="system">Match system<\/option><option value="light">Light<\/option><option value="dark">Dark<\/option><\/select>/);
    assert.match(await read(`${p}.js`), /mountThemePicker\(document\.getElementById\('theme'\)\)/);
  }
  assert.match(await read('extension/dashboard/dashboard.js'), /followTheme\(\)/);
});

test('both dark blocks define the same colours, and every colour has a light and a dark value', async () => {
  const css = await read('extension/shared.css');
  const block = (re) => Object.fromEntries([...re.exec(css)[1].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const light = block(/:root \{([^}]*)\}/);
  const darkChosen = block(/:root\[data-theme="dark"\] \{([^}]*)\}/);
  const darkSystem = block(/:root:not\(\[data-theme="light"\]\) \{([^}]*)\}/);
  assert.deepEqual(darkChosen, darkSystem, 'the two dark blocks have drifted apart');
  assert.deepEqual(Object.keys(light).sort(), Object.keys(darkChosen).sort());
  assert.match(css, /:root \{[^}]*color-scheme: light;/);
  assert.match(css, /:root\[data-theme="dark"\] \{[^}]*color-scheme: dark;/);
});

test('the dark palette meets WCAG contrast for the pairs the pages use', async () => {
  const css = await read('extension/shared.css');
  const block = (re) => Object.fromEntries([...re.exec(css)[1].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const lum = (h0) => {
    const h = h0.length === 4 ? '#' + [...h0.slice(1)].map((c) => c + c).join('') : h0;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  for (const [name, pal] of [['light', block(/:root \{([^}]*)\}/)], ['dark', block(/:root\[data-theme="dark"\] \{([^}]*)\}/)]]) {
    const pairs = [['--fg', '--bg', 4.5], ['--fg', '--card', 4.5], ['--muted', '--bg', 4.5], ['--muted', '--card', 4.5], ['--accent', '--bg', 4.5], ['--accent', '--card', 4.5],
      ['--on-accent', '--accent', 4.5], ['--good', '--card', 4.5], ['--warn', '--card', 4.5], ['--bad', '--card', 4.5], ['--bad', '--bg', 4.5], ['--on-mark', '--mark', 4.5], ['--field', '--card', 3], ['--field', '--bg', 3]];
    for (const [fg, bg, need] of pairs) {
      const r = ratio(pal[fg], pal[bg]);
      assert.ok(r >= need, `${name}: ${fg} on ${bg} is ${r.toFixed(2)}:1, needs ${need}:1`);
    }
  }
});

test('no hard-coded text colours that ignore the theme', async () => {
  const css = await read('extension/shared.css');
  assert.ok(!/button\.primary \{[^}]*color: #fff/.test(css), 'white on the accent fails in dark mode (2.28:1)');
  assert.match(css, /::placeholder \{ color: var\(--muted\); opacity: 1; \}/);
  for (const p of ['extension/reader/reader.css', 'extension/dashboard/dashboard.css']) {
    const s = await read(p);
    assert.ok(!/(^|[^-])color:\s*#[0-9a-f]{3,6}/im.test(s), `${p} sets a fixed text colour`);
  }
});
