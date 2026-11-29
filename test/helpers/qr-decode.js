// A reference QR reader for tests: takes a module matrix and returns the text it carries.
// It checks the format bits (both copies), removes the mask, de-interleaves the blocks and
// verifies the error-correction codewords before it trusts the data.
import { functionPatterns, dataPositions, maskFn, formatBits, blockInfo, rsEncode } from '../../extension/lib/qr.js';

export function decodeQr({ size, modules }) {
  const version = (size - 17) / 4;
  const m = functionPatterns(version);
  const bit = (x, y) => (modules[y][x] ? 1 : 0);

  const copy1 = [], copy2 = [];
  for (let i = 0; i <= 5; i++) copy1[i] = bit(8, i);
  copy1[6] = bit(8, 7); copy1[7] = bit(8, 8); copy1[8] = bit(7, 8);
  for (let i = 9; i < 15; i++) copy1[i] = bit(14 - i, 8);
  for (let i = 0; i < 8; i++) copy2[i] = bit(size - 1 - i, 8);
  for (let i = 8; i < 15; i++) copy2[i] = bit(8, size - 15 + i);
  const toNum = (a) => a.reduce((n, b, i) => n | (b << i), 0);
  const f1 = toNum(copy1), f2 = toNum(copy2);
  if (f1 !== f2) throw new Error('format copies disagree');
  const mask = [0, 1, 2, 3, 4, 5, 6, 7].find((k) => formatBits(k) === f1);
  if (mask === undefined) throw new Error('format bits are not valid for level M');
  if (!modules[size - 8][8]) throw new Error('dark module missing');

  const bits = [];
  for (const [x, y] of dataPositions(m)) bits.push(bit(x, y) ^ (maskFn(mask)(x, y) ? 1 : 0));
  const [dataTotal, ecLen, blocks] = blockInfo(version);
  const totalCw = dataTotal + ecLen * blocks;
  const cw = [];
  for (let i = 0; i < totalCw; i++) cw.push(parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2));

  const per = dataTotal / blocks;
  const dataBlocks = Array.from({ length: blocks }, () => []);
  const ecBlocks = Array.from({ length: blocks }, () => []);
  let k = 0;
  for (let i = 0; i < per; i++) for (let b = 0; b < blocks; b++) dataBlocks[b].push(cw[k++]);
  for (let i = 0; i < ecLen; i++) for (let b = 0; b < blocks; b++) ecBlocks[b].push(cw[k++]);
  for (let b = 0; b < blocks; b++) {
    const want = rsEncode(dataBlocks[b], ecLen);
    if (want.join() !== ecBlocks[b].join()) throw new Error(`error-correction check failed in block ${b}`);
  }

  const data = dataBlocks.flat();
  const stream = data.map((c) => c.toString(2).padStart(8, '0')).join('');
  if (stream.slice(0, 4) !== '0100') throw new Error('not byte mode');
  const len = parseInt(stream.slice(4, 12), 2);
  const bytes = [];
  for (let i = 0; i < len; i++) bytes.push(parseInt(stream.slice(12 + i * 8, 20 + i * 8), 2));
  return new TextDecoder().decode(new Uint8Array(bytes));
}
