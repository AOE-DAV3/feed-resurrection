# Feed Resurrection — Requirements

A local-first, no-account RSS/Atom reader for Chrome and Edge (Manifest V3), plus a static demo page.

## Glossary
- **Kind**: News, Blog, Podcast or Newsletter. Chosen by the user, with a guessed default.
- **Sync store**: `chrome.storage.sync`.
- **Pairing code**: the text form of the device key. Shown as a QR code to scan, with the same code as text to type where there is no camera.

## R1. Extension shell
1. Manifest V3, Chrome and Edge. Three surfaces: reader (full page), popup, settings page.
2. Feeds are fetched by the extension directly from the source. No server, proxy, or database of ours.
3. Previously fetched articles are readable and searchable offline (IndexedDB).

## R2. Reading
1. Add a feed by URL or import OPML.
2. Parse RSS 2.0, RSS 1.0 (RDF) and Atom. Article list shows title, date, source, read/unread.
3. Mark read/unread, star, organise feeds into folders.
4. Full-text search across saved articles.
5. Article HTML is sanitised before display. Tracking pixels are not loaded.

## R3. Instant Feed Health
1. On paste, show a result within about 5 s using only the feed's own content. No history, no "not enough data" state.
2. Ask "What is this? News / Blog / Podcast / Newsletter?" with a guessed default the user can change.
3. Judge on exactly three things:
   - **Alive**: days since last post. Quiet / dead lines: News 3 / 7, Blog 60 / 180, Podcast 21 / 60, Newsletter 14 / 45.
   - **Spammy**: tracking pixels per article. Over 3 is spammy for News, over 2 for the others. The UI states this is a weak signal and a floor.
   - **Readable**: posts per day. Flagged over 50 News, 5 Blog, 3 Podcast, 7 Newsletter.
4. Score starts at 100. Penalties: dead largest, then spam, then volume. A smaller penalty applies when quiet.
5. Plain-words advice, in order dead, spam, volume. If none: "Healthy — no issues detected."
6. Acceptance examples:
   - News, silent 200+ days, tracker-heavy, 47 posts/day: score very low.
   - Blog, last post 90 days ago: about 90, Healthy.
   - Latest post dated in the future: freshness reads "today", never negative.
7. **Out of scope, must not appear anywhere in the product:** duplicate detection (including "coming soon"), ad detection, 30-day read-rate analytics.

## R4. Private sync
1. A random AES-256-GCM key is generated on first install and stored only in `chrome.storage.local`.
2. Everything written to the sync store is ciphertext, produced on the device before the write. No plain feed URLs, no plain metadata.
3. The key leaves the device only through a one-time transfer the user performs: one device shows a QR code and the other scans it, or the user types the same code shown as text.
4. Read and unread state is stored as short hashes of article identity, not articles. Marking an article unread travels between devices as well as marking it read; per article, the later action wins.
5. If the payload would exceed sync quota, the oldest read history is dropped first. The feed list is never dropped. The user is told plainly, and failures are never silent.
6. The app states in plain words: encrypted with a key only your devices hold; Google stores ciphertext it cannot read; the one cost is a one-time key transfer on each new device.
7. Sync never requires a passphrase.

## R4b. Revival notification
1. Optional, off by default, one toggle in settings.
2. Notify once when a followed feed posts for the first time after a silence at least as long as its kind's dead line. Never for ordinary new posts, never on a feed's first fetch.

## R5. Import / export
1. OPML import and export (folders as outline groups). Import skips feeds already followed, entries listed twice, and addresses that aren't http(s) feeds, and says how many of each.
2. Encrypted backup file: passphrase-based (PBKDF2 + AES-GCM). Separate from sync.

## R6. Demo page (static, GitHub Pages)
1. Section order: problem → checker → the dead → same story two ways → video → install.
2. Checker: one input, one kind picker, one button; no disclaimer. Under each score: scores for all four kinds from the same fetch, picked kind in bold.
3. Articles appear below scores. Up to 3 feeds merge into one timeline, newest first, by parsed date, each labelled with its feed.
4. Bundled real snapshots (BBC News, The Verge, Wait But Why), captured at build time, make the page work with no network. "Paste any URL" tries a live fetch and falls back to samples with a clear note.
5. Dead-services list with verified years.
6. Before/after: social side labelled illustrative mock-up on the panel; headline taken from the feed data.
7. Video element for `demo/demo-video.mp4` with written fallback and captions.
8. Install section with the required label.
9. No sign-in, no backend.

## R7. Search (round 3)
1. Search titles and text of all saved articles, in all feeds, from the reader; works offline.
2. Results newest first, matching words highlighted in the list and the open article.
3. Case, accents and curly quotes don't affect matching; "quoted words" match as a phrase; all words must match.

## R8. Health dashboard (round 3)
1. One extension page listing every subscribed feed: score, kind, last post, reason in plain words.
2. Scores are recomputed on every visit; a daily score history (local only) shows a quiet feed's score dropping.
3. Feeds never fetched, or failing with nothing saved, are not given an invented score.

## R9. OPML export (round 3)
1. One click from the reader (and settings) downloads every subscribed feed, with folders and kinds.

## R10. Dark mode (round 3)
1. Light, dark, or match the system (default), toggled in the reader, popup and settings; no flash on load.
2. Every screen meets WCAG 2 contrast in both themes: 4.5:1 text, 3:1 large text and field borders.

## R11. Accessibility (round 3)
1. Every control has an accessible name; focus is always visible and never dropped to the page body.
2. The article list and article view are fully usable by keyboard; single-key shortcuts can be switched off.

## R12. Performance (round 3)
1. With 50 feeds and 15,000 saved articles, and with a single 500+ item feed, no action freezes the page and none waits more than a few hundred milliseconds. Measured and reported.

## R13. Saved articles (round 4)
1. Save any article for later; a Saved view lists saved articles, most recently saved first; un-saving removes it.
2. Saved state syncs, encrypted, per article (the later action wins); a computer without the article lists it from the synced title and link.
3. Saved articles are never pruned and read offline. (Replaces the round 1 "star".)

## R14. Folders (round 4)
1. Create, rename and delete folders; move feeds between them; feeds without a folder sit in Unfiled.
2. Each folder shows its unread count; the reader shows one folder or all feeds; folders can be collapsed.

## R15. Full-text fetch (round 4)
1. "Read full article" fetches the page directly from the site and shows only the article, cleaned and sanitised.
2. On failure, a plain-words reason, and the excerpt stays. Fetched text is kept for offline reading and search.

## R16. Starter directory (round 4)
1. Public, free feeds grouped by topic (News, Technology, Science, Design and more), each with a name and one-line description; one tap adds one.
2. Every listed address was verified working before listing.

## R17. Reading time (round 4)
1. "N min read" in the list and the article view, from the word count of the text shown.

## R18. Share (round 4)
1. Copy link, confirmed visibly ("Link copied"); the system share sheet where the browser supports it.
