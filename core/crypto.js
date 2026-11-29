// All cryptography lives here: AES-256-GCM via WebCrypto, nothing home-made.

const enc = new TextEncoder();
const dec = new TextDecoder();

export function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function b64ToBytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const toB64Url = (b) => bytesToB64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function collect(stream) {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function gzip(bytes) {
  return collect(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip')));
}

export async function gunzip(bytes) {
  return collect(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')));
}

// ---- the device key --------------------------------------------------------

/** 32 random bytes. Generated on the device and kept in chrome.storage.local only. */
export function generateKeyBytes() {
  return crypto.getRandomValues(new Uint8Array(32));
}

function aesKey(rawBytes, usages) {
  return crypto.subtle.importKey('raw', rawBytes, 'AES-GCM', false, usages);
}

/** Encrypt bytes. Output is iv (12 bytes) followed by ciphertext+tag. A fresh random IV every call. */
export async function encryptBytes(keyBytes, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(keyBytes, ['encrypt']), plain));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv, 0);
  out.set(ct, 12);
  return out;
}

export async function decryptBytes(keyBytes, blob) {
  if (blob.length < 29) throw new Error('Encrypted data is too short');
  const iv = blob.subarray(0, 12);
  const ct = blob.subarray(12);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await aesKey(keyBytes, ['decrypt']), ct));
}

/** Compress, then encrypt, then base64. This is the only form that ever reaches the sync store. */
export async function sealJson(keyBytes, obj) {
  const packed = await gzip(enc.encode(JSON.stringify(obj)));
  return bytesToB64(await encryptBytes(keyBytes, packed));
}

export async function openJson(keyBytes, b64) {
  const packed = await decryptBytes(keyBytes, b64ToBytes(b64));
  return JSON.parse(dec.decode(await gunzip(packed)));
}

// ---- short hashes for read state -------------------------------------------

/** 6 bytes of SHA-256, base64url: 8 characters per article. */
export async function shortHash(text) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
  return toB64Url(d.subarray(0, 6));
}

// ---- pairing code: the one-time key transfer -------------------------------

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32(bytes) {
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function unbase32(str) {
  let bits = 0, value = 0;
  const out = [];
  for (const ch of str) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('Invalid character in pairing code');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

async function checksum(keyBytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', keyBytes)).subarray(0, 2);
}

/** Key + 2 checksum bytes, base32, in groups of five: easy to read aloud, type, or copy. */
export async function keyToPairingCode(keyBytes) {
  const all = new Uint8Array(34);
  all.set(keyBytes, 0);
  all.set(await checksum(keyBytes), 32);
  return base32(all).match(/.{1,5}/g).join('-');
}

export async function pairingCodeToKey(code) {
  const clean = String(code).toUpperCase().replace(/[^A-Z2-7]/g, '');
  const bytes = unbase32(clean).subarray(0, 34);
  if (bytes.length < 34) throw new Error('That pairing code is too short');
  const key = bytes.slice(0, 32);
  const sum = await checksum(key);
  if (sum[0] !== bytes[32] || sum[1] !== bytes[33]) throw new Error('That pairing code has a typo. Check it and try again.');
  return key;
}

// ---- passphrase backup (separate from sync) --------------------------------

const PBKDF2_ITERATIONS = 600000;

async function passphraseKey(passphrase, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, 256);
  return new Uint8Array(bits);
}

export const BACKUP_FORMAT = 'feed-resurrection-backup';
export const RESURRECT_FORMAT = 'feed-resurrection-resurrect';
const FORMAT_NAMES = { [BACKUP_FORMAT]: 'a Feed Resurrection backup file', [RESURRECT_FORMAT]: 'a .resurrect file from Feed Resurrection' };

// The 3rd argument is either the old iteration count (a number) or { iterations, format }.
function encryptOptions(arg) {
  if (typeof arg === 'number') return { iterations: arg, format: BACKUP_FORMAT };
  return { iterations: arg?.iterations ?? PBKDF2_ITERATIONS, format: arg?.format ?? BACKUP_FORMAT };
}

/**
 * Encrypt an object with a passphrase: PBKDF2-SHA256 -> AES-256-GCM over gzipped JSON.
 * `format` names the kind of file (a backup, or a web-app .resurrect file), so one can't be opened as the other.
 */
export async function encryptWithPassphrase(passphrase, obj, options) {
  if (!passphrase) throw new Error('A passphrase is required');
  const { iterations, format } = encryptOptions(options);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await passphraseKey(passphrase, salt, iterations);
  const packed = await gzip(enc.encode(JSON.stringify(obj)));
  const blob = await encryptBytes(key, packed);
  return {
    format,
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: bytesToB64(salt),
    data: bytesToB64(blob),
  };
}

const DAMAGED = "This file is damaged and can't be opened. Try downloading it again, or use a fresh export.";
function decodeB64(v) {
  if (typeof v !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(v) || v.length % 4) return null;
  try { return b64ToBytes(v); } catch { return null; }
}

// The 3rd argument is either the old format string or { format }.
export async function decryptWithPassphrase(passphrase, file, options) {
  const format = (typeof options === 'string' ? options : options?.format) ?? BACKUP_FORMAT;
  if (!file || file.format !== format) throw new Error(`This is not ${FORMAT_NAMES[format] || 'a Feed Resurrection file'}`);
  // check the file's structure before any passphrase work, so damage isn't reported as a wrong passphrase
  const salt = decodeB64(file.salt);
  const blob = decodeB64(file.data);
  if (!Number.isInteger(file.iterations) || file.iterations < 1 || !salt || salt.length !== 16 || !blob || blob.length < 29) throw new Error(DAMAGED);
  const key = await passphraseKey(passphrase, salt, file.iterations);
  try {
    const packed = await decryptBytes(key, blob);
    return JSON.parse(dec.decode(await gunzip(packed)));
  } catch {
    throw new Error('Wrong passphrase, or the backup file is damaged');
  }
}
