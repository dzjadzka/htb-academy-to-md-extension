import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { buildZip, crc32 } from "../src/lib/zip.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");

test("crc32 matches standard IEEE 802.3 test vectors", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  assert.equal(crc32(new Uint8Array([])), 0);
});

test("buildZip produces a valid archive verified by /usr/bin/unzip -t (including UTF-8 Cyrillic)", () => {
  fs.mkdirSync(distDir, { recursive: true });
  const testZipPath = path.join(distDir, "_tmp_verify_test.zip");
  try {
    const zipBytes = buildZip([
      { name: "Тестовый модуль.md", data: "# Привет, HTB!\n" },
      { name: "images/module-112-001.png", data: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
    ]);
    fs.writeFileSync(testZipPath, zipBytes);

    const output = execFileSync("/usr/bin/unzip", ["-t", testZipPath], { encoding: "utf8" });
    assert.ok(output.includes("No errors detected"));
  } finally {
    if (fs.existsSync(testZipPath)) {
      fs.unlinkSync(testZipPath);
    }
  }
});

test("buildZip normalizes path separators and strips leading slashes", () => {
  const zipBytes = buildZip([{ name: "\\\\dir\\sub\\file.txt", data: "hello" }]);
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const nameLen = view.getUint16(26, true);
  const storedName = new TextDecoder().decode(zipBytes.slice(30, 30 + nameLen));
  assert.equal(storedName, "dir/sub/file.txt");
});

test("buildZip supports empty archive and empty file entry", () => {
  const emptyArchive = buildZip([]);
  assert.equal(emptyArchive.length, 22); // EOCD record only
  const eocdView = new DataView(emptyArchive.buffer, emptyArchive.byteOffset, emptyArchive.byteLength);
  assert.equal(eocdView.getUint32(0, true), 0x06054b50);
  assert.equal(eocdView.getUint16(10, true), 0);

  const emptyFileZip = buildZip([{ name: "empty.txt", data: "" }]);
  const view = new DataView(emptyFileZip.buffer, emptyFileZip.byteOffset, emptyFileZip.byteLength);
  assert.equal(view.getUint32(14, true), 0); // CRC-32 of empty data
  assert.equal(view.getUint32(18, true), 0); // Compressed size
  assert.equal(view.getUint32(22, true), 0); // Uncompressed size
});

test("buildZip encodes deterministic DOS timestamp from mtime", () => {
  const mtime = new Date(2026, 4, 15, 10, 30, 20); // 2026-05-15 10:30:20 local
  const zipBytes = buildZip([{ name: "note.md", data: "content" }], mtime);
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);

  const expectedTime = (10 << 11) | (30 << 5) | 10;
  const expectedDate = ((2026 - 1980) << 9) | (5 << 5) | 15;
  assert.equal(view.getUint16(10, true), expectedTime);
  assert.equal(view.getUint16(12, true), expectedDate);
});
