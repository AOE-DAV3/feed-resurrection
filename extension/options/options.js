import { getPairingCode, adoptPairingCode, isEnabled, setEnabled, pull, pushNow, getStatus } from '../lib/syncer.js';
import { listFeeds, addFeed, exportEverything, importEverything } from '../lib/store.js';
import { exportOpml, importOpml } from '../lib/opml.js';
import { encryptWithPassphrase, decryptWithPassphrase } from '../lib/crypto.js';
import { guessKind } from '../lib/health.js';
import { refreshAll } from '../lib/refresh.js';

const $ = (id) => document.getElementById(id);

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function showStatus() {
  const s = await getStatus();
  const node = $('sync-status');
  node.textContent = s ? `${s.message} (${new Date(s.at).toLocaleString()})` : 'Not synced yet.';
  node.className = s && !s.ok ? 'err' : s && s.droppedRead ? 'warn' : 'muted';
}

(async () => {
  $('sync-on').checked = await isEnabled();
  showStatus();
})();

$('sync-on').addEventListener('change', async (e) => { await setEnabled(e.target.checked); showStatus(); });
$('sync-now').addEventListener('click', async () => { await pull(); await pushNow(); showStatus(); });

$('show-code').addEventListener('click', async () => {
  $('code').textContent = await getPairingCode();
  $('code-box').hidden = false;
});

$('adopt').addEventListener('click', async () => {
  const out = $('adopt-status');
  try {
    if (!confirm('Replace this device\'s key with the one from your other computer?')) return;
    const r = await adoptPairingCode($('code-in').value);
    out.textContent = r.ok ? 'Done. This device now shares your synced data.' : r.message;
    $('code-in').value = '';
    showStatus();
  } catch (e) {
    out.textContent = e.message;
  }
});

$('opml-export').addEventListener('click', async () => {
  download('feed-resurrection.opml', exportOpml(await listFeeds()), 'text/x-opml');
});

$('opml-import').addEventListener('click', async () => {
  const out = $('opml-status');
  const file = $('opml-file').files[0];
  if (!file) { out.textContent = 'Choose an OPML file first.'; return; }
  try {
    const have = new Set((await listFeeds()).map((f) => f.url));
    const found = importOpml(await file.text());
    let added = 0;
    for (const f of found) {
      if (have.has(f.url)) continue;
      await addFeed({ url: f.url, title: f.title, folder: f.folder, kind: guessKind(f.url, null) });
      added++;
    }
    out.textContent = `Added ${added} feeds (${found.length - added} were already here). Fetching articles…`;
    await pushNow();
    await refreshAll();
    out.textContent = `Added ${added} feeds and fetched their articles.`;
    showStatus();
  } catch (e) {
    out.textContent = e.message;
  }
});

$('bk-export').addEventListener('click', async () => {
  const out = $('bk-status');
  const pass = $('pass').value;
  if (pass.length < 8) { out.textContent = 'Use a passphrase of at least 8 characters.'; return; }
  out.textContent = 'Encrypting…';
  try {
    const file = await encryptWithPassphrase(pass, await exportEverything());
    download(`feed-resurrection-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(file), 'application/json');
    out.textContent = 'Backup saved. Keep the passphrase safe: without it the file can\'t be opened.';
  } catch (e) {
    out.textContent = e.message;
  }
});

$('bk-import').addEventListener('click', async () => {
  const out = $('bk-status');
  const f = $('bk-file').files[0];
  if (!f) { out.textContent = 'Choose a backup file first.'; return; }
  out.textContent = 'Decrypting…';
  try {
    const data = await decryptWithPassphrase($('pass').value, JSON.parse(await f.text()));
    await importEverything(data);
    await pushNow();
    out.textContent = `Restored ${data.feeds.length} feeds and ${(data.articles || []).length} saved articles.`;
    showStatus();
  } catch (e) {
    out.textContent = e instanceof SyntaxError ? 'That file is not a Feed Resurrection backup.' : e.message;
  }
});
