// Browser-review helper, not shipped. Injected into a page, it checks every visible piece of text
// against the real colour behind it (see-through layers are blended up the tree) using the WCAG 2
// contrast formula: 4.5:1 for normal text, 3:1 for large text (24px, or 18.66px bold). Input fields
// must also have a border that stands out from what is around them (3:1), and placeholders count as text.
window.__contrastAudit = function contrastAudit() {
  const parse = (c) => {
    const m = /rgba?\(([^)]+)\)/.exec(c || '');
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const over = (top, under) => {
    const a = top.a + under.a * (1 - top.a);
    if (!a) return { r: 0, g: 0, b: 0, a: 0 };
    const mix = (k) => (top[k] * top.a + under[k] * under.a * (1 - top.a)) / a;
    return { r: mix('r'), g: mix('g'), b: mix('b'), a };
  };
  const lum = ({ r, g, b }) => {
    const ch = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
  };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const hex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

  // the colour behind an element: its own background blended over every ancestor's
  const backdrop = (el) => {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== 'none' && !/url\(/.test(cs.backgroundImage)) return { gradient: true };
      const bg = parse(cs.backgroundColor);
      if (bg && bg.a > 0) layers.push(bg);
      if (bg && bg.a >= 1) break;
    }
    let out = parse(getComputedStyle(document.documentElement).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
    if (out.a < 1) out = over(out, getComputedStyle(document.documentElement).colorScheme.includes('dark') ? { r: 18, g: 18, b: 18, a: 1 } : { r: 255, g: 255, b: 255, a: 1 });
    for (let i = layers.length - 1; i >= 0; i--) out = over(layers[i], out);
    return out;
  };
  const visible = (el) => {
    if (el.closest('[hidden],[aria-hidden="true"]')) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const path = (el) => {
    const bits = [];
    for (let n = el; n && n !== document.body && bits.length < 4; n = n.parentElement) {
      bits.unshift(n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\s+/)[0] : ''));
    }
    return bits.join(' > ');
  };

  const failures = [];
  let checked = 0;
  const checkText = (el, color, label, text) => {
    const fg = parse(color);
    if (!fg) return;
    const bg = backdrop(el);
    if (bg.gradient) return;
    const cs = getComputedStyle(el);
    const size = parseFloat(cs.fontSize);
    const bold = Number(cs.fontWeight) >= 700;
    const large = size >= 24 || (bold && size >= 18.66);
    const need = large ? 3 : 4.5;
    const shown = over({ ...fg, a: fg.a * Number(cs.opacity || 1) }, bg);
    const r = ratio(shown, bg);
    checked++;
    if (r < need - 0.005) failures.push({ where: path(el), what: label, text: text.slice(0, 40), ratio: +r.toFixed(2), need, fg: hex(shown), bg: hex(bg) });
  };

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walker.nextNode()) {
    const t = walker.currentNode;
    const el = t.parentElement;
    if (!el || !t.nodeValue.trim() || seen.has(el) || ['SCRIPT', 'STYLE', 'OPTION', 'NOSCRIPT'].includes(el.tagName)) continue;
    seen.add(el);
    if (!visible(el)) continue;
    if (el.closest('button:disabled, [aria-disabled="true"]')) continue; // inactive controls are exempt
    checkText(el, getComputedStyle(el).color, 'text', t.nodeValue.trim());
  }

  for (const f of document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=hidden]), select, textarea')) {
    if (!visible(f) || f.disabled) continue;
    const cs = getComputedStyle(f);
    if (f.value && f.tagName !== 'SELECT') checkText(f, cs.color, 'field text', f.value);
    if (f.tagName === 'SELECT') checkText(f, cs.color, 'select text', f.options[f.selectedIndex]?.text || '');
    if (f.placeholder && !f.value) checkText(f, getComputedStyle(f, '::placeholder').color, 'placeholder', f.placeholder);
    const border = parse(cs.borderTopColor);
    const around = backdrop(f.parentElement);
    const inside = backdrop(f);
    if (border && !around.gradient && parseFloat(cs.borderTopWidth) > 0) {
      const edge = over(border, around);
      const r = Math.max(ratio(edge, around), ratio(inside, around));
      checked++;
      if (r < 3 - 0.005) failures.push({ where: path(f), what: 'field edge', text: f.placeholder || f.value || f.tagName, ratio: +r.toFixed(2), need: 3, fg: hex(edge), bg: hex(around) });
    }
  }
  return { checked, failures, theme: document.documentElement.getAttribute('data-theme') || 'system', scheme: getComputedStyle(document.documentElement).colorScheme };
};
