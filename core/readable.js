// Find the article in a web page and return it as clean HTML, or say in plain words why not.
// Works on the tree from html.js, so it runs anywhere and never executes the page.
// The result still goes through sanitize.js before it is shown.
import { parseHtml, elements, textContent, remove } from './html.js';
import { plainText, fold } from './search.js';

const JUNK_TAGS = new Set(['script', 'style', 'noscript', 'iframe', 'form', 'nav', 'header', 'footer', 'aside', 'button', 'input', 'select',
  'textarea', 'svg', 'canvas', 'template', 'object', 'embed', 'dialog', 'menu', 'label', 'link', 'meta', 'title', 'head']);
const JUNK_ROLES = new Set(['navigation', 'banner', 'complementary', 'contentinfo', 'search', 'dialog', 'alertdialog', 'menu', 'menubar']);
// whole words in class/id names (split on - _ and spaces) that mark clutter
const JUNK_WORDS = new Set(['ad', 'ads', 'advert', 'adverts', 'advertisement', 'advertising', 'sponsor', 'sponsored', 'promo', 'promotion',
  'share', 'sharing', 'social', 'related', 'recommended', 'recommendations', 'comment', 'comments', 'newsletter', 'subscribe',
  'signup', 'cookie', 'cookies', 'consent', 'gdpr', 'banner', 'sidebar', 'menu', 'nav', 'navbar', 'breadcrumb', 'breadcrumbs',
  'popup', 'modal', 'overlay', 'footer', 'header', 'masthead', 'outbrain', 'taboola', 'paywall', 'toolbar', 'tags', 'pagination']);
const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'figure', 'figcaption', 'table',
  'thead', 'tbody', 'tr', 'td', 'th', 'hr', 'dl', 'dt', 'dd', 'div', 'section', 'article', 'main']);
const KEEP = new Set(['p', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'em', 'i', 'strong', 'b', 'a', 'img',
  'figure', 'figcaption', 'br', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'sub', 'sup', 'dl', 'dt', 'dd', 'small', 'del', 'ins', 'cite', 'q']);
const CONTAINERS = new Set(['div', 'section', 'article', 'main', 'span', 'font', 'center', 'header', 'picture']);
const GATE = /(subscribe|subscription|sign in|log in|create (a )?free account|already a (subscriber|member)|to continue reading|this (article|content) is (for|available to) (subscribers|members))/i;

// author boxes and bylines: clutter in a reading view (the reader shows the author from the feed),
// but only when short, so a whole post that carries an "author" class is never thrown away
const BIO_WORDS = new Set(['author', 'authors', 'bio', 'byline', 'contributor', 'avatar']);
// text only for screen readers, such as "Image caption," labels
const SR_ONLY = /(^|\s)(visually-hidden|visuallyhidden|sr-only|screen-reader-text|screenreader-only|offscreen|a11y-hidden)(\s|$)/i;
// a link to the writer's profile page marks a byline or author bio
const AUTHOR_HREF = /\/(authors?|profiles?|people|contributors?|staff|writers?)\/[^/?#]+\/?(\?.*)?$/i;
/** Short blocks holding a link to an author page (bylines, bios). Found before other clean-up removes the link. */
function authorBlocks(root) {
  const out = new Set();
  for (const a of elements(root, (n) => n.tag === 'a' && AUTHOR_HREF.test((n.attrs.href || '').split('#')[0]))) {
    let block = null;
    for (let x = a.parent; x && x.tag && !['article', 'main', 'body', 'html'].includes(x.tag) && len(x) < 300; x = x.parent) {
      if (BLOCKS.has(x.tag) || CONTAINERS.has(x.tag)) block = x;
    }
    if (block) out.add(block);
  }
  return out;
}
const words = (n) => `${n.attrs.class || ''} ${n.attrs.id || ''}`.toLowerCase().split(/[\s_-]+/).filter(Boolean);
const isJunk = (n) =>
  JUNK_TAGS.has(n.tag) || JUNK_ROLES.has((n.attrs.role || '').toLowerCase()) || n.attrs['aria-hidden'] === 'true' ||
  'hidden' in n.attrs || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(n.attrs.style || '') ||
  (!['html', 'body', 'article', 'main'].includes(n.tag) && words(n).some((w) => JUNK_WORDS.has(w)) && !isContentName(n)) ||
  SR_ONLY.test(n.attrs.class || '') ||
  (!['html', 'body', 'article', 'main'].includes(n.tag) && words(n).some((w) => BIO_WORDS.has(w)) && !isContentName(n) && len(n) < 800);
// "article-body", "post-content", "entry-content" mention no junk words, but guard names like "header-image" inside content
const isContentName = (n) => /(article|entry|post|story)[\s_-]?(body|content|text)|articlebody/i.test(`${n.attrs.class || ''} ${n.attrs.id || ''} ${n.attrs.itemprop || ''}`);

const len = (n) => textContent(n).replace(/\s+/g, ' ').trim().length;
function linkDensity(n) {
  const all = len(n);
  if (!all) return 0;
  return elements(n, (x) => x.tag === 'a').reduce((s, a) => s + len(a), 0) / all;
}

function pageTitle(root) {
  const og = elements(root, (n) => n.tag === 'meta' && /^(og:title|twitter:title)$/i.test(n.attrs.property || n.attrs.name || ''))[0];
  if (og?.attrs.content) return og.attrs.content.trim();
  const t = elements(root, (n) => n.tag === 'title')[0];
  return t ? textContent(t).trim() : '';
}

/**
 * The element most likely to hold the article, and how it was found. A container the page itself
 * marks as the article body is trusted even when the post is short; plain <article> and <main>
 * need more text, because pages also use them for teasers and whole sections.
 */
function findArticle(root, excerptText = '') {
  const marked = elements(root, (n) => /articlebody/i.test(n.attrs.itemprop || '') || isContentName(n));
  const articles = elements(root, (n) => n.tag === 'article' || (n.attrs.role || '') === 'article');
  const paraText = (n) => elements(n, (x) => x.tag === 'p').reduce((s, p) => s + len(p), 0) || len(n);
  for (const [group, need, how] of [[marked, 40, 'marked'], [articles, 250, 'article'], [elements(root, (n) => n.tag === 'main' || (n.attrs.role || '') === 'main'), 250, 'main']]) {
    const best = group.map((n) => [n, paraText(n)]).sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] >= need) return { node: best[0], how };
  }
  // no markers: find where the feed's own opening words appear on the page
  const anchor = fold(excerptText).replace(/\s+/g, ' ').trim().slice(0, 60);
  if (anchor.length >= 30) {
    const has = (n) => fold(textContent(n)).replace(/\s+/g, ' ').includes(anchor);
    let at = has(root) ? root : null;
    while (at) {
      const deeper = at.children.find((c) => c.tag && has(c));
      if (!deeper) break;
      at = deeper;
    }
    while (at && at.parent && !CONTAINERS.has(at.tag) && at.tag !== 'td') at = at.parent; // from the paragraph up to its block
    if (at && at.tag && at !== root) return { node: at, how: 'anchored' };
  }
  // otherwise score blocks by the paragraphs they hold (the classic readability approach)
  const score = new Map();
  for (const p of elements(root, (n) => n.tag === 'p' || n.tag === 'pre' || n.tag === 'blockquote')) {
    const t = textContent(p).replace(/\s+/g, ' ').trim();
    if (t.length < 25) continue;
    const pts = 1 + (t.match(/,/g) || []).length + Math.min(Math.floor(t.length / 100), 3);
    if (p.parent && p.parent.tag) score.set(p.parent, (score.get(p.parent) || 0) + pts);
    if (p.parent?.parent?.tag) score.set(p.parent.parent, (score.get(p.parent.parent) || 0) + pts / 2);
  }
  let top = null, topScore = 0;
  for (const [n, sc] of score) {
    const s = sc * (1 - linkDensity(n));
    if (s > topScore) { top = n; topScore = s; }
  }
  return top ? { node: top, how: 'scored' } : null;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => esc(s).replace(/"/g, '&quot;');
function absolute(u, base) {
  try { const x = new URL(u, base); return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : null; } catch { return null; }
}

/** Serialise kept elements; unwrap containers; wrap loose inline runs in <p>. */
function serialise(node, base) {
  const inline = (n) => n.text !== undefined || (!BLOCKS.has(n.tag) && !CONTAINERS.has(n.tag)) || (n.tag === 'span' || n.tag === 'font');
  const one = (n) => {
    if (n.text !== undefined) return esc(n.text);
    const kids = () => n.children.map(one).join('');
    if (CONTAINERS.has(n.tag)) return blockKids(n);
    if (!KEEP.has(n.tag)) return kids();
    if (n.tag === 'img') {
      const src = absolute(n.attrs['data-src'] || n.attrs['data-lazy-src'] || n.attrs['data-original'] || n.attrs.src || '', base);
      return src ? `<img src="${escAttr(src)}" alt="${escAttr(n.attrs.alt || '')}">` : '';
    }
    if (n.tag === 'br' || n.tag === 'hr') return `<${n.tag}>`;
    if (n.tag === 'a') {
      const href = absolute(n.attrs.href || '', base);
      return href ? `<a href="${escAttr(href)}">${kids()}</a>` : kids();
    }
    return `<${n.tag}>${kids()}</${n.tag}>`;
  };
  const blockKids = (n) => {
    let out = '', run = '';
    const flush = () => { if (run.replace(/<br>/g, '').trim()) out += `<p>${run.trim()}</p>`; run = ''; };
    for (const c of n.children) {
      if (inline(c)) run += one(c);
      else { flush(); out += one(c); }
    }
    flush();
    return out;
  };
  return blockKids(node);
}

/**
 * Extract the article from a page.
 * Returns { ok: true, html, text, title } or { ok: false, reason } with a plain-words reason.
 * `excerpt` is the feed's own text: if the page has no more than that, it says so.
 */
export function extractArticle(pageHtml, { baseUrl = '', excerpt = '', title: feedTitle = '' } = {}) {
  const root = parseHtml(pageHtml);
  const title = pageTitle(root);
  const all = len(root);
  for (const n of authorBlocks(root)) if (n.parent) remove(n);
  for (const n of elements(root, isJunk)) if (n.parent) remove(n);
  const found = findArticle(root, plainText(excerpt));
  const art = found?.node;
  if (!art) {
    return { ok: false, reason: GATE.test(textContent(root)) && all < 6000
      ? 'The page asks you to subscribe or log in before it shows the article.'
      : "Couldn't find the article text on that page. It may need a login, or build its text with scripts, which the reader doesn't run." };
  }
  // inside the article: drop link lists, empty boxes, the page's own copy of the headline
  for (const n of elements(art, (x) => BLOCKS.has(x.tag) || CONTAINERS.has(x.tag))) {
    if (!n.parent) continue;
    const l = len(n);
    const imgs = elements(n, (x) => x.tag === 'img').length;
    const bareUrl = l > 0 && l < 200 && /^\s*https?:\/\/\S+\s*$/.test(textContent(n));
    if ((l < 200 && linkDensity(n) > 0.5 && n.tag !== 'p') || (!l && !imgs && n.tag !== 'hr') || bareUrl) remove(n);
  }
  // the reader shows the headline itself: drop the page's copy (titles often add " | Site name")
  const norm = (t) => t.replace(/\s+/g, ' ').trim().toLowerCase();
  const names = [feedTitle, title].filter(Boolean).map(norm);
  const isHeadline = (h) => { const t = norm(textContent(h)); return !!t && names.some((n) => n === t || n.startsWith(`${t} `) || n.startsWith(`${t}|`) || n.startsWith(`${t} -`)); };
  const first = elements(art, (x) => /^h[1-3]$/.test(x.tag))[0];
  if (first && isHeadline(first)) remove(first);
  for (const h of elements(art, (x) => x.tag === 'h1')) if (h.parent) h.tag = 'h2';
  const html = serialise(art, baseUrl);
  const text = plainText(html);
  const feedLen = plainText(excerpt).length;
  // checked first: a short post that the feed already carries whole is not a failure
  if (feedLen && text.length <= feedLen * 1.1) return { ok: true, same: true, html, text, title, reason: 'The feed already includes this article in full.' };
  if (text.length < (found.how === 'marked' || found.how === 'anchored' ? 40 : 250)) {
    return { ok: false, reason: GATE.test(text + textContent(root).slice(0, 4000))
      ? 'The page asks you to subscribe or log in before it shows the article.'
      : "That page doesn't have enough article text to show. It may be mostly pictures or video." };
  }
  return { ok: true, html, text, title };
}

/** For checking extraction on real pages (scripts/check-directory.mjs): why paragraphs were dropped, and what was chosen. */
export function explainExtraction(pageHtml, { excerpt = '', find = '' } = {}) {
  const root = parseHtml(pageHtml);
  // where a piece of text sits: the chain of elements around it, innermost first
  let where = null;
  if (find) {
    const node = [...elements(root, () => true)].find((n) => n.children.some((c) => c.text !== undefined && c.text.includes(find)));
    if (node) { where = []; for (let x = node; x && x.tag && where.length < 8; x = x.parent) where.push(`${x.tag}${x.attrs.class ? '.' + String(x.attrs.class).trim().split(/\s+/).slice(0, 2).join('.') : ''}`); }
  }
  const name = (n) => `${n.tag}${n.attrs.id ? '#' + n.attrs.id : ''}${n.attrs.class ? '.' + String(n.attrs.class).trim().split(/\s+/).slice(0, 3).join('.') : ''}${n.attrs.role ? '[role=' + n.attrs.role + ']' : ''}`;
  const paras = elements(root, (n) => n.tag === 'p').map((p) => [p, len(p)]).filter(([, l]) => l >= 25).sort((a, b) => b[1] - a[1]);
  const dropped = [];
  for (const [p, l] of paras.slice(0, 5)) {
    let by = null;
    for (let x = p; x && x.tag; x = x.parent) if (isJunk(x)) by = name(x);
    dropped.push({ chars: l, removedBy: by });
  }
  for (const n of elements(root, isJunk)) if (n.parent) remove(n);
  const found = findArticle(root, plainText(excerpt));
  const marked = elements(root, (n) => /articlebody/i.test(n.attrs.itemprop || '') || isContentName(n)).slice(0, 4).map((n) => `${name(n)}:${len(n)}`);
  return { where, marked, paragraphs: paras.length, longest: dropped, chosen: found ? `${name(found.node)} (${found.how})` : null, chosenChars: found ? len(found.node) : 0 };
}
