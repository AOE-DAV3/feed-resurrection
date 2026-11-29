// A small, forgiving HTML parser: real-world pages, not just tidy XML. It knows void elements
// (<br>, <img>), raw-text elements (<script>, <style>), the common implied end tags (<p>, <li>,
// table cells), unquoted attributes and HTML entities. It never runs anything: it only builds a tree.
// Element: { tag, attrs, children, parent }. Text: { text, parent }.
import { decodeEntities } from './xml.js';

// Named HTML entities that pages and feeds commonly use (the XML decoder knows only the five XML ones).
export const HTML_ENTITIES = {
  nbsp: '\u00a0', rsquo: '\u2019', lsquo: '\u2018', rdquo: '\u201d', ldquo: '\u201c', sbquo: '\u201a', bdquo: '\u201e',
  mdash: '\u2014', ndash: '\u2013', hellip: '\u2026', middot: '\u00b7', bull: '\u2022', laquo: '\u00ab', raquo: '\u00bb',
  copy: '\u00a9', reg: '\u00ae', trade: '\u2122', euro: '\u20ac', pound: '\u00a3', yen: '\u00a5', cent: '\u00a2',
  deg: '\u00b0', times: '\u00d7', divide: '\u00f7', frac12: '\u00bd', shy: '', thinsp: '\u2009', ensp: '\u2002', emsp: '\u2003',
  eacute: '\u00e9', egrave: '\u00e8', aacute: '\u00e1', agrave: '\u00e0', iacute: '\u00ed', oacute: '\u00f3', uacute: '\u00fa',
  auml: '\u00e4', ouml: '\u00f6', uuml: '\u00fc', szlig: '\u00df', ntilde: '\u00f1', ccedil: '\u00e7', ecirc: '\u00ea',
};

/** Decode XML, numeric and the common named HTML entities. Unknown names are left as written. */
export function decodeHtml(s) {
  if (!s || s.indexOf('&') === -1) return s;
  const named = s.replace(/&([a-z][a-z0-9]*);/gi, (m, n) => (Object.hasOwn(HTML_ENTITIES, n) ? HTML_ENTITIES[n] : m));
  return decodeEntities(named);
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'template', 'xmp', 'iframe']);
// opening <key> closes an open element of one of these kinds first (within the nearest block)
const CLOSES = {
  p: ['p'], li: ['li'], dt: ['dt', 'dd'], dd: ['dt', 'dd'], tr: ['tr', 'td', 'th'], td: ['td', 'th'], th: ['td', 'th'],
  option: ['option'], thead: ['tbody', 'tfoot'], tbody: ['thead', 'tbody', 'tfoot'],
};
const BLOCK_CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'div', 'dl', 'fieldset', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hr', 'main', 'nav', 'ol', 'pre', 'section', 'table', 'ul', 'figcaption', 'details']);
const SCOPE = new Set(['html', 'body', 'table', 'td', 'th', 'ul', 'ol', 'blockquote', 'div', 'section', 'article', 'main', 'figure', 'li']);

const ATTR = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function parseAttrs(src) {
  const attrs = {};
  ATTR.lastIndex = 0;
  let m;
  while ((m = ATTR.exec(src || ''))) {
    const k = m[1].toLowerCase();
    if (!(k in attrs)) attrs[k] = decodeHtml(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

const TAG = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[([\s\S]*?)\]\]>|<![^>]*>|<\?[^>]*>|<\/([a-zA-Z][\w:-]*)[^>]*>|<([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

export function parseHtml(input) {
  const src = String(input || '');
  const root = { tag: '#root', attrs: {}, children: [], parent: null };
  let cur = root;
  const text = (t) => { if (t) cur.children.push({ text: t, parent: cur }); };
  const open = (n) => { let x = cur; while (x) { if (x.tag === n) return x; x = x.parent; } return null; };
  const closeUpTo = (node) => { if (node && node.parent) cur = node.parent; };
  let last = 0;
  TAG.lastIndex = 0;
  let m;
  while ((m = TAG.exec(src))) {
    if (m.index > last) text(decodeHtml(src.slice(last, m.index)));
    last = TAG.lastIndex;
    if (m[1] !== undefined) { text(m[1]); continue; }
    if (m[2] !== undefined) { // end tag
      const name = m[2].toLowerCase();
      if (name === 'br') { cur.children.push({ tag: 'br', attrs: {}, children: [], parent: cur }); continue; }
      closeUpTo(open(name));
      continue;
    }
    if (m[3] === undefined) continue; // comment, doctype, processing instruction
    const name = m[3].toLowerCase();
    const selfClose = /\/\s*$/.test(m[4] || '');
    // implied end tags
    const closes = CLOSES[name] || (BLOCK_CLOSES_P.has(name) ? ['p'] : null);
    if (closes) {
      for (let x = cur; x && x !== root; x = x.parent) {
        if (closes.includes(x.tag)) { cur = x.parent; break; }
        if (SCOPE.has(x.tag)) break;
      }
    }
    const node = { tag: name, attrs: parseAttrs((m[4] || '').replace(/\/\s*$/, '')), children: [], parent: cur };
    cur.children.push(node);
    if (VOID.has(name) || selfClose) continue;
    if (RAW.has(name)) {
      const end = new RegExp(`</${name}\\s*>`, 'ig');
      end.lastIndex = last;
      const e = end.exec(src);
      const body = src.slice(last, e ? e.index : src.length);
      if (body) node.children.push({ text: name === 'title' || name === 'textarea' ? decodeHtml(body) : body, parent: node });
      last = e ? end.lastIndex : src.length;
      TAG.lastIndex = last;
      continue;
    }
    cur = node;
  }
  if (last < src.length) text(decodeHtml(src.slice(last)));
  return root;
}

// ---- small helpers for walking the tree -----------------------------------------------------

export function* walk(node) {
  for (const c of node.children || []) {
    yield c;
    if (c.tag) yield* walk(c);
  }
}

export const elements = (node, pred = () => true) => [...walk(node)].filter((n) => n.tag && pred(n));

/** Visible text of a node (raw-text elements like <script> contribute nothing). */
export function textContent(node) {
  if (node.text !== undefined) return node.text;
  if (RAW.has(node.tag) && node.tag !== 'title') return '';
  let s = '';
  for (const c of node.children) s += textContent(c);
  return s;
}

export function remove(node) {
  const p = node.parent;
  if (!p) return;
  const i = p.children.indexOf(node);
  if (i > -1) p.children.splice(i, 1);
  node.parent = null;
}
