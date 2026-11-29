# Feed Resurrection — Design

## Layout
```
extension/            MV3 extension (load unpacked)
  manifest.json
  background.js       service worker: key generation on install, sync pull on change
  lib/                dependency-free ES modules, shared with the demo and tests
    xml.js            small tolerant XML tree parser (no DOMParser, so it runs in workers, Node, pages)
    feed.js           RSS/Atom/RDF -> {title, items[]}; parseDate
    health.js         pure scoring
    crypto.js         AES-GCM, key import/export, pairing code, PBKDF2 backup crypto, short hashes
    sync.js           build payload -> shrink to fit -> encrypt -> chunk -> storage.sync
    store.js          IndexedDB (feeds, articles, state)
    opml.js, backup.js, sanitize.js, fetcher.js
  popup/ reader/ options/
demo/                 static page + data/snapshots.js (generated)
scripts/              snapshot-feeds.mjs, build-zip.mjs
test/                 node --test
```

## Key decisions
- **Own XML parser.** `DOMParser` is not in service workers or Node. A small tokenizer keeps one parser for all environments and makes tests trivial.
- **Dates**: `parseDate` handles RFC 822 (incl. zone names) and ISO 8601, returns epoch ms or `null`. Sorting only ever uses epoch ms.
- **Health is pure**: `assess(feed, kind, now)`. `now` is a parameter so a snapshot is judged as of its capture time and the demo does not age into "dead".
- **Penalties**: dead 60, quiet 10, spam 25, volume 15. Verdict: >= 80 Healthy, 50-79 Mixed, < 50 Poor.
- **Posts/day** = items / max(span of item dates, 1 day).
- **Tracking pixel** = `<img>` sized 0/1 px, or from a known tracker host/path pattern.
- **Sync format**: state JSON -> gzip -> AES-GCM (random 96-bit IV) -> base64 -> split into chunks <= 7000 chars stored under `fr.0 … fr.N`. There is no plain metadata; the reader lists keys with prefix `fr.` and reassembles.
- **Quota**: budget 90 000 bytes (limit 102 400), 8 192 per item (value + key). If over budget, drop the oldest marks until it fits. Feeds are never dropped. If Chrome still rejects the write for quota, clear our old copy and retry at 75/50/25/10 % budgets. If nothing fits, restore the previous copy and tell the user. If feeds alone do not fit, nothing is written.
- **Read hash**: first 6 bytes of SHA-256(article identity) as base64url (8 chars).
- **Read/unread marks (round 2)**: each mark is `[hash, read 1/0, minute]`, packed as one short string (8 + 1 + about 5 chars). Merge keeps the latest mark per article, ties go to read. A device's own repeated toggles get strictly increasing times, even within a minute.
- **Merge**: feed list, folders and stars follow the newer `updated`; read/unread marks merge per article (latest wins).
- **Pairing joins, it doesn't overwrite (round 2)**: adopting a key unions the synced feed list with the new device's local feeds. A newest-wins merge here let a fresh install replace the real feed list on every device; the device tests caught it.
- **Key transfer**: pairing code (base32 of the 32 raw key bytes plus a 2-byte checksum, grouped). Round 2 adds a QR code of `FR1:` + that code, drawn by `lib/qr.js` (byte mode, level M, versions 1 to 6, written from the standard). Scanning uses the browser's `BarcodeDetector`; where it is missing the Scan button is disabled with a plain reason and the typed code is the fallback.
- **Permissions**: `host_permissions` for http(s) so extension pages can fetch feeds cross-origin. `storage`, `unlimitedStorage`, `alarms` (hourly refresh), `notifications` (revival notice, off by default).
- **Revival rule**: new post's date minus the newest previously saved date >= the kind's dead line, and the new post is under 7 days old. Checked after each refresh that added articles.
- **Posts/day (round 2 fix)**: (N - 1) / span for spans of a day or more, rounded to 3 decimals, so a feed posting exactly 50 a day reads 50, not 50.03.
- **Demo snapshots** are raw XML strings. A scheduled GitHub Action refreshes them. If a snapshot is flagged `synthetic`, the page says so.
- **Thresholds are inclusive**: a news feed 7 days silent is dead; 3 days is quiet.

## Round 3 additions
- **Storage layout 2.** `articles` (full HTML, read one at a time), `heads` (small per-article rows: title, source, dates, tracking-pixel count), `texts` (folded search text), plus a `gen` number in `meta` bumped by every article write. Each page keeps heads and texts in memory and re-reads them only when `gen` moves, so changes from other pages and the background worker are picked up. A one-time migration builds heads and texts from a version-1 database.
- **Search** (`lib/search.js`): fold = NFKD, strip marks, lower case, plain quotes; an ASCII fast path gives identical results. Ranges are mapped back to the original text so highlights cover accented letters. Search text is read one feed at a time and warmed when the reader is idle.
- **Dashboard** (`lib/dashboard.js`, `lib/healthlog.js`): scores from heads; `health.history` on the feed row, one point per day, 60 days, never synced; trend against the oldest point in the last 30 days.
- **Theme**: `data-theme` on `<html>`, set by a classic script in `<head>` from localStorage before first paint; dark variables in two identical blocks (chosen, and system with no choice).
- **Accessibility**: the list is a listbox with a roving tabindex; open(i, { focus }) decides where focus goes; refresh and toggles save and restore focus; actions are announced through one polite live region; shortcuts can be switched off (`fr-keys`).
- **Paging**: 500 rows per page, `limit + 1` to know if there are more; 1,000 articles kept per feed.

## Round 4 additions
- **Saves** replace stars: meta.saves { id: [v, t, info] } like read marks, with info { t, l, s, d, o } (title, link, source, date, exact save time). Synced as [id, v, t, info], merged per article. Old `starred` lists (local and from older sync copies) become saves.
- **Folders**: `lib/folders.js` (name rules, sidebar grouping, Unfiled); store `addFolder/renameFolder/deleteFolder/moveFeed`; folder structure syncs with the feed list.
- **Full text**: `lib/html.js` (forgiving HTML parser), `lib/readable.js` (remove clutter; choose the article: marked body, <article>, <main>, the block holding the feed's own words, then paragraph scoring; serialise an allow-list), `fetchPage` (HTML only, no cookies). Stored on the article as `full`; heads and search text include it.
- **Directory**: `scripts/directory-candidates.mjs` → `scripts/check-directory.mjs` on GitHub Actions → `extension/lib/directory.js` (only candidates that passed every run). A weekly workflow re-checks the published list.
- **Reading time**: `lib/readtime.js`, 230 words a minute plus 500 CJK characters a minute; stored as `rt` in heads (layout 3).
- **Share**: `lib/share.js`; Copy link always, Share… only when `navigator.share` exists.
