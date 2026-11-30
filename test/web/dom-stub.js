import { readFile } from 'node:fs/promises';
import { parseHtml } from '../../core/html.js';

// A minimal DOM, enough to boot the real app/app.js in Node and drive its handlers.
// getElementById creates nodes on demand (the page's HTML isn't parsed here); tests check
// separately that every id the app uses exists in app/index.html.
class Node {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.nodeType = 1;
    this.ownerDocument = doc;
    this.childNodes = [];
    this.parentNode = null;
    this.attrs = {};
    this.listeners = {};
    this.dataset = {};
    this.style = {};
    this.className = '';
    this.value = '';
    this.hidden = false;
    this.disabled = false;
    this.files = null;
  }
  get firstChild() { return this.childNodes[0] || null; }
  get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
  get id() { return this.attrs.id || ''; }
  set id(v) { this.setAttribute('id', v); }
  append(...kids) {
    for (const k of kids) {
      const n = k && k.nodeType ? k : this.ownerDocument.createTextNode(String(k));
      if (n.nodeType === 11) { for (const c of [...n.childNodes]) this.append(c); continue; }
      n.parentNode?.removeChild(n);
      n.parentNode = this;
      this.childNodes.push(n);
      if (n.nodeType === 1 && n.attrs.id) this.ownerDocument.ids.set(n.attrs.id, n);
    }
  }
  appendChild(n) { this.append(n); return n; }
  removeChild(n) { const i = this.childNodes.indexOf(n); if (i > -1) this.childNodes.splice(i, 1); n.parentNode = null; return n; }
  remove() { this.parentNode?.removeChild(this); }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
    if (k === 'id') this.ownerDocument.ids.set(String(v), this);
    if (k === 'value') this.value = String(v);
    if (k === 'hidden') this.hidden = true;
    if (k === 'disabled') this.disabled = true;
  }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  /** Run this node's listeners for `type`, awaiting each one. */
  async fire(type, event = {}) {
    const ev = { type, target: this, currentTarget: this, preventDefault() {}, ...event };
    for (const fn of this.listeners[type] || []) await fn(ev);
  }
  click() { return this.fire('click'); }
  focus() { this.ownerDocument.activeElement = this; }
  scrollIntoView() {}
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(t) { this.childNodes = []; if (t !== '' && t != null) this.append(String(t)); }
  /** Every element below this one (depth first). */
  all() { return this.childNodes.flatMap((c) => (c.nodeType === 1 ? [c, ...c.all()] : [])); }
  /** Elements below whose tag matches (and whose text includes `text`, if given). */
  find(tag, text) { return this.all().filter((n) => n.tagName === tag.toUpperCase() && (text === undefined || n.textContent.includes(text))); }
}

// DOMParser for sanitizeHtml: parses with core/html.js (nothing runs) and exposes the few node
// properties sanitize.js reads (nodeType, nodeValue, localName, childNodes, getAttribute, outerHTML).
function parsedNode(n) {
  if (n.text !== undefined) return { nodeType: 3, nodeValue: n.text };
  const kids = n.children.map(parsedNode);
  const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${String(v).replace(/"/g, '&quot;')}"`).join('');
  return {
    nodeType: 1, localName: n.tag, childNodes: kids, outerHTML: `<${n.tag}${attrs}>`,
    getAttribute: (k) => (k in n.attrs ? n.attrs[k] : null),
    querySelector(tag) { const stack = [...kids]; while (stack.length) { const c = stack.shift(); if (c.localName === tag) return c; if (c.childNodes) stack.push(...c.childNodes); } return null; },
  };
}
class StubDOMParser {
  parseFromString(html) {
    const root = parseHtml(html);
    const find = (n, tag) => (n.tag === tag ? n : (n.children || []).reduce((hit, c) => hit || (c.tag ? find(c, tag) : null), null));
    const body = find(root, 'body') || root;
    return { body: parsedNode({ ...body, tag: 'body' }) };
  }
}

export function installDom() {
  const doc = {
    ids: new Map(),
    activeElement: null,
    createElement: (t) => new Node(t, doc),
    createTextNode: (data) => ({ nodeType: 3, data, textContent: data, parentNode: null }),
    createDocumentFragment: () => Object.assign(new Node('#fragment', doc), { nodeType: 11 }),
    getElementById(id) {
      if (!doc.ids.has(id)) { const n = new Node(id.includes('list') ? 'ul' : 'div', doc); n.setAttribute('id', id); }
      return doc.ids.get(id);
    },
  };
  doc.documentElement = new Node('html', doc);
  doc.body = new Node('body', doc);
  const opened = [];
  const store = new Map();
  globalThis.document = doc;
  globalThis.DOMParser = StubDOMParser;
  globalThis.open = (...args) => { opened.push(args); };
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  return { doc, byId: (id) => doc.getElementById(id), opened, store };
}

let n = 0;
/** Boot a fresh copy of the real app (a new module instance each time). */
export async function bootApp({ vault = 'file' } = {}) {
  const dom = installDom();
  // The app fetches its bundled vault at start. Node's fetch can't read files, so serve it here, only
  // while the app boots; any other request goes to whatever fetch the test installed.
  const prev = globalThis.fetch;
  const isVault = (u) => String(u).endsWith('/app/data/vault.json');
  globalThis.fetch = async (u, o) => {
    if (!isVault(u)) return prev(u, o);
    if (vault === 'missing') return { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (vault === 'offline') throw new TypeError('Failed to fetch');
    if (vault === 'corrupt') return { ok: true, status: 200, json: async () => JSON.parse('{"feeds": [') };
    const text = await readFile(new URL(u), 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(text) };
  };
  try {
    const app = await import(`../../app/app.js?boot=${++n}`);
    await app.graveyardReady;
    return { ...dom, app };
  } finally {
    globalThis.fetch = prev;
  }
}

/** Text of each rendered row in a list. */
export const rows = (list) => list.children.map((li) => li.textContent);
