// Browser-review helper, not shipped. Injected into a page:
//   __a11yNames()    every visible control must have an accessible name (what a screen reader says)
//   __a11yFocused()  describes document.activeElement and whether a focus ring is drawn on it
window.__a11yName = function name(el) {
  const text = (n) => (n ? n.textContent.replace(/\s+/g, ' ').trim() : '');
  if (el.getAttribute('aria-labelledby')) return el.getAttribute('aria-labelledby').split(/\s+/).map((id) => text(document.getElementById(id))).join(' ').trim();
  if (el.getAttribute('aria-label')) return el.getAttribute('aria-label').trim();
  if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l && text(l)) return text(l); }
  const wrap = el.closest('label');
  if (wrap && wrap !== el) {
    const clone = wrap.cloneNode(true);
    clone.querySelectorAll('select, input, textarea').forEach((n) => n.remove());
    if (text(clone)) return text(clone);
  }
  if (['BUTTON', 'A', 'SUMMARY', 'LI', 'OPTION'].includes(el.tagName) || el.getAttribute('role') === 'button') {
    const t = text(el) || [...el.querySelectorAll('img[alt]')].map((i) => i.alt).join(' ');
    if (t) return t;
  }
  if (el.getAttribute('title')) return el.getAttribute('title').trim();
  if (el.placeholder) return `(placeholder only) ${el.placeholder}`;
  return '';
};

const visibleEl = (el) => {
  if (el.closest('[hidden],[aria-hidden="true"]')) return false;
  const cs = getComputedStyle(el);
  if (cs.visibility === 'hidden' || cs.display === 'none') return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};
const describe = (el) => {
  if (!el || el === document.body) return 'BODY';
  return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : '');
};

window.__a11yNames = function a11yNames() {
  const out = [];
  const sel = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [role=button]';
  for (const el of document.querySelectorAll(sel)) {
    if (!visibleEl(el)) continue;
    const n = window.__a11yName(el);
    out.push({ el: describe(el), name: n, ok: !!n && !n.startsWith('(placeholder only)') });
  }
  return { total: out.length, missing: out.filter((o) => !o.ok) };
};

window.__a11yFocused = function a11yFocused() {
  const el = document.activeElement;
  if (!el || el === document.body) return { el: 'BODY', ring: false, name: '' };
  const cs = getComputedStyle(el);
  const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
  const shadow = cs.boxShadow && cs.boxShadow !== 'none';
  // a ring that is cut off by a scrolling parent can't be seen: check the clip of the nearest scroller
  let clipped = false;
  const r = el.getBoundingClientRect();
  // how far the ring reaches outside the element: width plus offset (a negative offset draws it inside)
  const off = Math.max(0, (parseFloat(cs.outlineWidth) || 0) + (parseFloat(cs.outlineOffset) || 0));
  for (let p = el.parentElement; p; p = p.parentElement) {
    const pcs = getComputedStyle(p);
    if (/(auto|scroll|hidden)/.test(pcs.overflowY + pcs.overflowX)) {
      const pr = p.getBoundingClientRect();
      if (outline && off > 0 && (r.left - off < pr.left - 0.5 || r.right + off > pr.right + 0.5)) clipped = true;
      break;
    }
  }
  return { el: describe(el), ring: (outline || shadow) && !clipped, clipped, name: window.__a11yName(el) };
};
