import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeQr, rsEncode, rsGenerator, formatBits, dataCodewords, pairingToQrText, qrTextToPairing, pickVersion } from '../extension/lib/qr.js';
import { generateKeyBytes, keyToPairingCode, pairingCodeToKey } from '../extension/lib/crypto.js';
import { decodeQr } from './helpers/qr-decode.js';

test('known answer: the ISO 18004 example (01234567, version 1-M) error-correction codewords', () => {
  const data = [0x10, 0x20, 0x0c, 0x56, 0x61, 0x80, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11];
  assert.deepEqual(rsEncode(data, 10), [0xa5, 0x24, 0xd4, 0xc1, 0xed, 0x36, 0xc7, 0x87, 0x2c, 0x55]);
});

test('known answer: degree-10 generator polynomial coefficients', () => {
  // as alpha exponents: 0, 251, 67, 46, 61, 118, 70, 64, 94, 32, 45
  assert.deepEqual(rsGenerator(10), [1, 216, 194, 159, 111, 199, 94, 95, 113, 157, 193]);
});

test('known answer: format bits for level M', () => {
  assert.equal(formatBits(0).toString(2).padStart(15, '0'), '101010000010010');
  assert.equal(formatBits(1).toString(2).padStart(15, '0'), '101000100100101');
  assert.equal(formatBits(7).toString(2).padStart(15, '0'), '100101010100000');
});

test('data codewords: mode, count, padding bytes alternate EC/11', () => {
  const d = dataCodewords([0x41, 0x42], 1);
  assert.equal(d.length, 16);
  // 0100 | 00000010 | 01000001 | 01000010 | 0000 (terminator) -> 40 24 14 20
  assert.deepEqual(d.slice(0, 4), [0x40, 0x24, 0x14, 0x20]);
  assert.deepEqual(d.slice(4, 8), [0xec, 0x11, 0xec, 0x11]);
});

test('version selection by length', () => {
  assert.equal(pickVersion(1), 1);
  assert.equal(pickVersion(14), 1);
  assert.equal(pickVersion(15), 2);
  assert.equal(pickVersion(62), 4);
  assert.equal(pickVersion(106), 6);
  assert.throws(() => pickVersion(107), /Too long/);
});

test('structure: finders, timing, dark module, size', () => {
  const q = encodeQr('FR1:HELLO');
  const { modules: m, size } = q;
  assert.equal(size, 17 + 4 * q.version);
  // top-left finder: 7x7 ring with a 3x3 core
  for (let i = 0; i < 7; i++) assert.ok(m[0][i] && m[6][i] && m[i][0] && m[i][6]);
  assert.ok(m[3][3] && m[2][2] && !m[1][1] && !m[1][3]);
  for (let i = 8; i < size - 8; i++) assert.equal(m[6][i], i % 2 === 0, `timing row at ${i}`);
  assert.ok(m[size - 8][8], 'dark module');
});

test('round trip through the reference reader, many payloads and versions', () => {
  const samples = ['A', 'FR1:HELLO', 'x'.repeat(14), 'y'.repeat(15), 'z'.repeat(26), 'k'.repeat(42), 'FR1:' + 'ABCDEFGH23'.repeat(5), 'm'.repeat(62), 'n'.repeat(84), 'o'.repeat(106), 'ünïcödé ✓'];
  const versions = new Set();
  for (const t of samples) {
    const q = encodeQr(t);
    versions.add(q.version);
    assert.equal(decodeQr(q), t, `payload of ${t.length} chars (version ${q.version})`);
  }
  assert.ok(versions.size >= 5, `exercised versions: ${[...versions]}`);
});

test('every one of the 8 masks produces a valid, decodable symbol', async () => {
  const { functionPatterns, dataPositions, maskFn, allCodewords } = await import('../extension/lib/qr.js');
  const text = 'FR1:MASKCHECK';
  const bytes = [...new TextEncoder().encode(text)];
  for (let mask = 0; mask < 8; mask++) {
    const version = 1;
    const m = functionPatterns(version);
    const cw = allCodewords(dataCodewords(bytes, version), version);
    let i = 0;
    for (const [x, y] of dataPositions(m)) {
      if (i >= cw.length * 8) break;
      const dark = ((cw[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
      m.modules[y][x] = dark !== maskFn(mask)(x, y);
      i++;
    }
    // draw this mask's format bits through the same path the encoder uses
    const f = formatBits(mask);
    const size = m.size, bit = (k) => ((f >>> k) & 1) === 1;
    for (let k = 0; k <= 5; k++) m.modules[k][8] = bit(k);
    m.modules[7][8] = bit(6); m.modules[8][8] = bit(7); m.modules[8][7] = bit(8);
    for (let k = 9; k < 15; k++) m.modules[8][14 - k] = bit(k);
    for (let k = 0; k < 8; k++) m.modules[8][size - 1 - k] = bit(k);
    for (let k = 8; k < 15; k++) m.modules[size - 15 + k][8] = bit(k);
    assert.equal(decodeQr({ size, modules: m.modules }), text, `mask ${mask}`);
  }
});

test('a real pairing code fits and round-trips: key -> code -> QR -> reader -> key', async () => {
  for (let n = 0; n < 5; n++) {
    const key = generateKeyBytes();
    const text = pairingToQrText(await keyToPairingCode(key));
    const q = encodeQr(text);
    assert.ok(q.version <= 5, `version ${q.version}`);
    const scanned = decodeQr(q);
    assert.deepEqual(await pairingCodeToKey(qrTextToPairing(scanned)), key);
  }
});

test('a QR code from something else is refused, not misread as a key', () => {
  assert.throws(() => qrTextToPairing('https://example.com'), /not a Feed Resurrection/);
});

test('corrupting one module is caught by the error-correction check', () => {
  const q = encodeQr('FR1:HELLO');
  q.modules[q.size - 1][q.size - 1] = !q.modules[q.size - 1][q.size - 1];
  assert.throws(() => decodeQr(q), /error-correction|format/);
});
