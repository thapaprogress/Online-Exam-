import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DESKTOP_DIR = path.join(ROOT, 'desktop');
const DESKTOP_BUILD_DIR = path.join(DESKTOP_DIR, 'build');
const DESKTOP_DIST_DIR = path.join(DESKTOP_DIR, 'dist');

// ─── Pure-Node PNG + Windows ICO Icon Generator (QuietCue Dark Studio Mark) ──
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderQuietCuePng(size) {
  const rgba = Buffer.alloc(size * size * 4);

  const setPixel = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = (y * size + x) * 4;
    rgba[idx] = r;
    rgba[idx + 1] = g;
    rgba[idx + 2] = b;
    rgba[idx + 3] = a;
  };

  // Rounded dark studio tile (#0B0F17 with #172033 inner highlight & 3 crisp waveform bars)
  const radius = size * 0.22;
  const inRoundedRect = (x, y, rx, ry, rw, rh, rad) => {
    const cx = Math.max(rx + rad, Math.min(x, rx + rw - rad));
    const cy = Math.max(ry + rad, Math.min(y, ry + rh - rad));
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= rad * rad;
  };

  const bars = [
    { x: 0.21, y: 0.37, w: 0.11, h: 0.26, color: [59, 130, 246] },   // #3B82F6
    { x: 0.445, y: 0.22, w: 0.11, h: 0.56, color: [241, 245, 249] }, // #F1F5F9
    { x: 0.68, y: 0.32, w: 0.11, h: 0.36, color: [96, 165, 250] },  // #60A5FA
  ];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!inRoundedRect(x, y, 0, 0, size - 1, size - 1, radius)) {
        setPixel(x, y, 0, 0, 0, 0);
        continue;
      }

      // Subtle hairline border
      const isBorder = !inRoundedRect(
        x,
        y,
        Math.max(1, size * 0.03),
        Math.max(1, size * 0.03),
        size - Math.max(2, size * 0.06) - 1,
        size - Math.max(2, size * 0.06) - 1,
        Math.max(2, radius * 0.88)
      );

      if (isBorder) {
        setPixel(x, y, 39, 53, 82, 255);
      } else {
        setPixel(x, y, 17, 24, 39, 255); // #111827
      }

      for (const bar of bars) {
        const bx = bar.x * size;
        const by = bar.y * size;
        const bw = bar.w * size;
        const bh = bar.h * size;
        if (inRoundedRect(x, y, bx, by, bw, bh, bw * 0.48)) {
          setPixel(x, y, bar.color[0], bar.color[1], bar.color[2], 255);
        }
      }
    }
  }

  // Raw PNG scanlines (filter type 0 per row)
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildMultiResIco(pngBuffersWithSizes) {
  const count = pngBuffersWithSizes.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;

  for (const { size, buffer } of pngBuffersWithSizes) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0; // palette colors
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(buffer.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += buffer.length;
  }

  return Buffer.concat([
    header,
    ...dirEntries,
    ...pngBuffersWithSizes.map((item) => item.buffer),
  ]);
}

function generateDesktopIcons() {
  fs.mkdirSync(DESKTOP_BUILD_DIR, { recursive: true });
  const sizes = [16, 32, 48, 64, 128, 256];
  const rendered = sizes.map((size) => ({ size, buffer: renderQuietCuePng(size) }));

  const icoBuffer = buildMultiResIco(rendered);
  fs.writeFileSync(path.join(DESKTOP_BUILD_DIR, 'icon.ico'), icoBuffer);

  const icon256 = rendered.find((r) => r.size === 256).buffer;
  const tray32 = rendered.find((r) => r.size === 32).buffer;
  fs.writeFileSync(path.join(DESKTOP_BUILD_DIR, 'icon.png'), icon256);
  fs.writeFileSync(path.join(DESKTOP_BUILD_DIR, 'tray-icon.png'), tray32);
  console.log('Generated desktop/build/icon.ico, icon.png, and tray-icon.png');
}

function copyDirRecursive(src, dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

async function bundleEmbeddedServer() {
  const outfile = path.join(DESKTOP_DIR, 'server-bundle.cjs');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'server.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    // Vite is dev-only; never loaded when running in production embedded desktop mode
    external: ['vite'],
    define: {
      'process.env.NODE_ENV': '"production"',
    },
    logLevel: 'info',
  });
  console.log(`Bundled self-contained local server -> ${path.relative(ROOT, outfile)}`);
}

async function main() {
  console.log('1/4 Building React SPA with Vite...');
  execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });

  console.log('2/4 Copying compiled frontend dist/ into desktop/dist/...');
  copyDirRecursive(path.join(ROOT, 'dist'), DESKTOP_DIST_DIR);

  console.log('3/4 Bundling self-contained Express + WebSocket server for Electron...');
  await bundleEmbeddedServer();

  console.log('4/4 Generating multi-resolution Windows .ico and System Tray PNG icons...');
  generateDesktopIcons();

  console.log('\nDesktop bundle ready! Run "npm run build:win" on Windows (or trigger GitHub Actions) to produce QuietCue-Setup.exe and QuietCue-Portable.exe.');
}

main().catch((err) => {
  console.error('Desktop build failed:', err);
  process.exit(1);
});
