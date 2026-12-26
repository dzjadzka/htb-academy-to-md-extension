import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  ACADEMY_BASE,
  CDN_BASE,
  cleanMarkdown,
  detectImageExtension,
  extractHtmlImageTags,
  extractModuleId,
  fixCodeBlockFences,
  fixImageUrls,
  flattenAndSortSections,
  normalizeModuleUrl,
  parseModuleInputs,
  processImagesLocally,
  resolveImageUrls,
  sanitizeTitle,
} from "../src/lib/converter.js";
import { buildZip, crc32 } from "../src/lib/zip.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");

test("extractModuleId parses old, new, query/hash URLs and numeric IDs", () => {
  assert.equal(extractModuleId("https://academy.hackthebox.com/module/112/section/1060"), "112");
  assert.equal(extractModuleId("https://academy.hackthebox.com/app/module/163/section/1546?tab=1#top"), "163");
  assert.equal(extractModuleId("  205  "), "205");
  assert.throws(() => extractModuleId("https://academy.hackthebox.com/dashboard"));
});

test("normalizeModuleUrl converts to /app/module/ format", () => {
  assert.equal(
    normalizeModuleUrl("https://academy.hackthebox.com/module/112/section/1060"),
    `${ACADEMY_BASE}/app/module/112/section/1060`,
  );
  assert.equal(
    normalizeModuleUrl("https://academy.hackthebox.com/app/module/163/section/1546"),
    `${ACADEMY_BASE}/app/module/163/section/1546`,
  );
  assert.equal(normalizeModuleUrl("42"), `${ACADEMY_BASE}/app/module/42`);
});

test("parseModuleInputs handles comments, blanks, and deduplication", () => {
  const input = `
    # My modules list
    https://academy.hackthebox.com/module/112/section/1060

    163
    https://academy.hackthebox.com/app/module/112/section/9999
  `;
  const parsed = parseModuleInputs(input);
  assert.deepEqual(parsed, [
    "https://academy.hackthebox.com/module/112/section/1060",
    "163",
  ]);
});

test("sanitizeTitle strips illegal filename chars", () => {
  assert.equal(sanitizeTitle('Intro: A/B\\C?%*|"<> Test '), "Intro- A-B-C------- Test");
  assert.equal(sanitizeTitle("   ...  "), "htb-module");
});

test("flattenAndSortSections flattens groups and sorts by page", () => {
  const apiResp = {
    data: [
      {
        group: "Group B",
        sections: [{ id: 20, title: "Second", page: 2 }],
      },
      {
        group: "Group A",
        sections: [
          { id: 30, title: "Third", page: 3 },
          { id: 10, title: "First", page: 1 },
        ],
      },
    ],
  };
  const sorted = flattenAndSortSections(apiResp);
  assert.deepEqual(
    sorted.map((s) => s.id),
    [10, 20, 30],
  );
});

test("resolveImageUrls routes /content/ to CDN with academy fallback and others to academy with CDN fallback", () => {
  assert.deepEqual(resolveImageUrls("/content/modules/112/a.png"), {
    primaryUrl: `${CDN_BASE}/content/modules/112/a.png`,
    fallbackUrl: `${ACADEMY_BASE}/content/modules/112/a.png`,
  });
  assert.deepEqual(resolveImageUrls("/storage/modules/112/b.jpg"), {
    primaryUrl: `${ACADEMY_BASE}/storage/modules/112/b.jpg`,
    fallbackUrl: `${CDN_BASE}/storage/modules/112/b.jpg`,
  });
});

test("fixImageUrls rewrites relative MD images and inline <img> outside code fences only", () => {
  const section = [
    "Intro ![pic](/storage/a.png) and ![cdn](/content/b.png)",
    '<img alt="diagram" src="/content/c.png" class="x" />',
    "```html",
    '<img src="/should/not/change.png" alt="example">',
    "![stay](/should/stay.png)",
    "```",
    "<img src='/storage/d.gif' alt='quoted'>",
  ].join("\n");

  const [out] = fixImageUrls([section]);
  assert.ok(out.includes(`![pic](${ACADEMY_BASE}/storage/a.png)`));
  assert.ok(out.includes(`![cdn](${CDN_BASE}/content/b.png)`));
  assert.ok(out.includes(`![diagram](${CDN_BASE}/content/c.png)`));
  assert.ok(out.includes(`![quoted](${ACADEMY_BASE}/storage/d.gif)`));
  // Code fence content must stay intact
  assert.ok(out.includes('<img src="/should/not/change.png" alt="example">'));
  assert.ok(out.includes("![stay](/should/stay.png)"));
});

test("extractHtmlImageTags ignores tags inside fenced code blocks", () => {
  const text = '```md\n<img src="ignored.png">\n```\n<img src="real.png" alt="ok">';
  const matches = extractHtmlImageTags(text);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].src, "real.png");
  assert.equal(matches[0].alt, "ok");
});

test("detectImageExtension identifies PNG, JPEG, GIF magic bytes", () => {
  assert.equal(detectImageExtension(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), ".png");
  assert.equal(detectImageExtension(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), ".jpg");
  assert.equal(detectImageExtension(new TextEncoder().encode("GIF89a...")), ".gif");
});

test("processImagesLocally numbers sequentially across sections and detects extensionless magic bytes", async () => {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1]);
  const gifBytes = new TextEncoder().encode("GIF87a123456");

  const calls = [];
  const sections = [
    "Sec 1 ![a](/storage/img_no_ext) and ![b](/content/b.jpg)",
    'Sec 2 <img src="/storage/c_no_ext" alt="gif">',
  ];

  const res = await processImagesLocally(sections, "112", async (primary, fallback) => {
    calls.push({ primary, fallback });
    if (primary.includes("img_no_ext")) return pngBytes;
    if (primary.includes("b.jpg")) return jpgBytes;
    return gifBytes;
  });

  assert.equal(res.warnings.length, 0);
  assert.equal(res.files.length, 3);
  assert.equal(res.files[0].path, "images/module-112-001.jpg");
  assert.equal(res.files[1].path, "images/module-112-002.png");
  assert.equal(res.files[2].path, "images/module-112-003.gif");
  assert.ok(res.sections[0].includes("![a](images/module-112-002.png)"));
  assert.ok(res.sections[0].includes("![b](images/module-112-001.jpg)"));
  assert.ok(res.sections[1].includes("![gif](images/module-112-003.gif)"));
  assert.equal(calls.length, 3);
});

test("processImagesLocally keeps original URL and records warning on failure", async () => {
  const res = await processImagesLocally(
    ["![broken](/storage/missing.png)"],
    "99",
    async () => {
      throw new Error("HTTP 404");
    },
  );
  assert.equal(res.files.length, 0);
  assert.equal(res.warnings.length, 1);
  assert.equal(res.sections[0], `![broken](${ACADEMY_BASE}/storage/missing.png)`);
});

test("cleanMarkdown normalizes session code blocks, bash prompts, and indented fences", () => {
  const sections = [
    "```shell-session\n  [!bash!]$ ls -la\n[!bash!]$ whoami\n   ```   ",
    "```powershell-session\nGet-Process\n```",
    "```cmd-session\ndir\n```",
  ];
  const md = cleanMarkdown(sections);
  assert.ok(md.includes("```shell\n  ls -la\nwhoami\n```"));
  assert.ok(md.includes("```powershell\nGet-Process\n```"));
  assert.ok(md.includes("```shell\ndir\n```"));
  assert.equal(fixCodeBlockFences("  ```js  \ncode\n  ```"), "```js\ncode\n```");
});

test("buildZip produces a valid archive verified by /usr/bin/unzip -t (including UTF-8 Cyrillic)", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);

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
