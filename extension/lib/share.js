// Copy an article's link, or hand it to the system share sheet where the browser has one.
// Only the link (and title, for the share sheet) is shared; nothing is sent anywhere by us.

/** Copy text. Returns { ok: true } or { ok: false, message } in plain words. */
export async function copyText(text, clip = globalThis.navigator?.clipboard) {
  if (!clip || typeof clip.writeText !== 'function') return { ok: false, message: "This browser won't let the page copy for you." };
  try {
    await clip.writeText(text);
    return { ok: true };
  } catch {
    return { ok: false, message: "The browser blocked copying." };
  }
}

/** True when the browser offers a system share sheet for links. */
export function canShare(nav = globalThis.navigator) {
  if (!nav || typeof nav.share !== 'function') return false;
  try { return typeof nav.canShare !== 'function' || nav.canShare({ url: 'https://example.com/' }); } catch { return false; }
}

/**
 * Open the share sheet. Returns { ok: true }, { ok: false, cancelled: true } when the person closes
 * the sheet (not an error), or { ok: false, message } when the browser refuses.
 */
export async function shareLink({ title, url }, nav = globalThis.navigator) {
  if (!canShare(nav)) return { ok: false, message: "This browser doesn't have a share sheet." };
  try {
    await nav.share({ title: title || undefined, url });
    return { ok: true };
  } catch (e) {
    if (e && e.name === 'AbortError') return { ok: false, cancelled: true };
    return { ok: false, message: "The browser couldn't open the share sheet." };
  }
}
