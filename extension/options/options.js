import { getPairingCode, adoptPairingCode, isEnabled, setEnabled, pull, pushNow, getStatus, clearSyncedData } from '../lib/syncer.js';
import { mountThemePicker } from '../lib/theme.js';
import { subscribeAll, exportEverything, importEverything } from '../lib/store.js';
import { importOpml } from '../lib/opml.js';
import { downloadText } from '../lib/download.js';
import { exportSubscriptions } from '../lib/exportflow.js';
import { encryptWithPassphrase, decryptWithPassphrase } from '../lib/crypto.js';
import { guessKind } from '../lib/health.js';
import { refreshAll } from '../lib/refresh.js';
import { encodeQr, pairingToQrText, qrTextToPairing } from '../lib/qr.js';
import { qrScanSupport, scanForPairingQr } from '../lib/scan.js';

const $ = (id) => document.getElementById(id);


async function showStatus() {
  const s = await getStatus();
  const node = $('sync-status');
  node.textContent = s ? `${s.message} (${new Date(s.at).toLocaleString()})` : 'Not synced yet.';
  node.className = s && !s.ok ? 'err' : s && s.droppedMarks ? 'warn' : 'muted';
}

(async () => {
  $('sync-on').checked = await isEnabled();
  showStatus();
})();

$('sync-on').addEventListener('change', async (e) => { await setEnabled(e.target.checked); showStatus(); });
$('sync-now').addEventListener('click', async () => { await pull(); await pushNow(); showStatus(); });
$('sync-clear').addEventListener('click', async () => {
  if (!confirm("Clear the synced copy from Chrome's sync storage? Your feeds and articles on this computer stay. Your other computers keep theirs, and the next one to sync writes a fresh copy.")) return;
  await clearSyncedData();
  showStatus();
});

function drawQr(canvas, text) {
  const { size, modules } = encodeQr(text);
  const quiet = 4, scale = Math.floor(264 / (size + quiet * 2));
  const px = (size + quiet * 2) * scale;
  canvas.width = canvas.height = px;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, px, px);
  g.fillStyle = '#000';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (modules[y][x]) g.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
}

$('show-code').addEventListener('click', async () => {
  const code = await getPairingCode();
  $('code').textContent = code;
  drawQr($('qr'), pairingToQrText(code));
  $('code-box').hidden = false;
});

function hideCode() {
  $('code-box').hidden = true;
  $('code').textContent = '';
  const c = $('qr');
  c.getContext('2d').clearRect(0, 0, c.width, c.height);
}
$('hide-code').addEventListener('click', hideCode);

async function useCode(code, out) {
  try {
    if (!confirm("Replace this computer's key with the one from your other computer?")) return;
    const r = await adoptPairingCode(code);
    out.textContent = r.ok ? 'Done. This computer now shares your synced data.' : r.message;
    $('code-in').value = '';
    showStatus();
  } catch (e) {
    out.textContent = e.message;
  }
}

$('adopt').addEventListener('click', () => useCode($('code-in').value, $('adopt-status')));

// Camera scan. Only offered where the browser can really read QR codes; otherwise say so and point to the typed code.
let scanAbort;
qrScanSupport().then((s) => {
  if (!s.ok) {
    $('scan').disabled = true;
    $('scan-status').textContent = `${s.reason} Type the pairing code below instead.`;
  }
});

$('scan').addEventListener('click', async () => {
  const status = $('scan-status');
  scanAbort = new AbortController();
  $('scan').hidden = true;
  $('scan-stop').hidden = false;
  $('scan-video').hidden = false;
  status.textContent = 'Point the camera at the QR code on your other computer.';
  try {
    const text = await scanForPairingQr($('scan-video'), scanAbort.signal);
    status.textContent = 'Got it.';
    await useCode(qrTextToPairing(text), status);
  } catch (e) {
    status.textContent = e.message;
  } finally {
    $('scan').hidden = false;
    $('scan-stop').hidden = true;
    $('scan-video').hidden = true;
  }
});
$('scan-stop').addEventListener('click', () => scanAbort?.abort());

// Notifications are off unless this box is ticked.
chrome.storage.local.get('notifyRevival').then(({ notifyRevival }) => { $('notify-on').checked = notifyRevival === true; });
$('notify-on').addEventListener('change', (e) => chrome.storage.local.set({ notifyRevival: e.target.checked }));

$('opml-export').addEventListener('click', async () => {
  $('opml-status').textContent = (await exportSubscriptions()).message;
});

$('opml-import').addEventListener('click', async () => {
  const out = $('opml-status');
  const file = $('opml-file').files[0];
  if (!file) { out.textContent = 'Choose an OPML file first.'; return; }
  try {
    const { feeds: found, skipped, repeated } = importOpml(await file.text(), { report: true });
    const { added, existing } = await subscribeAll(found, (f) => f.kind || guessKind(f.url, null));
    const notes = [];
    if (existing) notes.push(`${existing} you already follow`);
    if (repeated) notes.push(`${repeated} listed twice in the file`);
    if (skipped) notes.push(`${skipped} with an address that isn't a web feed`);
    const tail = notes.length ? ` Left out: ${notes.join(', ')}.` : '';
    if (!added) { out.textContent = `No new feeds to add.${tail}`; return; }
    out.textContent = `Added ${added} feeds. Fetching their articles…${tail}`;
    await pushNow();
    await refreshAll();
    out.textContent = `Added ${added} feeds and fetched their articles.${tail}`;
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
    downloadText(`feed-resurrection-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(file), 'application/json');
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

mountThemePicker(document.getElementById('theme'));
