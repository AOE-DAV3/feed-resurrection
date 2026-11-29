# Feed Resurrection — Tasks

## Round 1
- [x] 1. Core libs: xml.js, feed.js (parse + dates), health.js — test/health.test.js
- [x] 2. Crypto + sync (encrypt before write, chunking, shrink, merge) — test/sync.test.js
- [x] 3. OPML, encrypted backup, sanitizer — test/opml.test.js
- [x] 4. Store (IndexedDB), fetcher, background worker
- [x] 5. Reader page, popup, settings page
- [x] 6. Demo page, snapshot tooling, zip build, Pages workflow — test/demo.test.js, test/render.test.js
- [x] 7. Root redirect; video element only when the file exists

## Round 2 (one feature at a time; full suite green before the next)
- [x] 1a. QR key transfer, typed code as fallback — test/qr.test.js, test/wiring.test.js (52 green)
- [x] 1b. Unread syncs too — test/devices.test.js; fixed pairing overwriting the feed list (60 green)
- [x] 1c. notifications permission: optional revival notice, off by default — test/revival.test.js (67 green)
- [x] 2. Graveyard years verified (AOL Reader 3 Jan 2018 confirmed), list put in date order (68 green)
- [x] 3. Hard-case tests: malformed feeds, 2,000-item feed, OPML repeats and bad URLs, quota exhaustion, offline — test/hardcases.test.js; fixed posts/day, OPML canonical URLs, quota retry (89 green)
- [x] 4. Polish pass in a real Chromium: error wording, empty states, keyboard, narrow layout, install steps — test/fetcher.test.js, test/ui.test.js (100 green)
- [x] 5. WRITEUP-KIRO.md
- [x] 6. Final acceptance check, commit, push, Pages deploy

## Round 3 (one feature at a time; full suite green before the next)
- [x] 1. Search across all feeds, newest first, highlighted, offline — test/search.test.js (116 green)
- [x] 2. Feed health dashboard with daily history — test/dashboard.test.js (127 green)
- [x] 3. OPML export from the reader, kinds kept — test/opml-export.test.js (135 green)
- [x] 4. Dark mode with system default and toggle; contrast audit in Chromium — test/theme.test.js (142 green)
- [x] 5. Accessibility pass; keyboard and name audit in Chromium — test/a11y.test.js (150 green)
- [x] 6. Performance pass, measured before and after — test/perf.test.js (159 green)
- [x] 7. Write-up credits (rounds 1 and 2; round 3 figure from the user)
- [x] 8. Final acceptance check, commit, push, Pages deploy

## Open
- [ ] Real feed snapshots in the repo (CI captures them at deploy; the committed file is placeholder data)
- [ ] demo/demo-video.mp4
- [ ] Load the extension unpacked in real Chrome/Edge; sync two signed-in profiles; scan the pairing QR with a real camera
- [ ] Screen-reader pass with NVDA, JAWS or VoiceOver
- [ ] Round 3 credits figure in WRITEUP-KIRO.md
