import test from "node:test";
import assert from "node:assert/strict";

import {
  ACADEMY_BASE,
  CDN_BASE,
  cleanMarkdown,
  detectImageExtension,
  extractHtmlImageTags,
  extractMarkdownImages,
  extractModuleId,
  fixCodeBlockFences,
  fixImageUrls,
  flattenAndSortSections,
  getExtensionFromPath,
  normalizeModuleUrl,
  normalizeSectionContent,
  parseModuleInputs,
  processImagesLocally,
  resolveImageUrls,
  sanitizeTitle,
} from "../src/lib/converter.js";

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

test("sanitizeTitle strips illegal filename chars and control characters", () => {
  assert.equal(sanitizeTitle('Intro: A/B\\C?%*|"<> Test '), "Intro- A-B-C------- Test");
  assert.equal(sanitizeTitle("Line\x00Break\x1fName"), "LineBreakName");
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

test("normalizeSectionContent converts CRLF to LF and handles nullish input", () => {
  assert.equal(normalizeSectionContent("line1\r\nline2\r\nline3"), "line1\nline2\nline3");
  assert.equal(normalizeSectionContent(/** @type {any} */ (null)), "");
  assert.equal(normalizeSectionContent(/** @type {any} */ (undefined)), "");
});

test("resolveImageUrls routes relative and absolute URLs with appropriate fallbacks", () => {
  assert.deepEqual(resolveImageUrls("/content/modules/112/a.png"), {
    primaryUrl: `${CDN_BASE}/content/modules/112/a.png`,
    fallbackUrl: `${ACADEMY_BASE}/content/modules/112/a.png`,
  });
  assert.deepEqual(resolveImageUrls("/storage/modules/112/b.jpg"), {
    primaryUrl: `${ACADEMY_BASE}/storage/modules/112/b.jpg`,
    fallbackUrl: `${CDN_BASE}/storage/modules/112/b.jpg`,
  });
  assert.deepEqual(resolveImageUrls(`${ACADEMY_BASE}/storage/modules/112/c.png`), {
    primaryUrl: `${ACADEMY_BASE}/storage/modules/112/c.png`,
    fallbackUrl: `${CDN_BASE}/storage/modules/112/c.png`,
  });
  assert.deepEqual(resolveImageUrls(`${CDN_BASE}/content/modules/112/d.png`), {
    primaryUrl: `${CDN_BASE}/content/modules/112/d.png`,
    fallbackUrl: `${ACADEMY_BASE}/content/modules/112/d.png`,
  });
  assert.deepEqual(resolveImageUrls("https://example.com/image.png"), {
    primaryUrl: "https://example.com/image.png",
    fallbackUrl: null,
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

test("extractHtmlImageTags matches case-insensitively and ignores fenced code blocks", () => {
  const text = [
    "```md",
    '<img src="ignored.png">',
    "```",
    '<img src="real.png" alt="ok">',
    '<IMG SRC="/Content/Upper.PNG" ALT="Diagram">',
    "<IMG src='/storage/single.jpg' alt='Single'>",
  ].join("\n");

  const matches = extractHtmlImageTags(text);
  assert.equal(matches.length, 3);
  assert.equal(matches[0].src, "real.png");
  assert.equal(matches[0].alt, "ok");
  assert.equal(matches[1].src, "/Content/Upper.PNG");
  assert.equal(matches[1].alt, "Diagram");
  assert.equal(matches[2].src, "/storage/single.jpg");
  assert.equal(matches[2].alt, "Single");
});

test("extractMarkdownImages extracts images outside fences and ignores multiline alt/path", () => {
  const text = [
    "![first](/storage/one.png)",
    "```md",
    "![ignored](/storage/ignored.png)",
    "```",
    "![broken\nalt](/storage/bad1.png)",
    "![broken](/storage/bad2\n.png)",
    "![second](/content/two.jpg)",
  ].join("\n");

  const matches = extractMarkdownImages(text);
  assert.deepEqual(
    matches.map((m) => m.imagePath),
    ["/storage/one.png", "/content/two.jpg"],
  );
});

test("getExtensionFromPath extracts known extensions and strips query/hash", () => {
  assert.equal(getExtensionFromPath("/content/pic.PNG?v=2#top"), ".png");
  assert.equal(getExtensionFromPath("https://cdn.example/a/b/c.webp"), ".webp");
  assert.equal(getExtensionFromPath("/storage/file.jpeg?sig=abc"), ".jpeg");
  assert.equal(getExtensionFromPath("/storage/file.unknown"), "");
  assert.equal(getExtensionFromPath("/storage/no_extension"), "");
});

test("detectImageExtension identifies PNG, JPEG, GIF, WebP magic bytes and returns empty otherwise", () => {
  assert.equal(detectImageExtension(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), ".png");
  assert.equal(detectImageExtension(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), ".jpg");
  assert.equal(detectImageExtension(new TextEncoder().encode("GIF89a...")), ".gif");
  assert.equal(detectImageExtension(new TextEncoder().encode("RIFF1234WEBP")), ".webp");
  assert.equal(detectImageExtension(new Uint8Array([0x01, 0x02, 0x03])), "");
  assert.equal(detectImageExtension(new Uint8Array([])), "");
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
