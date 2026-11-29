// Turns untrusted feed HTML into a safe DocumentFragment. Needs a DOM (reader page, not the worker).
// Allow-list approach: anything not named here is unwrapped or dropped.
import { countTrackingPixels } from './health.js';

const ALLOWED = new Set(['a', 'p', 'br', 'hr', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'em', 'i', 'strong', 'b', 'u', 's', 'sub', 'sup',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'img', 'figure', 'figcaption', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'div', 'span', 'small', 'del', 'ins', 'audio', 'source']);
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'select', 'textarea', 'svg', 'math', 'link', 'meta', 'base', 'noscript', 'template', 'video']);

function safeUrl(value, base, schemes) {
  try {
    const u = new URL(value, base || undefined);
    return schemes.includes(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

export function sanitizeHtml(html, baseUrl = '') {
  const src = new DOMParser().parseFromString(String(html || ''), 'text/html'); // inert: nothing loads or runs
  const frag = document.createDocumentFragment();

  const copy = (node, into) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) {
        into.appendChild(document.createTextNode(n.nodeValue));
        continue;
      }
      if (n.nodeType !== 1) continue;
      const tag = n.localName;
      if (DROP_WITH_CONTENT.has(tag)) continue;
      if (!ALLOWED.has(tag)) {
        copy(n, into); // unwrap
        continue;
      }
      if (tag === 'img') {
        if (countTrackingPixels(n.outerHTML) > 0) continue; // never load tracking pixels
        const src2 = safeUrl(n.getAttribute('src') || '', baseUrl, ['http:', 'https:']);
        if (!src2) continue;
        const img = document.createElement('img');
        img.src = src2;
        img.alt = n.getAttribute('alt') || '';
        img.referrerPolicy = 'no-referrer';
        img.loading = 'lazy';
        into.appendChild(img);
        continue;
      }
      if (tag === 'source') continue;
      if (tag === 'audio') {
        const href = safeUrl(n.getAttribute('src') || (n.querySelector('source') || n).getAttribute('src') || '', baseUrl, ['http:', 'https:']);
        if (!href) continue;
        const a = document.createElement('audio');
        a.controls = true;
        a.preload = 'none';
        a.src = href;
        into.appendChild(a);
        continue;
      }
      const el = document.createElement(tag);
      if (tag === 'a') {
        const href = safeUrl(n.getAttribute('href') || '', baseUrl, ['http:', 'https:', 'mailto:']);
        if (href) {
          el.href = href;
          el.target = '_blank';
          el.rel = 'noopener noreferrer';
        }
      }
      copy(n, el);
      into.appendChild(el);
    }
  };
  copy(src.body, frag);
  return frag;
}

/** Plain text for search indexing and previews. */
export function toPlainText(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  doc.querySelectorAll('script,style').forEach((e) => e.remove());
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
}
