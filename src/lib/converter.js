export const ACADEMY_BASE = "https://academy.hackthebox.com";
/** @internal */
export const CDN_BASE = "https://cdn.services-k8s.prod.aws.htb.systems";

const BAD_FILENAME_CHARS = ["/", "\\", "?", "%", "*", ":", "|", '"', "<", ">"];
const KNOWN_IMAGE_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".bmp",
  ".avif",
  ".ico",
]);

/**
 * Strip query string and hash fragment from a URL/path string.
 * @param {string} raw
 * @returns {string}
 */
function stripQueryAndHash(raw) {
  return raw.split("#", 1)[0].split("?", 1)[0];
}

/**
 * Extract numeric module ID from a HTB Academy URL or raw numeric ID.
 * Supports:
 *   - https://academy.hackthebox.com/module/112/section/1060
 *   - https://academy.hackthebox.com/app/module/163/section/1546?foo=bar#baz
 *   - 112
 * @param {string} input
 * @returns {string}
 */
export function extractModuleId(input) {
  const trimmed = String(input ?? "").trim();
  if (!trimmed) {
    throw new Error("Module URL or ID is empty.");
  }

  if (/^\d+$/.test(trimmed)) {
    return trimmed;
  }

  const cleaned = stripQueryAndHash(trimmed);
  const parts = cleaned.split("/");
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] === "module" && i + 1 < parts.length && /^\d+$/.test(parts[i + 1])) {
      return parts[i + 1];
    }
  }

  // Fallback for paths like /modules/112
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] === "modules" && i + 1 < parts.length && /^\d+$/.test(parts[i + 1])) {
      return parts[i + 1];
    }
  }

  throw new Error(`Could not extract module ID from: ${trimmed}`);
}

/**
 * Normalize a module URL or numeric ID to the /app/module/... format used for Referer.
 * @param {string} input
 * @returns {string}
 */
export function normalizeModuleUrl(input) {
  const trimmed = String(input ?? "").trim();
  if (/^\d+$/.test(trimmed)) {
    return `${ACADEMY_BASE}/app/module/${trimmed}`;
  }

  if (trimmed.includes("/app/module/")) {
    return trimmed;
  }

  if (trimmed.includes("/module/")) {
    return trimmed.replace("/module/", "/app/module/");
  }

  const moduleId = extractModuleId(trimmed);
  return `${ACADEMY_BASE}/app/module/${moduleId}`;
}

/**
 * Parse multiline text (like modules.txt) into a deduplicated list of module URLs/IDs.
 * Ignores empty lines and lines starting with '#'.
 * @param {string} multilineText
 * @returns {string[]}
 */
export function parseModuleInputs(multilineText) {
  const seen = new Set();
  const results = [];
  const lines = String(multilineText ?? "").split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const moduleId = extractModuleId(trimmed);
    if (!seen.has(moduleId)) {
      seen.add(moduleId);
      results.push(trimmed);
    }
  }

  return results;
}

/**
 * Sanitize module title for safe use as a filename.
 * @param {string} name
 * @returns {string}
 */
export function sanitizeTitle(name) {
  let title = String(name ?? "");
  for (const badChar of BAD_FILENAME_CHARS) {
    title = title.split(badChar).join("-");
  }
  // Remove ASCII control characters if any
  // eslint-disable-next-line no-control-regex -- intentionally stripping ASCII control characters from filenames
  title = title.replace(/[\x00-\x1f\x7f]/g, "");
  // Trim whitespace and leading/trailing dots for cross-platform safety
  title = title.trim().replace(/^[.\s]+|[.\s]+$/g, "");
  return title || "htb-module";
}

/**
 * Flatten grouped section response from /api/v3/modules/{id}/sections and sort by page.
 * @param {{ data?: Array<{ group?: string, sections?: Array<{ id: number, title?: string, page: number }> }> } | Array<{ group?: string, sections?: Array<{ id: number, title?: string, page: number }> }>} sectionsResponse
 * @returns {Array<{ id: number, title?: string, page: number }>}
 */
export function flattenAndSortSections(sectionsResponse) {
  const groups = Array.isArray(sectionsResponse)
    ? sectionsResponse
    : Array.isArray(sectionsResponse?.data)
      ? sectionsResponse.data
      : [];

  const allSections = [];
  for (const group of groups) {
    if (Array.isArray(group?.sections)) {
      for (const section of group.sections) {
        allSections.push(section);
      }
    }
  }

  allSections.sort((a, b) => (a.page ?? 0) - (b.page ?? 0));
  return allSections;
}

/**
 * Normalize line endings from \r\n to \n.
 * @param {string} rawContent
 * @returns {string}
 */
export function normalizeSectionContent(rawContent) {
  return String(rawContent ?? "").replace(/\r\n/g, "\n");
}

/**
 * Find closing '>' of an HTML tag starting at index `start`, skipping quoted attributes.
 * @param {string} content
 * @param {number} start
 * @returns {number} index immediately after '>', or -1 if not found
 */
function findTagEnd(content, start) {
  let i = start + 1;
  while (i < content.length) {
    const ch = content[i];
    if (ch === ">") {
      return i + 1;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < content.length && content[i] !== quote) {
        i++;
      }
    }
    i++;
  }
  return -1;
}

/**
 * Extract named attribute value from a raw HTML tag string.
 * @param {string} tag
 * @param {string} attr
 * @returns {string}
 */
function extractTagAttr(tag, attr) {
  const lowerTag = tag.toLowerCase();
  const lowerAttr = attr.toLowerCase();

  const dqNeedle = `${lowerAttr}="`;
  const dqIdx = lowerTag.indexOf(dqNeedle);
  if (dqIdx !== -1) {
    const start = dqIdx + dqNeedle.length;
    const end = lowerTag.indexOf('"', start);
    if (end !== -1) {
      return tag.slice(start, end);
    }
  }

  const sqNeedle = `${lowerAttr}='`;
  const sqIdx = lowerTag.indexOf(sqNeedle);
  if (sqIdx !== -1) {
    const start = sqIdx + sqNeedle.length;
    const end = lowerTag.indexOf("'", start);
    if (end !== -1) {
      return tag.slice(start, end);
    }
  }

  return "";
}

/**
 * Scan content for <img> tags outside fenced code blocks (```).
 * @internal
 * @param {string} content
 * @returns {Array<{ tagStart: number, tagEnd: number, src: string, alt: string }>}
 */
export function extractHtmlImageTags(content) {
  const matches = [];
  let inFence = false;
  let i = 0;

  while (i < content.length) {
    if (i + 2 < content.length && content.slice(i, i + 3) === "```") {
      inFence = !inFence;
      i += 3;
      continue;
    }
    if (inFence) {
      i++;
      continue;
    }

    if (content.slice(i, i + 4).toLowerCase() !== "<img") {
      i++;
      continue;
    }

    const nextChar = content[i + 4];
    if (nextChar !== undefined && !/[\s/>]/.test(nextChar)) {
      i++;
      continue;
    }

    const tagStart = i;
    const tagEnd = findTagEnd(content, i);
    if (tagEnd === -1) {
      break;
    }

    const tag = content.slice(tagStart, tagEnd);
    const src = extractTagAttr(tag, "src");
    const alt = extractTagAttr(tag, "alt");

    if (src !== "") {
      matches.push({ tagStart, tagEnd, src, alt });
    }
    i = tagEnd;
  }

  return matches;
}

/**
 * Scan content for markdown images ![alt](path) outside fenced code blocks (```).
 * @internal
 * @param {string} content
 * @returns {Array<{ start: number, altEnd: number, pathStart: number, pathEnd: number, imagePath: string }>}
 */
export function extractMarkdownImages(content) {
  const matches = [];
  let inFence = false;
  let i = 0;

  while (i < content.length) {
    if (i + 2 < content.length && content.slice(i, i + 3) === "```") {
      inFence = !inFence;
      i += 3;
      continue;
    }
    if (inFence) {
      i++;
      continue;
    }

    if (content[i] === "!" && content[i + 1] === "[") {
      const start = i;
      const altEnd = content.indexOf("](", start + 2);
      if (altEnd === -1) {
        break;
      }
      const altText = content.slice(start + 2, altEnd);
      const pathStart = altEnd + 2;
      const pathEnd = content.indexOf(")", pathStart);
      if (pathEnd === -1) {
        break;
      }

      // Ensure we didn't span across a newline inside the image alt or link
      const candidate = content.slice(pathStart, pathEnd);
      if (!altText.includes("\n") && !candidate.includes("\n")) {
        matches.push({ start, altEnd, pathStart, pathEnd, imagePath: candidate });
        i = pathEnd + 1;
        continue;
      }
    }

    i++;
  }

  return matches;
}

/**
 * Resolve primary and fallback URLs for an image path.
 * /content/... paths default to the HTB CDN with Academy host fallback;
 * other relative paths default to the Academy host with CDN fallback.
 * @internal
 * @param {string} rawPath
 * @returns {{ primaryUrl: string, fallbackUrl: string | null }}
 */
export function resolveImageUrls(rawPath) {
  const trimmed = String(rawPath ?? "").trim();
  if (/^https?:\/\//i.test(trimmed)) {
    let fallbackUrl = null;
    if (trimmed.startsWith(ACADEMY_BASE)) {
      fallbackUrl = CDN_BASE + trimmed.slice(ACADEMY_BASE.length);
    } else if (trimmed.startsWith(CDN_BASE)) {
      fallbackUrl = ACADEMY_BASE + trimmed.slice(CDN_BASE.length);
    }
    return { primaryUrl: trimmed, fallbackUrl };
  }

  const normalizedPath = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  if (normalizedPath.startsWith("/content/")) {
    return {
      primaryUrl: CDN_BASE + normalizedPath,
      fallbackUrl: ACADEMY_BASE + normalizedPath,
    };
  }

  return {
    primaryUrl: ACADEMY_BASE + normalizedPath,
    fallbackUrl: CDN_BASE + normalizedPath,
  };
}

/**
 * Convert relative Markdown image paths and inline <img> tags to absolute Markdown URLs.
 * @param {string[]} sections
 * @returns {string[]}
 */
export function fixImageUrls(sections) {
  return sections.map((section) => {
    let updated = section;

    // 1. Replace relative markdown images from end backwards
    const mdMatches = extractMarkdownImages(updated);
    for (let i = mdMatches.length - 1; i >= 0; i--) {
      const m = mdMatches[i];
      if (!/^https?:\/\//i.test(m.imagePath.trim())) {
        const { primaryUrl } = resolveImageUrls(m.imagePath);
        updated = updated.slice(0, m.pathStart) + primaryUrl + updated.slice(m.pathEnd);
      }
    }

    // 2. Replace inline <img> tags from end backwards
    const htmlMatches = extractHtmlImageTags(updated);
    for (let i = htmlMatches.length - 1; i >= 0; i--) {
      const m = htmlMatches[i];
      const { primaryUrl } = resolveImageUrls(m.src);
      const mdImage = `![${m.alt}](${primaryUrl})`;
      updated = updated.slice(0, m.tagStart) + mdImage + updated.slice(m.tagEnd);
    }

    return updated;
  });
}

/**
 * Extract image extension from a URL or file path, ignoring query/hash.
 * @internal
 * @param {string} rawPath
 * @returns {string}
 */
export function getExtensionFromPath(rawPath) {
  const clean = stripQueryAndHash(String(rawPath ?? "").trim());
  const parts = clean.split("/");
  const last = parts[parts.length - 1] || "";
  const dotIdx = last.lastIndexOf(".");
  if (dotIdx === -1) {
    return "";
  }
  const ext = last.slice(dotIdx).toLowerCase();
  return KNOWN_IMAGE_EXTS.has(ext) ? ext : "";
}

/**
 * Detect PNG, JPEG, GIF, or WebP extension from raw bytes (magic numbers).
 * @internal
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function detectImageExtension(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    return "";
  }

  // PNG: \x89PNG\r\n\x1a\n
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return ".png";
  }

  // JPEG: \xff\xd8
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return ".jpg";
  }

  // GIF: GIF87a or GIF89a
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return ".gif";
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return ".webp";
  }

  return "";
}

/**
 * Format image file path: images/module-{id}-{NNN}{ext}
 * @param {string} moduleId
 * @param {number} counter
 * @param {string} ext
 * @returns {string}
 */
function formatLocalImagePath(moduleId, counter, ext) {
  const padded = String(counter).padStart(3, "0");
  return `images/module-${moduleId}-${padded}${ext}`;
}

/**
 * Download all images referenced in sections (both Markdown and inline <img> tags)
 * using the provided fetchImageFn(primaryUrl, fallbackUrl) -> Promise<Uint8Array>.
 * Saves files as images/module-{id}-{NNN}.{ext}.
 *
 * @param {string[]} sections
 * @param {string} moduleId
 * @param {(primaryUrl: string, fallbackUrl: string | null) => Promise<Uint8Array>} fetchImageFn
 * @param {(info: { done: number, total: number, url: string }) => void} [onProgress]
 * @returns {Promise<{ sections: string[], files: Array<{ path: string, bytes: Uint8Array }>, warnings: string[] }>}
 */
export async function processImagesLocally(sections, moduleId, fetchImageFn, onProgress) {
  const files = [];
  const warnings = [];
  const updatedSections = [];
  let imageCounter = 0;

  // Pre-count total images for accurate progress reporting
  let totalImages = 0;
  for (const section of sections) {
    totalImages += extractMarkdownImages(section).length + extractHtmlImageTags(section).length;
  }

  let processedCount = 0;

  for (const section of sections) {
    let result = section;

    // 1. Process Markdown images from end backwards
    const mdMatches = extractMarkdownImages(result);
    for (let i = mdMatches.length - 1; i >= 0; i--) {
      const m = mdMatches[i];
      imageCounter++;
      const { primaryUrl, fallbackUrl } = resolveImageUrls(m.imagePath);

      let replacement = primaryUrl;
      try {
        const bytes = await fetchImageFn(primaryUrl, fallbackUrl);
        const ext = getExtensionFromPath(m.imagePath) || detectImageExtension(bytes);
        const localPath = formatLocalImagePath(moduleId, imageCounter, ext);
        files.push({ path: localPath, bytes });
        replacement = localPath;
      } catch (err) {
        const msg = `Failed to download image ${primaryUrl}: ${err?.message ?? err}`;
        warnings.push(msg);
      }

      result = result.slice(0, m.pathStart) + replacement + result.slice(m.pathEnd);
      processedCount++;
      if (onProgress) {
        onProgress({ done: processedCount, total: totalImages, url: primaryUrl });
      }
    }

    // 2. Process inline <img> tags from end backwards
    const htmlMatches = extractHtmlImageTags(result);
    for (let i = htmlMatches.length - 1; i >= 0; i--) {
      const m = htmlMatches[i];
      imageCounter++;
      const { primaryUrl, fallbackUrl } = resolveImageUrls(m.src);

      let targetUrl = primaryUrl;
      try {
        const bytes = await fetchImageFn(primaryUrl, fallbackUrl);
        const ext = getExtensionFromPath(m.src) || detectImageExtension(bytes);
        const localPath = formatLocalImagePath(moduleId, imageCounter, ext);
        files.push({ path: localPath, bytes });
        targetUrl = localPath;
      } catch (err) {
        const msg = `Failed to download image ${primaryUrl}: ${err?.message ?? err}`;
        warnings.push(msg);
      }

      const mdImage = `![${m.alt}](${targetUrl})`;
      result = result.slice(0, m.tagStart) + mdImage + result.slice(m.tagEnd);
      processedCount++;
      if (onProgress) {
        onProgress({ done: processedCount, total: totalImages, url: primaryUrl });
      }
    }

    updatedSections.push(result);
  }

  return { sections: updatedSections, files, warnings };
}

/**
 * Trim leading/trailing whitespace from fenced code block delimiter lines (```).
 * @internal
 * @param {string} content
 * @returns {string}
 */
export function fixCodeBlockFences(content) {
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("```")) {
      lines[i] = trimmed;
    }
  }
  return lines.join("\n");
}

/**
 * Join sections and clean HTB Academy Markdown syntax.
 * @param {string[]} sections
 * @returns {string}
 */
export function cleanMarkdown(sections) {
  let markdown = "";
  for (const content of sections) {
    markdown += `${content}\n\n\n`;
  }

  markdown = markdown.replaceAll("shell-session", "shell");
  markdown = markdown.replaceAll("powershell-session", "powershell");
  markdown = markdown.replaceAll("cmd-session", "shell");
  markdown = markdown.replaceAll(" [!bash!]$ ", " ");
  markdown = markdown.replaceAll("[!bash!]$ ", "");

  markdown = fixCodeBlockFences(markdown);
  return markdown;
}
