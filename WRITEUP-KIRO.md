# How Kiro built Feed Resurrection

Feed Resurrection is a private RSS reader for Chrome and Edge, plus a one-page demo. This note records what was built in one Kiro session, how it was built, what was checked, and what is still open. Every figure below comes from the session's own command output.

## What was built

**The extension** (Manifest V3, `extension/`, about 2,400 lines of JavaScript, no dependencies):

- A reader page, a popup and a settings page.
- It fetches RSS, Atom and RSS 1.0 feeds directly from each site. There is no server, proxy or account.
- Articles are saved in IndexedDB, so they can be read and searched offline. You can mark them read or unread, star them, and file feeds into folders.
- **Instant Feed Health.** It asks what the feed is (News, Blog, Podcast or Newsletter) and scores it on three things: whether it's alive, whether it's spammy, and whether you can keep up. The lines are the ones in the brief. It also shows the score for all four kinds and gives plain-words advice.
- **Private sync** through `chrome.storage.sync`. Everything is compressed, then AES-256-GCM encrypted on the device, and only then written. The key is made on install and kept in `chrome.storage.local`. It moves to a new computer once, by scanning a QR code or typing the same code.
- Read and unread marks are stored as 8-character hashes with a timestamp. If sync fills up, the oldest marks are dropped first, never the feed list, and the user is told.
- OPML import and export, and a passphrase-encrypted backup file, which is separate from sync.
- An optional "this feed is posting again" notification. It's off by default.

**The demo page** (`demo/`, a static page on GitHub Pages):

- The sections run in the brief's order: the problem, the checker, the dead readers, the same story two ways, the video, install.
- Three bundled feed snapshots make the checker work with no network. Up to three feeds merge into one timeline sorted by parsed date.
- The social-media side of the before/after is labelled as an illustrative mock-up on the panel itself.
- The video player appears only if the video file exists. Otherwise a written list shows.

**Left out on purpose**, as the brief required: duplicate detection, ad detection and 30-day read-rate analytics. A test scans every product file for any mention of them.

## How Kiro built it

1. **Spec first.** Before any code, Kiro wrote `.kiro/specs/feed-resurrection/requirements.md`, `design.md` and `tasks.md` from the brief. The judging criteria became acceptance examples. Two of them are "a blog last posted 90 days ago scores about 90" and "a future-dated post reads today".
2. **Then tasks, testing as it went.** The pure logic came first (XML and feed parsing, dates, scoring), each piece with tests. Sync and crypto followed, with a test that fails if any plain text reaches the sync store. Then storage, the user interface, and the demo.
3. **Round 2 ran one feature at a time.** At the user's instruction, each feature was built, then the full suite was run from scratch, and every failure was fixed before the next feature started.

The code was written in the session from the brief. The QR encoder was written from the QR Code standard's description and checked against the worked example in that standard.

## Session details

- **Environment:** Kiro Web, Vibe mode, model set to Auto. It was a Linux sandbox with Node 22. Outbound internet was blocked, except for web search.
- **Credits used:** not known to Kiro. The session doesn't show credit or billing figures to the agent, so no number is given here. Kiro's usage page shows the real figure.
- **Commits before this write-up:** `5d8c26d` (first build, 45 files) and `bc41fb3` (root redirect and video fix). Round 2 is pushed as a further commit.
- **GitHub:** creating the repository through the API failed with HTTP 403, because the connection could read but not create. The user created `AOE-DAV3/feed-resurrection`, and `git push` then worked.

### Test runs and results

| Point in the session | Full-suite result |
| --- | --- |
| End of round 1 | 32 passed, 0 failed |
| After the root redirect and video fix | 34 passed, 0 failed |
| Round 2, after 1b unread sync (marks format) | 35 passed, 0 failed |
| Round 2, after 1a QR transfer | 46 passed, 0 failed; 52 after page-wiring tests were added |
| Round 2, 1b two-device tests (first run) | 60 tests: 54 passed, 2 failed, 4 hung; after fixes: 60 passed, 0 failed |
| Round 2, after 1c notifications | 67 passed, 0 failed |
| Round 2, after 2 graveyard | 68 passed, 0 failed |
| Round 2, after 3 hard cases (first run) | 89 tests: 83 passed, 6 failed; after fixes: 89 passed, 0 failed |
| Round 2, after 4 polish | 100 passed, 0 failed |

The 1a and 1b rows interleave. The unread-sync change and the QR encoder were both written before the one-feature-at-a-time rule arrived. From that point the rule was applied: 1a was finished and green, then 1b's two-device tests were run, and so on. The 4 hung tests were caused by the test double, not the extension (see below).

The final suite has 100 tests in 12 files. They cover health scoring and dates, sync and crypto, QR, devices, the revival notice, the hard cases, fetch errors, OPML, rendering, the demo page, page wiring and the UI fixes. `npm run lint` reports no errors.

### Defects the tests and review found and fixed

- **Pairing could wipe the feed list.** When a second computer adopted the key, its own newer feed list replaced the real one on every device. Pairing now joins the two lists. The two-device test found this.
- **Posts per day was overcounted.** N posts over a span have N−1 gaps, so a feed posting exactly 50 a day read as 50.03 and was wrongly flagged for News.
- **OPML import double-counted feeds.** The same feed in different letter case, or with a `#fragment`, was imported twice.
- **A quota error ended sync.** When Chrome refused a write, sync gave up instead of shrinking the oldest marks and retrying. It now retries, and if every attempt fails it restores the last good copy.
- **The reader printed "null"** above articles that have no audio attachment.
- **The ☆ and ★ symbols showed as empty boxes** where the font lacks them. They are now words.
- **The list highlight stuck** on the first article when moving with `j`.
- **The reader was unusable at phone width.** The article list was 139 px wide. Below 700 px it now uses one column.
- **Error messages used jargon**, such as "HTTP 404", or blamed the network for a typing mistake.
- **The install steps assumed experience.** The zip scattered its files when unzipped, and the steps didn't explain that `chrome://extensions` has to be typed or pasted.
- **The demo called a placeholder headline "real".**
- **The test double had a bug.** The in-memory IndexedDB never completed an empty transaction, which hung two tests.

The user found two problems on the live site after round 1: the root URL returned 404, and a broken video player showed when the file was missing. Both were fixed in `bc41fb3`.

## What was verified, and how

- **Node test suite.** The logic, sync, crypto and QR code are tested directly. A simulated pair of computers shares one `chrome.storage.sync` that enforces Chrome's real quotas. The tests check that read and unread state travels both ways and that the sync store contains no readable feed URL, title, folder or key.
- **Real Chromium.** This used headless Playwright, with the files served through request routing. The demo page was loaded and used: scoring, merging BBC and The Verge into one newest-first timeline, no video element, and no sideways scrolling at 375 px. The reader, popup and settings pages were loaded with a stand-in for `chrome.*` and real IndexedDB and WebCrypto. In that setup, adding, reading, keyboard use, empty states, error messages, OPML import, the notification toggle and narrow layouts were all exercised and screenshotted.
- **The pairing QR.** The QR drawn on the settings canvas was sampled pixel by pixel and decoded back to the exact pairing code, with the format and error-correction checks passing. The decoder used is the one written for the tests, not an independent library. The standard's worked example anchors it independently.
- **The graveyard.** The years were checked against sources from the time. AOL Reader closing on 3 January 2018 was confirmed by dpa and Impress Watch. The list is now in date order.
- **The live demo.** The user reported that the Pages site works with real BBC, Verge and Wait But Why snapshots, which the deploy workflow captures.

## What is still open

- **The demo video.** `demo/demo-video.mp4` hasn't been made. The page shows the written fallback until it is added.
- **A real-browser extension test.** The extension hasn't been loaded unpacked in a real Chrome or Edge. These parts depend on being a real extension and have only been checked against test doubles:
  - the service worker and hourly alarm,
  - cross-site fetching through `host_permissions`,
  - real `chrome.storage.sync` between two signed-in profiles,
  - real system notifications.
- **A real camera scan.** The sandbox browser has no `BarcodeDetector` and no camera, so scanning a pairing QR with a webcam is untested.
- **Snapshots in the repository.** The committed `demo/data/snapshots.js` is still labelled placeholder data. The live site uses real snapshots captured by CI at deploy time, and the sandbox couldn't reach the feeds to capture them.
