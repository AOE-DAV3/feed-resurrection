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
- **Quota**: budget 90 000 bytes (limit 102 400), 8 192 per item (value + key). If over budget, drop oldest read hashes in steps until it fits. Feeds are never dropped. If feeds alone do not fit, nothing is written and the user sees an error.
- **Read hash**: first 6 bytes of SHA-256(article identity) as base64url (8 chars).
- **Merge**: feed list, folders and stars follow the newer `updated`; read marks are a union. Known limitation: marking *unread* does not travel to other devices.
- **Key transfer**: pairing code (base32 of the 32 raw key bytes, grouped, with checksum). QR was considered and left out; a camera scan can't be tested here and `BarcodeDetector` is not available on every Chrome platform.
- **Permissions**: `host_permissions` for http(s) so extension pages can fetch feeds cross-origin. `storage`, `unlimitedStorage`.
- **Demo snapshots** are raw XML strings. A scheduled GitHub Action refreshes them. If a snapshot is flagged `synthetic`, the page says so.
- **Thresholds are inclusive**: a news feed 7 days silent is dead; 3 days is quiet.
