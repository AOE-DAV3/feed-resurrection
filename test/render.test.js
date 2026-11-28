import test from 'node:test';
import assert from 'node:assert/strict';

// A tiny stand-in for the DOM, enough to run el() and renderHealth() and read back the text.
class Node_ {
  constructor(tag) { this.tag = tag; this.childNodes = []; this.attrs = {}; this.nodeType = 1; }
  get firstChild() { return this.childNodes[0] || null; }
  removeChild(c) { this.childNodes.splice(this.childNodes.indexOf(c), 1); return c; }
  append(...k) { this.childNodes.push(...k); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener() {}
  get textContent() { return this.childNodes.map((c) => (c.nodeType === 3 ? c.data : c.textContent)).join(''); }
  html() { return `<${this.tag}>${this.childNodes.map((c) => (c.nodeType === 3 ? c.data : c.html())).join('')}</${this.tag}>`; }
}
globalThis.document = {
  createElement: (t) => new Node_(t),
  createTextNode: (d) => ({ nodeType: 3, data: d }),
};

const { renderHealth } = await import('../extension/lib/healthview.js');
const { assessAll, DAY } = await import('../extension/lib/health.js');

test('health card shows score, plain-words line, weak-signal note and all four kinds with the pick in bold', () => {
  const now = Date.UTC(2026, 10, 28);
  const items = [90, 180, 270, 360].map((d, i) => ({ date: now - d * DAY, html: '', title: 't', id: String(i) }));
  const root = new Node_('div');
  renderHealth(root, assessAll({ items }, now), 'blog');
  const text = root.textContent;
  assert.match(text, /90\/100/);
  assert.match(text, /Healthy — no issues detected\./);
  assert.match(text, /Last post: 90 days ago/);
  assert.match(text, /weak signal/);
  assert.match(text, /Same feed, judged as something else: News 40 · Blog 90 · Podcast 40 · Newsletter 40/);
  assert.ok(!text.includes('[object'));
  assert.match(root.html(), /<strong>Blog 90<\/strong>/);
  assert.ok(!/<strong>News/.test(root.html()));
});

test('future-dated feed renders "today"', () => {
  const now = Date.now();
  const root = new Node_('div');
  renderHealth(root, assessAll({ items: [{ date: now + 7200000, html: '', title: 't', id: '1' }] }, now), 'news');
  assert.match(root.textContent, /Last post: today/);
  assert.ok(!/-\d+ days?/.test(root.textContent));
});
