// Draws the extension icon (an RSS glyph on a rounded square) as PNG files. No dependencies.
//   npm run icons
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../extension/icons');
const BG = [180, 73, 31]; // the accent colour
const FG = [255, 255, 255];

function chunk(type, data) {
  const t = Buffer.from(type);
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}

/** Coverage of the glyph at a point in 0..1 space. */
function inside(u, v) {
  // rounded square
  const r = 0.2, cx = Math.min(Math.max(u, r), 1 - r), cy = Math.min(Math.max(v, r), 1 - r);
  if ((u - cx) ** 2 + (v - cy) ** 2 > r * r) return null;
  // RSS glyph: a dot and two arcs around the bottom-left corner
  const ox = 0.30, oy = 0.70;
  const d = Math.hypot(u - ox, v - oy);
  const arc = (lo, hi) => d >= lo && d <= hi && u >= ox - 0.001 && v <= oy + 0.001;
  return d <= 0.085 || arc(0.19, 0.265) || arc(0.36, 0.435) ? FG : BG;
}

function png(size) {
  const SS = 4; // supersample for smooth edges
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const c = inside((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
        if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      const n = SS * SS;
      raw[o] = a ? Math.round(r / a) : 0;
      raw[o + 1] = a ? Math.round(g / a) : 0;
      raw[o + 2] = a ? Math.round(b / a) : 0;
      raw[o + 3] = Math.round((a / n) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

await mkdir(OUT, { recursive: true });
for (const s of [16, 48, 128]) await writeFile(`${OUT}/icon${s}.png`, png(s));
console.log('wrote extension/icons/icon{16,48,128}.png');
