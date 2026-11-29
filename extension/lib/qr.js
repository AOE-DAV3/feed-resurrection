// QR Code encoder. Byte mode, error correction level M, versions 1 to 6 (up to 106 bytes),
// which is plenty for a 32-byte key written as text. Written from the ISO/IEC 18004 description.
// Dependency-free so the options page can draw the code with no network and no library.

// version -> [data codewords, EC codewords per block, number of blocks] for level M
const EC_M = { 1: [16, 10, 1], 2: [28, 16, 1], 3: [44, 26, 1], 4: [64, 18, 2], 5: [86, 24, 2], 6: [108, 16, 4] };
const MAX_VERSION = 6;

// ---- Reed-Solomon over GF(256), polynomial x^8 + x^4 + x^3 + x^2 + 1 ------------------------

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const gmul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

/** Generator polynomial of the given degree, highest term first (leading 1 included). */
export function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gmul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

/** The error-correction codewords for one block of data. */
export function rsEncode(data, ecLen) {
  const gen = rsGenerator(ecLen);
  const rem = new Array(ecLen).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem.shift();
    rem.push(0);
    for (let i = 0; i < ecLen; i++) rem[i] ^= gmul(gen[i + 1], factor);
  }
  return rem;
}

// ---- codewords ------------------------------------------------------------------------------

/** [data codewords, EC codewords per block, blocks] for a version at level M. */
export const blockInfo = (version) => EC_M[version];

export function pickVersion(byteLength) {
  for (let v = 1; v <= MAX_VERSION; v++) if (byteLength <= Math.floor((EC_M[v][0] * 8 - 12) / 8)) return v;
  throw new Error(`Too long for this QR encoder (${byteLength} bytes, max ${Math.floor((EC_M[MAX_VERSION][0] * 8 - 12) / 8)})`);
}

export function dataCodewords(bytes, version) {
  const capacity = EC_M[version][0];
  const bits = [];
  const push = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  push(0b0100, 4); // byte mode
  push(bytes.length, 8); // character count (8 bits for versions 1 to 9)
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capacity * 8 - bits.length)); // terminator
  while (bits.length % 8) bits.push(0);
  const out = [];
  for (let i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; out.length < capacity; pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

/** Split into blocks, add error correction, and interleave. */
export function allCodewords(data, version) {
  const [total, ecLen, blocks] = EC_M[version];
  const per = total / blocks;
  const d = [], e = [];
  for (let b = 0; b < blocks; b++) {
    const block = data.slice(b * per, (b + 1) * per);
    d.push(block);
    e.push(rsEncode(block, ecLen));
  }
  const out = [];
  for (let i = 0; i < per; i++) for (const block of d) out.push(block[i]);
  for (let i = 0; i < ecLen; i++) for (const block of e) out.push(block[i]);
  return out;
}

// ---- matrix ---------------------------------------------------------------------------------

/** 15 format bits for level M and a mask: 5 data bits, 10 BCH bits, XOR 0x5412. */
export function formatBits(mask) {
  const data = (0b00 << 3) | mask; // level M is 00
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => ((((x + y) % 2) + ((x * y) % 3)) % 2) === 0,
];
export const maskFn = (i) => MASKS[i];

function blank(version) {
  const size = 17 + 4 * version;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const isFn = Array.from({ length: size }, () => new Array(size).fill(false));
  return { size, modules, isFn };
}

function setFn(m, x, y, dark) {
  m.modules[y][x] = dark;
  m.isFn[y][x] = true;
}

function drawFormat(m, mask) {
  const bits = formatBits(mask);
  const bit = (i) => ((bits >>> i) & 1) === 1;
  const { size } = m;
  // first copy, around the top-left finder
  for (let i = 0; i <= 5; i++) setFn(m, 8, i, bit(i));
  setFn(m, 8, 7, bit(6));
  setFn(m, 8, 8, bit(7));
  setFn(m, 7, 8, bit(8));
  for (let i = 9; i < 15; i++) setFn(m, 14 - i, 8, bit(i));
  // second copy, split between the other two finders
  for (let i = 0; i < 8; i++) setFn(m, size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) setFn(m, 8, size - 15 + i, bit(i));
  setFn(m, 8, size - 8, true); // the always-dark module
}

/** An empty matrix with every function pattern drawn (finders, timing, alignment, format area). */
export function functionPatterns(version) {
  const m = blank(version);
  const { size } = m;
  for (let i = 0; i < size; i++) {
    setFn(m, 6, i, i % 2 === 0);
    setFn(m, i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      setFn(m, x, y, dist !== 2 && dist !== 4);
    }
  }
  if (version >= 2) {
    const c = size - 7; // the single alignment pattern of versions 2 to 6
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setFn(m, c + dx, c + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  drawFormat(m, 0);
  return m;
}

/** The order in which data modules are visited: two-column strips, right to left, snaking up and down. */
export function* dataPositions(m) {
  const { size, isFn } = m;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = upward ? size - 1 - vert : vert;
        if (!isFn[y][x]) yield [x, y];
      }
    }
  }
}

function penalty(m) {
  const { size, modules } = m;
  let p = 0;
  const line = (get) => {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && get(i) === get(i - 1)) run++;
      else { if (run >= 5) p += run - 2; run = 1; }
    }
    for (let i = 0; i + 11 <= size; i++) {
      const w = [];
      for (let k = 0; k < 11; k++) w.push(get(i + k) ? 1 : 0);
      const s = w.join('');
      if (s === '00001011101' || s === '10111010000') p += 40;
    }
  };
  for (let y = 0; y < size; y++) line((i) => modules[y][i]);
  for (let x = 0; x < size; x++) line((i) => modules[i][x]);
  let dark = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (modules[y][x]) dark++;
    if (x + 1 < size && y + 1 < size && modules[y][x] === modules[y][x + 1] && modules[y][x] === modules[y + 1][x] && modules[y][x] === modules[y + 1][x + 1]) p += 3;
  }
  const total = size * size;
  p += 10 * (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1);
  return p;
}

/** Encode text as a QR code. Returns { version, size, modules } where modules[y][x] is true for dark. */
export function encodeQr(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const version = pickVersion(bytes.length);
  const codewords = allCodewords(dataCodewords(bytes, version), version);
  const m = functionPatterns(version);

  let i = 0;
  for (const [x, y] of dataPositions(m)) {
    if (i >= codewords.length * 8) break; // leftover remainder modules stay light
    m.modules[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
    i++;
  }

  const flip = (mask) => {
    for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (!m.isFn[y][x] && MASKS[mask](x, y)) m.modules[y][x] = !m.modules[y][x];
  };
  let best = 0, bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    flip(mask);
    drawFormat(m, mask);
    const score = penalty(m);
    if (score < bestScore) { bestScore = score; best = mask; }
    flip(mask);
  }
  flip(best);
  drawFormat(m, best);
  return { version, size: m.size, modules: m.modules, mask: best };
}

/** The text a QR code carries for a pairing code. The prefix lets a scanner tell it from other codes. */
export const QR_PREFIX = 'FR1:';
export const pairingToQrText = (code) => QR_PREFIX + String(code).replace(/[^A-Za-z2-7]/g, '').toUpperCase();
export const qrTextToPairing = (text) => {
  const t = String(text).trim();
  if (!t.startsWith(QR_PREFIX)) throw new Error('That QR code is not a Feed Resurrection pairing code.');
  return t.slice(QR_PREFIX.length);
};
