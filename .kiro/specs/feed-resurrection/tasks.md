# Feed Resurrection — Tasks

- [x] 1. Core libs: xml.js, feed.js (parse + dates), health.js — tests in test/health.test.js
- [x] 2. Crypto + sync (encrypt before write, chunking, shrink, merge) — tests in test/sync.test.js, including "no plaintext in sync store"
- [x] 3. OPML, encrypted backup, sanitizer — test/opml.test.js (sanitizer needs a DOM; checked by review)
- [x] 4. Store (IndexedDB), fetcher, background worker
- [x] 5. Reader page, popup, settings page
- [x] 6. Demo page, snapshot tooling, zip build, Pages workflow — test/demo.test.js, test/render.test.js
- [ ] 7. Capture real snapshots (`npm run snapshots`, needs internet) and add demo/demo-video.mp4
- [ ] 8. Manual pass in Chrome/Edge: load unpacked, add a feed, sync between two profiles
