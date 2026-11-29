import { parseXml, child } from './xml.js';
import { KINDS } from './health.js';

/** Namespace for the one extra attribute we write (the feed's kind). Other readers ignore it. */
export const FR_NS = 'https://github.com/AOE-DAV3/feed-resurrection#opml';

// Escape for an XML attribute or text, and drop characters XML 1.0 forbids (control codes some feeds put in titles).
const esc = (s) => String(s ?? '')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  .replace(/\t/g, '&#9;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;');

/**
 * feeds: [{url, title, folder, kind, siteUrl}] -> OPML 2.0 text. Folders become outline groups.
 * Each feed's kind is kept in an fr:kind attribute so a re-import restores it.
 */
export function exportOpml(feeds, { title = 'Feed Resurrection subscriptions', now = Date.now() } = {}) {
  const line = (f, pad) => {
    const name = esc(f.title || f.url);
    const kind = KINDS.includes(f.kind) ? ` fr:kind="${f.kind}"` : '';
    return `${pad}<outline type="rss" text="${name}" title="${name}" xmlUrl="${esc(f.url)}"${f.siteUrl ? ` htmlUrl="${esc(f.siteUrl)}"` : ''}${kind}/>`;
  };
  const byFolder = new Map();
  const loose = [];
  for (const f of feeds) {
    if (f.folder) {
      if (!byFolder.has(f.folder)) byFolder.set(f.folder, []);
      byFolder.get(f.folder).push(f);
    } else loose.push(f);
  }
  const body = [
    ...[...byFolder].map(([name, list]) => `    <outline text="${esc(name)}" title="${esc(name)}">\n${list.map((f) => line(f, '      ')).join('\n')}\n    </outline>`),
    ...loose.map((f) => line(f, '    ')),
  ].join('\n');
  const created = new Date(now).toUTCString();
  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0" xmlns:fr="${FR_NS}">
  <head>
    <title>${esc(title)}</title>
    <dateCreated>${created}</dateCreated>
    <docs>https://opml.org/spec2.opml</docs>
  </head>
  <body>
${body}
  </body>
</opml>
`;
}

/** feed-resurrection-2026-11-29.opml */
export function opmlFileName(now = Date.now()) {
  return `feed-resurrection-${new Date(now).toISOString().slice(0, 10)}.opml`;
}

/**
 * The address a feed is known by: http(s) only, with a host, no #fragment, host in lower case.
 * Returns null for anything that can't be a feed address (javascript:, data:, file:, relative, junk).
 */
export function canonicalFeedUrl(raw) {
  const s = String(raw || '').trim();
  if (!/^https?:\/\//i.test(s)) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (!u.hostname) return null;
  u.hash = '';
  return u.href;
}

/**
 * OPML text -> [{url, title, folder}]. Nested groups use the nearest group's name.
 * A feed listed more than once (after canonicalFeedUrl) keeps its first appearance. Unusable addresses
 * are skipped. With { report: true } returns { feeds, skipped, repeated } so the user can be told what happened.
 */
export function importOpml(text, { report = false } = {}) {
  const root = child(parseXml(text), 'opml');
  if (!root) throw new Error('This is not an OPML file');
  const body = child(root, 'body');
  const feeds = [];
  const seen = new Set();
  let skipped = 0, repeated = 0;
  const walk = (node, folder) => {
    for (const o of node.children) {
      if (o.name !== 'outline') continue;
      const raw = (o.attrs.xmlurl || '').trim();
      const label = o.attrs.title || o.attrs.text || '';
      if (raw) {
        const url = canonicalFeedUrl(raw);
        if (!url) { skipped++; continue; }
        if (seen.has(url)) { repeated++; continue; }
        seen.add(url);
        const kind = o.attrs['fr:kind'];
        feeds.push(KINDS.includes(kind) ? { url, title: label, folder, kind } : { url, title: label, folder });
      } else {
        walk(o, label || folder);
      }
    }
  };
  if (body) walk(body, '');
  return report ? { feeds, skipped, repeated } : feeds;
}
