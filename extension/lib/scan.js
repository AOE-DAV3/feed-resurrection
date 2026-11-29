// Camera scanning of the pairing QR code. Uses the browser's built-in BarcodeDetector,
// which not every browser or platform provides, so callers must check qrScanSupport() first
// and fall back to typing the pairing code.
import { QR_PREFIX } from './qr.js';

/** { ok: true } or { ok: false, reason } in plain words. */
export async function qrScanSupport() {
  if (!navigator.mediaDevices?.getUserMedia) return { ok: false, reason: "This browser can't open a camera here." };
  if (typeof BarcodeDetector === 'undefined') return { ok: false, reason: "This browser can't read QR codes from the camera." };
  try {
    const formats = await BarcodeDetector.getSupportedFormats();
    if (!formats.includes('qr_code')) return { ok: false, reason: "This computer's browser can't read QR codes from the camera." };
  } catch {
    return { ok: false, reason: "This browser can't read QR codes from the camera." };
  }
  return { ok: true };
}

/**
 * Open the camera in `video` and resolve with the text of the first Feed Resurrection QR code seen.
 * Abort with `signal` to stop. The camera is always released. Nothing is recorded or uploaded.
 */
export async function scanForPairingQr(video, signal) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch (e) {
    throw new Error(e.name === 'NotAllowedError' ? 'Camera access was blocked. Allow it for this page, or type the code instead.' : "Couldn't open a camera. Type the code instead.");
  }
  try {
    video.srcObject = stream;
    await video.play();
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    while (!signal.aborted) {
      const found = await detector.detect(video).catch(() => []);
      const hit = found.find((f) => typeof f.rawValue === 'string' && f.rawValue.startsWith(QR_PREFIX));
      if (hit) return hit.rawValue;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('Scanning stopped.');
  } finally {
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  }
}
