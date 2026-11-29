import { parseXml, child } from './xml.js';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** feeds: [{url, title, folder}] -> OPML 2.0 text. Folders become outline groups. */
export function exportOpml(feeds, title = 'Feed Resurrection subscriptions') {
  const line = (f, pad) => `${pad}<outline type="rss" text="${esc(f.title || f.url)}" title="${esc(f.title || f.url)}" xmlUrl="${esc(f.url)}"${f.siteUrl ? ` htmlUrl="${esc(f.siteUrl)}"` : ''}/>`;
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
  return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head><title>${esc(title)}</title></head>\n  <body>\n${body}\n  </body>\n</opml>\n`;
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
        feeds.push({ url, title: label, folder });
      } else {
        walk(o, label || folder);
      }
    }
  };
  if (body) walk(body, '');
  return report ? { feeds, skipped, repeated } : feeds;
}
