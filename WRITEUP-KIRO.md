# How Kiro built Feed Resurrection

Feed Resurrection is a private RSS reader for Chrome and Edge, plus a one-page demo. This note records what was built in one Kiro session, how it was built, what was checked, and what is still open. Every figure below comes from the session's own command output.

## What was built

**The extension** (Manifest V3, `extension/`, about 4,200 lines of JavaScript, no dependencies):

- A reader page, a popup and a settings page.
- It fetches RSS, Atom and RSS 1.0 feeds directly from each site. There is no server, proxy or account.
- Articles are saved in IndexedDB, so they can be read and searched offline. You can mark them read or unread and save them for later.
- **Instant Feed Health.** It asks what the feed is (News, Blog, Podcast or Newsletter) and scores it on three things: whether it's alive, whether it's spammy, and whether you can keep up. The lines are the ones in the brief. It also shows the score for all four kinds and gives plain-words advice.
- **Private sync** through `chrome.storage.sync`. Everything is compressed, then AES-256-GCM encrypted on the device, and only then written. The key is made on install and kept in `chrome.storage.local`. It moves to a new computer once, by scanning a QR code or typing the same code.
- Read and unread marks are stored as 8-character hashes with a timestamp. If sync fills up, the oldest marks are dropped first, never the feed list, and the user is told.
- OPML import and export, and a passphrase-encrypted backup file, which is separate from sync.
- An optional "this feed is posting again" notification. It's off by default.
- **Search** across every saved article in every feed (round 3). It matches titles and article text, ignores case, accents and curly quotes, supports "quoted phrases", lists results newest first with the matches highlighted, and works offline.
- **A feed health dashboard** (round 3). It shows every subscribed feed's score, kind, last post and the reason in plain words. Each refresh records one score per day on this computer, so a feed that goes quiet shows its score dropping ("Down 50 points since 17 Nov").
- **OPML export from the reader** (round 3). Export already existed on the settings page in round 1. Round 3 added a one-click button in the reader, a dated file name, and the feed's kind saved in the file so a re-import restores it.
- **Dark mode** (round 3): light, dark, or match the system, chosen in the reader, popup or settings, and applied before the page draws.
- **Keyboard and screen-reader support** (round 3): the article list is one Tab stop navigated with the arrow keys, Enter opens an article and Esc returns, focus is never dropped, there are skip links, and single-key shortcuts can be switched off.
- **Fast with a large library** (round 3): lists, counts and scores read small per-article rows kept in memory, and article HTML is read only when an article is opened.
- **Saved for later** (round 4): a save action, a Saved view (most recently saved first), offline reading, and per-article encrypted sync. This replaces the round 1 star, which did the same job but synced as a whole list and could lose a save. A computer that hasn't downloaded a saved article still lists it with its title and link.
- **Folders** (round 4): create, rename and delete; move feeds; each folder's unread count; show one folder or all; collapse; an Unfiled group.
- **Read full article** (round 4): fetches the article's page directly from the site, keeps only the article, and shows it sanitised. When it can't, it says why and keeps the excerpt. The text is kept for offline reading and search.
- **Starter feeds** (round 4): 24 public feeds in six topics (News, Technology, Science, Design, Ideas & essays, Podcasts), each added with one click. Every address was checked from GitHub's network before listing.
- **Reading time** (round 4) in the list and the article view, and **Copy link / Share…** (round 4).

**The web app** (`app/`, rounds 5–7):

- The reader as a static page on GitHub Pages: the checker, a merged newest-first timeline, a health radar, a five-minute daily edition, a read-later vault, and a passphrase-encrypted `.resurrect` export file. It shares the extension's logic from `core/`, byte for byte.
- **The Graveyard** (round 6): five dead blogs — AllThingsD, Gawker, The Toast, The Awl, The Hairpin — brought back from the Wayback Machine. Each has an autopsy report (when it died, what its last post was) and a resurrection certificate, and its last ten posts are readable again. The web app reads them from a bundled vault of real archived posts; the extension can also look a dead feed up live in the archive.
- **Ghost Radio** (round 7): a Listen button reads today's edition, or one open article, aloud in the browser's own voice (Web Speech API). Play, pause, stop and speed. Nothing is sent anywhere.

**The demo page** (`demo/`, a static page on GitHub Pages):

- The sections run in the brief's order: the problem, the checker, the dead readers, the same story two ways, the video, install.
- Three bundled feed snapshots make the checker work with no network. Up to three feeds merge into one timeline sorted by parsed date.
- The social-media side of the before/after is labelled as an illustrative mock-up on the panel itself.
- The video player appears only if the video file exists. Otherwise a written list shows.

**Left out on purpose**, as the brief required: duplicate detection, ad detection and 30-day read-rate analytics. A test scans every product file for any mention of them.

## How Kiro built it

1. **Spec first.** Before any code, Kiro wrote `.kiro/specs/feed-resurrection/requirements.md`, `design.md` and `tasks.md` from the brief. The judging criteria became acceptance examples. Two of them are "a blog last posted 90 days ago scores about 90" and "a future-dated post reads today".
2. **Then tasks, testing as it went.** The pure logic came first (XML and feed parsing, dates, scoring), each piece with tests. Sync and crypto followed, with a test that fails if any plain text reaches the sync store. Then storage, the user interface, and the demo.
3. **Rounds 2 and 3 ran one feature at a time.** At the user's instruction, each feature was built, then the full suite was run from scratch, and every failure was fixed before the next feature started.
4. **Measure, then fix.** In round 3 the dark-mode, accessibility and performance work each started with an audit or measurement in real Chromium, and the fixes were checked by running the same audit again.
5. **Use the network that exists.** The sandbox can't reach the internet, so in round 4 the starter feeds and the full-text extractor were checked on GitHub Actions. A branch (`verify-directory`, deleted afterwards) ran only the check, never the site deploy. Kiro read each run's log, fixed what real pages showed, and pushed again: eight runs in all.
6. **Rounds 5–8 followed the same one-feature-at-a-time rule**, with the full suite run after each feature. Round 5 moved the shared logic into `core/` and built the web app; round 6 added the Wayback necromancy engine; round 7 added Ghost Radio; round 8 fixed two bugs found by loading the extension in a real browser.

The code was written in the session from the brief. The QR encoder was written from the QR Code standard's description and checked against the worked example in that standard.

## Session details

- **Environment:** Kiro Web, Vibe mode, model set to Auto. It was a Linux sandbox with Node 22. Outbound internet was blocked, except for web search.
- **Credits used** (figures from the Kiro interface, reported by the user; the agent can't see them from inside the session):

  | Round | Credits |
  | --- | --- |
  | Round 1 (first build) | 16.89 |
  | Round 2 | 25.76 |
  | Round 3 | 54.57 (elapsed time 39m 23s) |
  | Round 4 | 61.52 (elapsed time 37m 7s) |
  | Round 5 (web shell, Layer 1) | 20.95 |
  | Round 6 (Wayback necromancy, Layer 2) | 17.48 |
  | Round 7 (Ghost Radio, Layer 3) | 8.03 |
  | Round 8 (extension bug fixes) | 8.62 |
  | **Total** | **213.82** |
- **Commits:** `5d8c26d` (first build, 45 files), `bc41fb3` (root redirect and video fix), `d0897c1` (round 2), `5e32156` (round 3), `b9c761b` (round 3 credits). Round 4 is pushed as a further commit. Rounds 5–8 pushed the web shell, the necromancy engine, Ghost Radio and the two extension fixes; the current head is `427ebe3`.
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
| Round 3, start (baseline) | 100 passed, 0 failed |
| Round 3, 1 search (first run) | 115 tests: 113 passed, 2 failed; after fixes: 116 passed, 0 failed |
| Round 3, 2 health dashboard (first run) | 126 tests: 125 passed, 1 failed; after fixes: 127 passed, 0 failed |
| Round 3, 3 OPML export | 135 passed, 0 failed |
| Round 3, 4 dark mode (first run) | 142 tests: 141 passed, 1 failed; after fixes: 142 passed, 0 failed |
| Round 3, 5 accessibility (first run) | 142 tests: 141 passed, 1 failed; after fixes: 150 passed, 0 failed |
| Round 3, 6 performance (first run) | 150 tests: 145 passed, 1 failed, 4 cancelled; after fixes: 158 passed, 0 failed |
| Round 4, start (baseline) | 159 passed, 0 failed |
| Round 4, 1 saved articles | after replacing stars: 159 tests, 151 passed, 8 failed (tests naming Star), then 159 passed; with the new tests: 168 tests, 167 passed, 1 failed; after the fix: 168 passed |
| Round 4, 2 folders | 176 tests: 175 passed, 1 failed (a wrong test); after fixes: 177 passed, 0 failed |
| Round 4, 3 full-text fetch | 189 tests: 188 passed, 1 failed (sample page too small); 189 passed; with fixes from real pages: 193 passed, 0 failed |
| Round 4, 4 starter feeds | 193 tests: 192 passed, 1 failed (old welcome text); 199 passed; with the append() guard: 200 passed, 0 failed |
| Round 4, 5 reading time | 207 tests: 205 passed, 2 failed (miscounted expectations); 207 passed, 0 failed |
| Round 4, 6 share | 211 passed, 0 failed |
| Round 5 (web shell) | 248 passed, 0 failed (211 extension + 37 web) |
| Round 6 (Wayback necromancy) | 266 passed, 0 failed (216 extension + 50 web) |
| Round 7 (Ghost Radio) | 281 passed, 0 failed (216 extension + 65 web) |
| Round 8 (extension fixes) | 287 passed, 0 failed (222 extension + 65 web) |

The 1a and 1b rows interleave. The unread-sync change and the QR encoder were both written before the one-feature-at-a-time rule arrived. From that point the rule was applied: 1a was finished and green, then 1b's two-device tests were run, and so on. The 4 hung tests were caused by the test double, not the extension (see below).

The final suite has 287 tests: 222 in the extension and 65 in the web app. Round 3 added the search, dashboard, OPML export, theme, accessibility and performance files; round 4 added saved articles, folders, full text, the directory, reading time and sharing; rounds 5–8 added the web shell, the Wayback necromancy engine, Ghost Radio and the extension bug fixes. `npm run lint` reports no errors.

Several of the round 3 first-run failures were the tests' own mistakes (a wrong expected value, a test that reopened a database at an older version) and were corrected in the test. The real defects they found are listed below.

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

Round 3 found these:

- **A feed title could show "function Object() { [native code] }".** The XML entity decoder looked names up on a plain object, so `&constructor;` matched a built-in property. It now checks only its own entries. The new search tests found this.
- **Curly apostrophes and HTML entities broke search.** "don't" didn't find "don&rsquo;t", and "cafe" didn't find "café".
- **The reader could stop working after any start-up error.** A helper was declared at the bottom of the script, so an early error left it unusable.
- **Search highlights stayed** in the open article after the search was cleared.
- **Dark mode:** placeholder text in every input was 3.59:1 against the field, below WCAG's 4.5:1, and white text on the light orange buttons would have been 2.28:1.
- **Accessibility:** the article list had 36 Tab stops; focus rings were cut off inside the scrolling list; `j`, `m` and the article buttons dropped focus to the page body; the article view was a live region that would read every article aloud; a failed feed was shown by colour alone; one settings file field had no label; and single-key shortcuts couldn't be turned off.
- **Performance:** every list, count, key press and search read all saved articles with their HTML. Each feed also kept only its newest 300 articles, so a 600-item feed silently lost half its items, and lists stopped at 500 rows with no way to see older ones.

Round 4 found these:

- **Saves made in the same minute came back in an arbitrary order.** Sync records time in minutes; each save now also carries its exact time.
- **Stars could lose a save** when two computers changed them before syncing, because the whole list followed whichever copy was newer. Saves merge one article at a time. The two-computer test checks this.
- **Keyboard focus fell to the page** after creating, renaming or deleting a folder, after showing or hiding a folder, and after a failed full-text fetch.
- **Full-text messages and output:** a refused page was described as a "feed"; the headline appeared twice when the page's title added the site name.
- **On real pages** (from GitHub's network): kottke.org's short posts came out as a membership notice; BBC text began with hidden "Image source," labels; DW began with a bare short link; The Verge began with the author's biography. All four were fixed with general rules, not site-specific ones. One Verge page still starts with a biography.
- **The starter-feeds panel showed no feeds.** An array of sections was passed straight to the DOM's `append()`, which turns it into text. The browser check found it; a test now guards against it.
- **A row's reading time didn't update** after fetching the full article.

The user found two problems on the live site after round 1: the root URL returned 404, and a broken video player showed when the file was missing. Both were fixed in `bc41fb3`.

## What was verified, and how

- **Node test suite.** The logic, sync, crypto and QR code are tested directly. A simulated pair of computers shares one `chrome.storage.sync` that enforces Chrome's real quotas. The tests check that read and unread state travels both ways and that the sync store contains no readable feed URL, title, folder or key.
- **Real Chromium.** This used headless Playwright, with the files served through request routing. The demo page was loaded and used: scoring, merging BBC and The Verge into one newest-first timeline, no video element, and no sideways scrolling at 375 px. The reader, popup and settings pages were loaded with a stand-in for `chrome.*` and real IndexedDB and WebCrypto. In that setup, adding, reading, keyboard use, empty states, error messages, OPML import, the notification toggle and narrow layouts were all exercised and screenshotted.
- **The pairing QR.** The QR drawn on the settings canvas was sampled pixel by pixel and decoded back to the exact pairing code, with the format and error-correction checks passing. The decoder used is the one written for the tests, not an independent library. The standard's worked example anchors it independently.
- **The graveyard.** The years were checked against sources from the time. AOL Reader closing on 3 January 2018 was confirmed by dpa and Impress Watch. The list is now in date order.
- **The live demo.** The user reported that the Pages site works with real BBC, Verge and Wait But Why snapshots, which the deploy workflow captures.
- **Dark mode contrast (round 3).** A script measured every visible piece of text, every placeholder and every input border against the colour actually behind it, on 10 screens in each theme. That's about 1,780 colour pairs per run. After the fixes there were no failures in either theme. As a check that the audit works, it caught the old white-on-orange button when that was put back.
- **Accessibility (round 3).** In Chromium with real key presses, every control on the reader, popup, settings and dashboard was found to have a name, and every Tab stop showed a visible focus ring in both themes. The keyboard paths were driven and checked: arrows, Home, End, Enter, Esc, `j`, `m`, `s`, `?`, the skip links, and shortcuts switched off. The accessibility tree was read directly to confirm that list rows off screen still have their full names. This is not the same as testing with an actual screen reader such as NVDA or VoiceOver, which wasn't available.

- **Starter feeds (round 4).** `scripts/check-directory.mjs` ran eight times on GitHub Actions (last run: https://github.com/AOE-DAV3/feed-resurrection/actions/runs/46284778358). For each candidate it fetched the feed, parsed it, matched the title to the publisher and scored its health. 24 of 29 candidates passed every run and are listed. Five were left out: The Guardian (HTTP 403 from GitHub), Hacker News (HTTP 419), Nature (once returned a page that wasn't a feed), A List Apart (last post 152 days ago) and Wait But Why (last post 368 days ago, which the reader itself scores as dead for a blog). A weekly workflow re-checks the published list. "Verified" means it worked from GitHub's network on 29 November 2026; a site can still block a particular home connection, or change its feed later.
- **Full text on real pages (round 4).** The same runs tried "Read full article" on two real articles from each feed. In the final run, 43 of 50 pages worked; 20 of those already had the whole article in the feed, and the reader says so. The 7 failures were six pages that refused GitHub's servers (HTTP 403 from Codrops, Daring Fireball and The Daily, two pages each) and one 99% Invisible item whose link goes to a page with no article. Each gets a plain-words message. Earlier runs also saw Phys.org refuse and one 99% Invisible page time out. These sites may well work from a home browser, but that wasn't tested.
- **Round 4 features in Chromium.** Saving and the Saved view, folders, full text (success, a 403, a PDF and a paywall), the starter feeds, reading time and sharing were each used in Chromium with the `chrome.*` stand-in, in both themes, with the contrast and name audits passing. Copying used the browser's real clipboard. The share sheet was simulated, because Chromium on Linux has none. The round 3 performance routine on 15,000 articles gave the same numbers after round 4 (`j` 3–4 ms, mark read 17 ms, opening a feed 24 ms, first search 202 ms, no freezes).

### Performance (round 3)

Measured in headless Chromium with 50 feeds of 300 articles each (15,000 articles, about 2 KB of HTML each). "Before" is the same reader with the previous store, served from a separate origin and run with the identical timing routine (`test/browser/perf-run.js`). "Freeze" is the longest stretch the page couldn't respond, from the browser's Long Tasks API. Search times include the reader's 150 ms typing pause.

| Action | Before | After |
| --- | --- | --- |
| Reader shows its list | 1,076–1,109 ms, with 4–5 freezes of about 50 ms | 132–165 ms, no freezes |
| Next article (`j`), worst | 1,201 ms | 5 ms |
| Mark read (`m`) | 904 ms | 16 ms |
| Open a feed | 1,176 ms | 32 ms |
| All articles | 688 ms | 19 ms |
| First search | 607–2,435 ms, a 121–159 ms freeze | 209–211 ms, no freeze |
| Later searches | 511–530 ms | 170–182 ms |
| Health dashboard (50 feeds) | 469–479 ms | 208–221 ms |

With a 600-item feed added to that library: checking it took 28 ms, subscribing 202 ms, opening it 25 ms, and "Show older articles" 21 ms. `j` past row 500 loaded the next page in 50 ms. The first measurements in this round were wrong because Chrome slows animation frames in background tabs, and they were discarded. The final routine doesn't depend on frames.

Updating from the old storage layout is a one-time migration. It took 2.3 s for 15,000 articles on the first load, and the next load took 165 ms. During the migration the list shows "Loading your saved articles…" rather than a blank area.

## What is still open

- **The demo video.** Made (v2, 2 minutes 25 seconds, published on YouTube 30 November 2026) but the file has not been committed to `demo/` yet.
- **A screen-reader pass.** Keyboard use and the accessibility tree were checked, but no real screen reader (NVDA, JAWS or VoiceOver) was used.
- **Full text and starter feeds from a home connection.** Both were checked from GitHub's servers, which some sites block. They haven't been tried from an ordinary browser on a home connection.
- **A real-browser extension test.** Done: the extension was loaded unpacked in real Chrome 158 on 29 November 2026. That found two real bugs — a pairing-code adopt dead-end and a literal "null" in the Graveyard — both fixed and re-tested in real Chrome profiles. Still not tested from a real browser: live BBC and archive lookups (the sandbox proxy blocks them) and real Chrome Sync.
- **A real camera scan.** The sandbox browser has no `BarcodeDetector` and no camera, so scanning a pairing QR with a webcam is untested.
- **Snapshots in the repository.** Fixed in round 5: the committed snapshots are real captures (BBC 20 items, The Verge 10, Wait But Why 10), not placeholder data.
