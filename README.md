# Feed Resurrection

A local-first, no-account RSS/Atom reader for Chrome and Edge (Manifest V3). It fetches feeds directly from each site, works offline, syncs end-to-end encrypted, and tells you whether a feed is worth following.

- `extension/` is the extension. Load it unpacked.
- `demo/` is the static demo page (GitHub Pages).
- `.kiro/specs/feed-resurrection/` holds the requirements, design and tasks.

## Run it

```
npm test             # 32 tests, no dependencies
npm run snapshots    # capture real BBC / The Verge / Wait But Why feeds into demo/data/snapshots.js (needs internet)
npm run build        # pack extension/ into demo/feed-resurrection-extension.zip
python3 -m http.server 8000   # then open http://localhost:8000/demo/
```

Install the extension: `chrome://extensions` (or `edge://extensions`), turn on Developer mode, choose **Load unpacked**, pick `extension/`.

The demo imports the extension's own code (`../extension/lib/`), so publish the repository root, not just `demo/`. The workflow in `.github/workflows/pages.yml` does this, and it captures fresh snapshots before every deploy and once a day.

## Where sync encrypts

- `extension/lib/crypto.js`: `sealJson()` compresses, then encrypts with AES-256-GCM (fresh random IV each time), then base64.
- `extension/lib/sync.js`: `writeSync()` is the only code that writes to `chrome.storage.sync`, and it writes only what `pack()` built from `sealJson()`. Keys are `fr.0`, `fr.1`, …; there is no plain metadata.
- `extension/lib/syncer.js`: the device key is made on first install and stored in `chrome.storage.local` only.
- `test/sync.test.js` runs a fake sync store with Chrome's real limits and checks that no feed URL, title, folder or hash appears in it as plain text.

## Limits worth knowing

- Marking an article **unread** does not travel between devices; read marks merge by union. Feed list, folders and stars follow the most recent change.
- The key transfer is a typed or pasted pairing code. There is no QR code.
- The extension asks for access to all http(s) sites, because that is how it reads feeds directly without a proxy.
- Sync stores about 8 characters per read article. The oldest read marks are dropped first if Chrome's 100 KB sync quota fills. The settings page says so.
