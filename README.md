# Feed Resurrection

A local-first, no-account RSS/Atom reader for Chrome and Edge (Manifest V3). It fetches feeds directly from each site, works offline, syncs end-to-end encrypted, and tells you whether a feed is worth following.

- `extension/` is the extension. Load it unpacked.
- `demo/` is the static demo page (GitHub Pages).
- `.kiro/specs/feed-resurrection/` holds the requirements, design and tasks.

## Run it

```
npm test             # 211 tests, no dependencies
npm run lint         # undefined names and unused variables
npm run snapshots    # capture real BBC / The Verge / Wait But Why feeds into demo/data/snapshots.js (needs internet)
npm run build        # pack extension/ into demo/feed-resurrection-extension.zip (one feed-resurrection/ folder inside)
npm run icons        # redraw extension/icons/*.png
python3 -m http.server 8000   # then open http://localhost:8000/demo/
```

Install the extension: `chrome://extensions` (or `edge://extensions`), turn on Developer mode, choose **Load unpacked**, and pick the folder that has `manifest.json` directly inside it: `feed-resurrection/` from the zip (`npm run build` makes it).

The demo imports the extension's own code (`../extension/lib/`), so publish the repository root, not just `demo/`. The workflow in `.github/workflows/pages.yml` does this, and it captures fresh snapshots before every deploy and once a day.

## Where sync encrypts

- `extension/lib/crypto.js`: `sealJson()` compresses, then encrypts with AES-256-GCM (fresh random IV each time), then base64.
- `extension/lib/sync.js`: `writeSync()` is the only code that writes to `chrome.storage.sync`, and it writes only what `pack()` built from `sealJson()`. Keys are `fr.0`, `fr.1`, …; there is no plain metadata.
- `extension/lib/syncer.js`: the device key is made on first install and stored in `chrome.storage.local` only.
- `test/sync.test.js` runs a fake sync store with Chrome's real limits and checks that no feed URL, title, folder or hash appears in it as plain text.

## The web reader (`app/`)

A static page, no server and no account: paste a feed and get its health score, read the merged
timeline newest first, see every feed's health, read a five-minute edition, keep a read-later vault,
and carry it all in an encrypted `.resurrect` file. It opens with a real saved BBC News capture, and
The Verge and Wait But Why captures are on hand for when a site won't let a web page read it (most
won't). Live on GitHub Pages at `/app/`; locally, serve the repo root and open `http://localhost:8000/app/`.

The parsing, health scoring, fetching, crypto and article-cleaning code is shared with the extension in
`core/`. `extension/lib/` keeps one-line shims to it, and `npm run build` packs the real core code into
the extension zip, so the installed extension is self-contained. To load the extension unpacked from
the repo itself, use the folder inside the built zip, not `extension/` (its shims point outside it).

```
npm test             # the repo suite: extension, core, demo
npm run test:web     # the web reader's suite
```

## What's in the reader

- **Saved for later** (`s`, or the button on an article): a Saved view, most recently saved first, readable offline. Your saved list syncs, encrypted, and a computer that hasn't downloaded a saved article still lists it with its title and link.
- **Folders**: "Manage folders" in the sidebar creates, renames and deletes them; a feed's page has a folder menu. Each folder shows its unread count and can be opened on its own or collapsed. Feeds without a folder are under Unfiled.
- **Read full article** (`f`): for feeds that publish only an excerpt, fetches the article's page directly from the site (no cookies, no proxy, no scripts run) and shows just the article. If it can't, it says why and keeps the excerpt. The full text is kept for offline reading and search.
- **Starter feeds** ("Browse feeds"): 24 well-known public feeds in six topics, added with one click. Each address was checked from GitHub's network before listing; a weekly workflow re-checks them.
- **Reading time** on each article ("4 min read"), of the text the reader shows. Podcasts don't get one.
- **Copy link** (`c`) and, where the browser has one, **Share…**.
- **Search** (`/` in the reader) looks at the titles and text of every saved article in every feed, offline. Case, accents and curly quotes don't matter; "quoted words" match as a phrase.
- **Feed health** (sidebar link, or the popup) scores every feed you follow and shows how each score has changed.
- **Export feeds (OPML)** in the sidebar saves every feed, its folder and its kind.
- **Theme**: Match system, Light or Dark, in the sidebar, popup or settings.
- **Keyboard**: press `?` in the reader for the full list. Single-letter shortcuts can be switched off there.

## Limits worth knowing

- Adding a computer: one shows a QR code (Settings, "Show pairing QR code") and the other scans it. Scanning needs the browser's built-in QR reader (`BarcodeDetector`), which some Chrome and Edge builds don't have. There, the Scan button says so, and you type the code shown under the QR instead.
- Read and unread both sync. Per article, whichever happened last wins. Feed list, folders and stars follow the most recent change. Pairing a new computer joins the two feed lists instead of replacing one.
- The "feed is posting again" notification is off by default (Settings, Notifications).
- The extension asks for access to all http(s) sites, because that is how it reads feeds directly without a proxy.
- Each feed keeps its newest 1,000 articles on this computer, plus anything starred. Lists show 500 at a time, with "Show older articles" for the rest.
- The health score history (one point per day) stays on this computer and isn't synced.
- "Read full article" works on most news and blog pages, not all: sites that block automated visitors, pages behind a login or paywall, and pages built by scripts can't be read, and the reader says so. Text it fetches can include bits of a page such as an author's bio.
- Collapsed folders and the theme are remembered per computer; the shortcut setting too.
- Sync stores about 14 characters per read/unread mark. If Chrome's 100 KB sync quota fills, the oldest marks are dropped first. The settings page says so, and the feed list is never dropped.

## Testing

- `test/*.test.js` run on Node with no dependencies. `test/helpers/` has an in-memory IndexedDB, a `chrome.storage` stand-in with Chrome's real sync quotas, and a QR reader used to check the encoder.
- `test/browser/` is not shipped. `chrome-stub.js` stands in for `chrome.*` so the real extension pages open in an ordinary browser tab. `contrast-audit.js` and `a11y-audit.js` check colour contrast, names and focus rings in the page. `perf.js` and `perf-run.js` seed a large library and time the reader.
