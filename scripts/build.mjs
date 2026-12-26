import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const iconsDir = path.join(rootDir, "icons");
const distDir = path.join(rootDir, "dist");

// CRC-32 for PNG chunks
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter none
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Draw an anti-aliased HTB-inspired rounded badge with neon-green isometric cube + down arrow.
 * @param {number} size
 * @returns {Buffer}
 */
function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const bgR = 0x0b, bgG = 0x12, bgB = 0x1f;
  const surfR = 0x14, surfG = 0x1d, surfB = 0x2b;
  const borderR = 0x26, borderG = 0x34, borderB = 0x49;
  const accR = 0x9f, accG = 0xef, accB = 0x00;

  function sdRoundedBox(px, py, cx, cy, bx, by, r) {
    const dx = Math.abs(px - cx) - bx + r;
    const dy = Math.abs(py - cy) - by + r;
    const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
    const inside = Math.min(Math.max(dx, dy), 0);
    return outside + inside - r;
  }

  function sdSegment(px, py, ax, ay, bx, by) {
    const pax = px - ax;
    const pay = py - ay;
    const bax = bx - ax;
    const bay = by - ay;
    const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay || 1)));
    return Math.hypot(pax - bax * h, pay - bay * h);
  }

  function blend(idx, r, g, b, alpha) {
    const a = Math.max(0, Math.min(1, alpha));
    const inv = 1 - a;
    buf[idx] = Math.round(r * a + buf[idx] * inv);
    buf[idx + 1] = Math.round(g * a + buf[idx + 1] * inv);
    buf[idx + 2] = Math.round(b * a + buf[idx + 2] * inv);
    buf[idx + 3] = Math.round(Math.min(255, buf[idx + 3] + a * (255 - buf[idx + 3])));
  }

  // Normalized coordinates in [-1, 1]
  const pxScale = 2 / size;
  const aa = pxScale * 0.9;

  // Hexagon vertices (HTB cube silhouette)
  const hexR = 0.66;
  const hexPts = [];
  for (let i = 0; i < 6; i++) {
    const angle = (-90 + i * 60) * (Math.PI / 180);
    hexPts.push([Math.cos(angle) * hexR, Math.sin(angle) * hexR]);
  }
  const stroke = size <= 16 ? 0.14 : 0.105;

  for (let y = 0; y < size; y++) {
    const ny = ((y + 0.5) / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const idx = (y * size + x) * 4;

      // Rounded square background
      const boxDist = sdRoundedBox(nx, ny, 0, 0, 0.96, 0.96, 0.38);
      if (boxDist > aa) {
        continue;
      }
      const boxAlpha = Math.max(0, Math.min(1, (aa - boxDist) / (2 * aa)));
      const t = (ny + 1) * 0.5;
      const r = bgR + (surfR - bgR) * t;
      const g = bgG + (surfG - bgG) * t;
      const b = bgB + (surfB - bgB) * t;
      blend(idx, r, g, b, boxAlpha);

      // Subtle border ring
      const borderDist = Math.abs(boxDist + 0.04) - 0.035;
      if (borderDist < aa) {
        const ba = Math.max(0, Math.min(1, (aa - borderDist) / (2 * aa))) * 0.9 * boxAlpha;
        blend(idx, borderR, borderG, borderB, ba);
      }

      // Outer hexagon outline
      let minDist = Infinity;
      for (let i = 0; i < 6; i++) {
        const [ax, ay] = hexPts[i];
        const [bx, by] = hexPts[(i + 1) % 6];
        minDist = Math.min(minDist, sdSegment(nx, ny, ax, ay, bx, by));
      }

      // Inner down-arrow (representing Markdown export)
      const arrowStem = sdSegment(nx, ny, 0, -0.32, 0, 0.25);
      const arrowLeft = sdSegment(nx, ny, -0.25, 0.03, 0, 0.28);
      const arrowRight = sdSegment(nx, ny, 0.25, 0.03, 0, 0.28);
      const arrowDist = Math.min(arrowStem, arrowLeft, arrowRight);

      const glyphDist = Math.min(minDist - stroke * 0.62, arrowDist - stroke * 0.58);
      if (glyphDist < aa) {
        const ga = Math.max(0, Math.min(1, (aa - glyphDist) / (2 * aa))) * boxAlpha;
        blend(idx, accR, accG, accB, ga);
      }
    }
  }

  return encodePng(size, size, buf);
}

function generateIcons() {
  fs.mkdirSync(iconsDir, { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    const png = renderIcon(size);
    const outPath = path.join(iconsDir, `icon${size}.png`);
    fs.writeFileSync(outPath, png);
    console.log(`Generated ${path.relative(rootDir, outPath)} (${png.length} bytes)`);
  }
}

function validateManifest() {
  const manifestPath = path.join(rootDir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  if (manifest.manifest_version !== 3) {
    throw new Error(`Expected manifest_version 3, got ${manifest.manifest_version}`);
  }

  const requiredFiles = [
    manifest.background?.service_worker,
    manifest.action?.default_popup,
    ...Object.values(manifest.icons || {}),
    ...Object.values(manifest.action?.default_icon || {}),
    ...(manifest.content_scripts || []).flatMap((cs) => cs.js || []),
  ].filter(Boolean);

  for (const rel of requiredFiles) {
    const full = path.join(rootDir, rel);
    if (!fs.existsSync(full)) {
      throw new Error(`Manifest references missing file: ${rel}`);
    }
  }

  console.log(`Validated manifest.json (v${manifest.version}, ${requiredFiles.length} referenced file entries OK)`);
  return manifest;
}

function packageExtension(version) {
  fs.mkdirSync(distDir, { recursive: true });
  const zipName = `htb-academy-to-md-extension-v${version}.zip`;
  const zipPath = path.join(distDir, zipName);
  if (fs.existsSync(zipPath)) {
    fs.unlinkSync(zipPath);
  }

  execFileSync(
    "/usr/bin/zip",
    [
      "-r",
      zipPath,
      "manifest.json",
      "icons",
      "src",
      "LICENSE",
      "README.md",
      "-x",
      "*.DS_Store",
    ],
    { cwd: rootDir, stdio: "inherit" },
  );

  const stat = fs.statSync(zipPath);
  console.log(`Packaged ${path.relative(rootDir, zipPath)} (${stat.size} bytes)`);
  return zipPath;
}

generateIcons();
const manifest = validateManifest();
packageExtension(manifest.version);
