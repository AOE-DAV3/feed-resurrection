// Packs extension/ into demo/feed-resurrection-extension.zip, inside one folder called
// feed-resurrection/, so unzipping anywhere gives a single folder with manifest.json directly inside it.
// Dependency-free: writes the ZIP format directly with node:zlib.
import { readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { join, relative, dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync, crc32 } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'extension');
const CORE = join(ROOT, 'core');
const OUT = join(ROOT, 'demo', 'feed-resurrection-extension.zip');

async function walk(dir) {
  const out = [];
  for (const name of (await readdir(dir)).sort()) {
    const p = join(dir, name);
    if ((await stat(p)).isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };

const files = await walk(SRC);
const parts = [];
const central = [];
let offset = 0;
const DOS_TIME = 0, DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1; // fixed stamp keeps builds reproducible

// The repo keeps the shared modules in core/ and leaves one-line shims in extension/lib/
// (export * from '../../core/x.js'). A browser can't load files from outside an extension's own
// folder, so the zip carries the real core code in place of each shim, and imports that point
// at ../../core/ are pointed at the sibling file instead. The installed extension is self-contained.
const SHIM = /^export \* from '\.\.\/\.\.\/core\/([a-z-]+\.js)';\s*$/;
async function packaged(file) {
  const data = await readFile(file);
  if (!file.endsWith('.js')) return data;
  const text = data.toString('utf8');
  const shim = SHIM.exec(text);
  if (shim) return readFile(join(CORE, shim[1]));
  return text.includes("'../../core/") ? Buffer.from(text.replace(/'\.\.\/\.\.\/core\//g, "'./")) : data;
}

// The dead feeds' vault: the repo keeps one copy, in the web app's data folder; the extension gets it as data/vault.json.
const EXTRA = [[join(ROOT, 'app', 'data', 'vault.json'), 'data/vault.json']];
const entries = [...files.map((f) => [f, relative(SRC, f).split(sep).join('/')]), ...EXTRA];

for (const [file, path] of entries) {
  const name = Buffer.from('feed-resurrection/' + path);
  const data = await packaged(file);
  const comp = deflateRawSync(data);
  const crc = crc32(data);
  const local = Buffer.concat([u32(0x04034b50), u16(20), u16(0x0800), u16(8), u16(DOS_TIME), u16(DOS_DATE), u32(crc), u32(comp.length), u32(data.length), u16(name.length), u16(0), name, comp]);
  central.push(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(8), u16(DOS_TIME), u16(DOS_DATE), u32(crc), u32(comp.length), u32(data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name]));
  parts.push(local);
  offset += local.length;
}
const cd = Buffer.concat(central);
const end = Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length), u32(cd.length), u32(offset), u16(0)]);
await writeFile(OUT, Buffer.concat([...parts, cd, end]));
console.log(`wrote ${relative(ROOT, OUT)} (${entries.length} files)`);
