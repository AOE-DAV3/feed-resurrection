// Small, tolerant XML tree parser. No DOMParser, so it runs in service workers,
// extension pages, the demo page and Node tests alike.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

export function decodeEntities(s) {
  if (!s || s.indexOf('&') === -1) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(code); } catch { return m; }
    }
    const name = e.toLowerCase();
    return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : m; // own keys only: "&constructor;" stays as written
  });
}

const TOKEN = new RegExp(
  [
    '<!--[\\s\\S]*?-->', // comment
    '<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>', // 1: cdata
    '<\\?[\\s\\S]*?\\?>', // processing instruction
    '<!DOCTYPE(?:[^>\\[]|\\[[\\s\\S]*?\\])*>', // doctype
    '<\\/([^\\s>]+)\\s*>', // 2: close tag
    '<([^\\s\\/>!?]+)((?:[^>"\']|"[^"]*"|\'[^\']*\')*?)(\\/?)>', // 3 name, 4 attrs, 5 selfclose
  ].join('|'),
  'gi'
);

const ATTR = /([^\s=\/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function parseAttrs(src) {
  const attrs = {};
  if (!src) return attrs;
  ATTR.lastIndex = 0;
  let m;
  while ((m = ATTR.exec(src))) attrs[m[1].toLowerCase()] = decodeEntities(m[2] !== undefined ? m[2] : m[3]);
  return attrs;
}

export function parseXml(input) {
  const src = String(input).replace(/^\uFEFF/, '');
  const root = { name: '#root', attrs: {}, children: [], text: '', parent: null };
  let cur = root;
  let last = 0;
  TOKEN.lastIndex = 0;
  let m;
  while ((m = TOKEN.exec(src))) {
    if (m.index > last) cur.text += decodeEntities(src.slice(last, m.index));
    last = TOKEN.lastIndex;
    if (m[1] !== undefined) {
      cur.text += m[1];
    } else if (m[2] !== undefined) {
      const name = m[2].toLowerCase();
      let n = cur;
      while (n && n.name !== name) n = n.parent;
      if (n && n.parent) cur = n.parent; // tolerate mismatched closes
    } else if (m[3] !== undefined) {
      const node = { name: m[3].toLowerCase(), attrs: parseAttrs(m[4]), children: [], text: '', parent: cur };
      cur.children.push(node);
      if (m[5] !== '/') cur = node;
    }
  }
  if (last < src.length) cur.text += decodeEntities(src.slice(last));
  return root;
}

export function child(node, ...names) {
  if (!node) return null;
  for (const c of node.children) if (names.includes(c.name)) return c;
  return null;
}

export function children(node, ...names) {
  return node ? node.children.filter((c) => names.includes(c.name)) : [];
}

export function textOf(node) {
  return node ? node.text.trim() : '';
}

// Serialise a node's children back to markup (used for Atom type="xhtml" content).
export function innerXml(node) {
  let out = node.text;
  for (const c of node.children) out += serialise(c);
  return out;
}

function serialise(n) {
  const attrs = Object.entries(n.attrs)
    .map(([k, v]) => ` ${k}="${v.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`)
    .join('');
  return `<${n.name}${attrs}>${innerXml(n)}</${n.name}>`;
}
