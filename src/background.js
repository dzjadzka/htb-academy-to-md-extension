import {
  ACADEMY_BASE,
  cleanMarkdown,
  extractModuleId,
  fixImageUrls,
  flattenAndSortSections,
  normalizeModuleUrl,
  normalizeSectionContent,
  parseModuleInputs,
  processImagesLocally,
  sanitizeTitle,
} from "./lib/converter.js";
import { putBlob, deleteBlob } from "./lib/idb.js";
import { buildZip } from "./lib/zip.js";

const DEFAULT_SETTINGS = {
  localImages: true,
  downloadFormat: "zip", // "zip" | "folder"
  showFloatingButton: true,
};

const DNR_RULE_BASE = 7100;
let dnrRuleCounter = 0;

/** @type {{ status: string, progress: number, message: string, currentModuleId: string | null, logs: string[], warnings: string[], totalModules: number, completedModules: number }} */
let exportState = createIdleState();
let activeAbort = false;
let offscreenCreating = null;

function createIdleState() {
  return {
    status: "idle", // "idle" | "running" | "done" | "error"
    progress: 0,
    message: "Ready to export.",
    currentModuleId: null,
    logs: [],
    warnings: [],
    totalModules: 0,
    completedModules: 0,
  };
}

function appendLog(line) {
  const timestamp = new Date().toLocaleTimeString("en-GB", { hour12: false });
  exportState.logs.push(`[${timestamp}] ${line}`);
  if (exportState.logs.length > 80) {
    exportState.logs.shift();
  }
}

function setBadge(text, color) {
  chrome.action.setBadgeText({ text }).catch(() => {});
  if (color) {
    chrome.action.setBadgeBackgroundColor({ color }).catch(() => {});
  }
}

function broadcastState() {
  const payload = { type: "EXPORT_STATE", state: { ...exportState, logs: [...exportState.logs], warnings: [...exportState.warnings] } };
  chrome.runtime.sendMessage(payload).catch(() => {});
  chrome.tabs.query({ url: `${ACADEMY_BASE}/*` }, (tabs) => {
    for (const tab of tabs || []) {
      if (tab.id != null) {
        chrome.tabs.sendMessage(tab.id, payload).catch(() => {});
      }
    }
  });
}

function updateState(patch) {
  Object.assign(exportState, patch);
  broadcastState();
}

async function getSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return { ...DEFAULT_SETTINGS, ...stored };
}

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL("src/offscreen.html");
  const swClients = /** @type {{ matchAll?: () => Promise<Array<{ url: string }>> } | undefined} */ (
    Reflect.get(globalThis, "clients")
  );
  if (typeof chrome.runtime.getContexts === "function") {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [offscreenUrl],
    });
    if (existing.length > 0) {
      return;
    }
  } else if (swClients?.matchAll) {
    const matched = await swClients.matchAll();
    if (matched.some((c) => c.url === offscreenUrl)) {
      return;
    }
  }

  if (offscreenCreating) {
    await offscreenCreating;
    return;
  }

  offscreenCreating = chrome.offscreen
    .createDocument({
      url: "src/offscreen.html",
      reasons: ["BLOBS"],
      justification: "Create temporary Object URLs to download generated Markdown and ZIP files.",
    })
    .catch((err) => {
      // Ignore if already exists in race condition
      if (!String(err?.message || err).includes("Only a single offscreen")) {
        throw err;
      }
    })
    .finally(() => {
      offscreenCreating = null;
    });

  await offscreenCreating;
}

/**
 * Download a Blob safely from the MV3 service worker via IndexedDB + Offscreen object URL.
 * @param {Blob} blob
 * @param {string} filename
 * @returns {Promise<number>}
 */
async function downloadBlob(blob, filename) {
  await ensureOffscreenDocument();
  const blobId = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  await putBlob(blobId, blob);

  /** @type {string} */
  let blobUrl;
  try {
    const resp = await chrome.runtime.sendMessage({
      target: "offscreen",
      type: "CREATE_OBJECT_URL",
      blobId,
    });
    if (!resp?.ok || !resp.blobUrl) {
      throw new Error(resp?.error || "Offscreen failed to create object URL.");
    }
    blobUrl = resp.blobUrl;
  } catch (err) {
    await deleteBlob(blobId).catch(() => {});
    throw err;
  }

  const downloadId = await chrome.downloads.download({
    url: blobUrl,
    filename,
    conflictAction: "uniquify",
    saveAs: false,
  });

  // Schedule revocation when download completes or after timeout
  const revoke = () => {
    chrome.runtime
      .sendMessage({ target: "offscreen", type: "REVOKE_OBJECT_URL", blobUrl })
      .catch(() => {});
  };

  const listener = (delta) => {
    if (delta.id === downloadId && delta.state && (delta.state.current === "complete" || delta.state.current === "interrupted")) {
      chrome.downloads.onChanged.removeListener(listener);
      setTimeout(revoke, 2000);
    }
  };
  chrome.downloads.onChanged.addListener(listener);
  setTimeout(() => {
    chrome.downloads.onChanged.removeListener(listener);
    revoke();
  }, 120000);

  return downloadId;
}

/**
 * Temporarily inject Cookie / Referer headers for Service Worker requests only (tabIds: [-1]).
 * @template T
 * @param {Array<{ header: string, value: string }>} headers
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function withAcademyDnrHeaders(headers, fn) {
  const ruleId = DNR_RULE_BASE + (dnrRuleCounter++ % 500);
  /** @type {chrome.declarativeNetRequest.ModifyHeaderInfo[]} */
  const requestHeaders = headers
    .filter((h) => h.value != null && h.value !== "")
    .map((h) => ({ header: h.header, operation: "set", value: h.value }));

  if (requestHeaders.length === 0) {
    return fn();
  }

  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [ruleId],
    addRules: [
      {
        id: ruleId,
        priority: 1,
        action: {
          type: "modifyHeaders",
          requestHeaders,
        },
        condition: {
          urlFilter: "||academy.hackthebox.com/",
          tabIds: [-1],
          resourceTypes: ["xmlhttprequest", "other"],
        },
      },
    ],
  });

  try {
    return await fn();
  } finally {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] }).catch(() => {});
  }
}

/**
 * Find an open HTB Academy tab (preferring an active tab).
 * @returns {Promise<chrome.tabs.Tab | null>}
 */
async function findAcademyTab() {
  const tabs = await chrome.tabs.query({ url: `${ACADEMY_BASE}/*` });
  if (!tabs || tabs.length === 0) {
    return null;
  }
  return tabs.find((t) => t.active && t.id != null) || tabs.find((t) => t.id != null) || null;
}

/**
 * Build Cookie header string from browser cookies for academy.hackthebox.com.
 * @returns {Promise<string>}
 */
async function getBrowserCookieHeader() {
  const cookies = await chrome.cookies.getAll({ url: `${ACADEMY_BASE}/` });
  if (!cookies || cookies.length === 0) {
    return "";
  }
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

/**
 * Execute an authenticated GET request against academy.hackthebox.com.
 * Returns { status, url, bodyText, isJson, json }.
 *
 * Strategy:
 *  - If manualCookie is provided: use DNR (tabIds: [-1]) with Cookie + Referer and credentials: "omit".
 *  - Otherwise, if an HTB Academy tab is open: run fetch inside that tab via executeScript (credentials: "include").
 *  - Otherwise: collect browser cookies via chrome.cookies.getAll and use DNR (tabIds: [-1]).
 *
 * @param {string} url
 * @param {{ refererUrl?: string, accept?: string, manualCookie?: string, tabId?: number | null }} [options]
 */
async function academyRequest(url, options = {}) {
  const { refererUrl = `${ACADEMY_BASE}/app/dashboard`, accept = "application/json", manualCookie = "", tabId = null } = options;
  const trimmedManual = manualCookie.trim();

  // Path 1: User-supplied manual cookie
  if (trimmedManual) {
    return withAcademyDnrHeaders(
      [
        { header: "Cookie", value: trimmedManual },
        { header: "Referer", value: refererUrl },
      ],
      async () => {
        const resp = await fetch(url, {
          method: "GET",
          credentials: "omit",
          headers: { Accept: accept },
        });
        const bodyText = await resp.text();
        let json = null;
        if (accept.includes("json")) {
          try {
            json = JSON.parse(bodyText);
          } catch {
            // Leave json as null
          }
        }
        return { status: resp.status, url: resp.url || url, bodyText, json };
      },
    );
  }

  // Path 2: Run inside open HTB Academy tab if available
  const targetTabId = tabId ?? (await findAcademyTab())?.id ?? null;
  if (targetTabId != null) {
    try {
      const injected = await chrome.scripting.executeScript({
        target: { tabId: targetTabId },
        func: async (fetchUrl, acceptHeader, referrer) => {
          try {
            const resp = await fetch(fetchUrl, {
              method: "GET",
              credentials: "include",
              referrer,
              headers: { Accept: acceptHeader },
            });
            const bodyText = await resp.text();
            return { ok: true, status: resp.status, url: resp.url || fetchUrl, bodyText };
          } catch (err) {
            return { ok: false, error: err?.message || String(err) };
          }
        },
        args: [url, accept, refererUrl],
      });

      const res = injected?.[0]?.result;
      if (res?.ok) {
        let json = null;
        if (accept.includes("json")) {
          try {
            json = JSON.parse(res.bodyText);
          } catch {
            // Leave json as null
          }
        }
        return { status: res.status, url: res.url, bodyText: res.bodyText, json };
      }
    } catch {
      // Fall through to chrome.cookies + DNR path
    }
  }

  // Path 3: Background fetch using browser cookies + DNR
  const cookieHeader = await getBrowserCookieHeader();
  if (!cookieHeader) {
    return { status: 401, url, bodyText: "", json: null };
  }

  return withAcademyDnrHeaders(
    [
      { header: "Cookie", value: cookieHeader },
      { header: "Referer", value: refererUrl },
    ],
    async () => {
      const resp = await fetch(url, {
        method: "GET",
        credentials: "omit",
        headers: { Accept: accept },
      });
      const bodyText = await resp.text();
      let json = null;
      if (accept.includes("json")) {
        try {
          json = JSON.parse(bodyText);
        } catch {
          // Leave json as null
        }
      }
      return { status: resp.status, url: resp.url || url, bodyText, json };
    },
  );
}

/**
 * Validate whether the current browser session (or manual cookie) is authenticated with HTB Academy.
 * @param {string} [manualCookie]
 */
async function checkSession(manualCookie = "") {
  try {
    const trimmedManual = manualCookie.trim();
    const tab = trimmedManual ? null : await findAcademyTab();
    const resp = await academyRequest(`${ACADEMY_BASE}/app/dashboard`, {
      accept: "text/html,application/xhtml+xml",
      manualCookie: trimmedManual,
      tabId: tab?.id ?? null,
    });
    const redirectedToLogin = resp.url && resp.url.toLowerCase().includes("/login");
    const authenticated = resp.status === 200 && !redirectedToLogin;
    return {
      authenticated,
      source: trimmedManual ? "manual_cookie" : tab ? "open_tab" : "browser_cookies",
      status: resp.status,
    };
  } catch (err) {
    return { authenticated: false, source: "none", error: err?.message || String(err) };
  }
}

/**
 * Fetch image bytes with optional fallback URL (CDN <-> Academy host).
 * @param {string} primaryUrl
 * @param {string | null} fallbackUrl
 * @param {string} manualCookie
 * @returns {Promise<Uint8Array>}
 */
async function fetchImageBytes(primaryUrl, fallbackUrl, manualCookie = "") {
  const candidates = fallbackUrl && fallbackUrl !== primaryUrl ? [primaryUrl, fallbackUrl] : [primaryUrl];
  const errors = [];

  for (const url of candidates) {
    const isAcademyHost = url.startsWith(ACADEMY_BASE);
    try {
      /** @type {Response} */
      let resp;
      if (isAcademyHost && manualCookie.trim()) {
        resp = await withAcademyDnrHeaders(
          [{ header: "Cookie", value: manualCookie.trim() }],
          () => fetch(url, { method: "GET", credentials: "omit" }),
        );
      } else {
        resp = await fetch(url, {
          method: "GET",
          credentials: isAcademyHost ? "include" : "omit",
        });
      }

      if (!resp.ok) {
        errors.push(`${url} -> HTTP ${resp.status}`);
        continue;
      }

      const buf = await resp.arrayBuffer();
      return new Uint8Array(buf);
    } catch (err) {
      errors.push(`${url} -> ${err?.message || err}`);
    }
  }

  throw new Error(errors.join("; ") || "Image fetch failed");
}

function throwIfCancelled() {
  if (activeAbort) {
    throw new Error("__CANCELLED__");
  }
}

/**
 * Export a single module by URL/ID and download its result.
 */
async function exportSingleModule(input, options, moduleIndex, totalModules) {
  const moduleId = extractModuleId(input);
  const refererUrl = normalizeModuleUrl(input);
  const manualCookie = options.manualCookie || "";
  const tab = manualCookie.trim() ? null : await findAcademyTab();
  const baseProgress = (moduleIndex / totalModules) * 100;
  const moduleSpan = 100 / totalModules;

  updateState({
    currentModuleId: moduleId,
    progress: Math.round(baseProgress + moduleSpan * 0.04),
    message: `[${moduleIndex + 1}/${totalModules}] Fetching module #${moduleId} metadata...`,
  });
  appendLog(`Fetching metadata for module #${moduleId}...`);

  // 1. Metadata
  const metaResp = await academyRequest(`${ACADEMY_BASE}/api/v2/modules/${moduleId}`, {
    refererUrl,
    manualCookie,
    tabId: tab?.id ?? null,
  });
  throwIfCancelled();

  if (metaResp.status === 401 || metaResp.status === 403) {
    throw new Error(`Access denied (HTTP ${metaResp.status}) for module #${moduleId}. Ensure you are logged in and the module is unlocked.`);
  }
  if (metaResp.status !== 200 || !metaResp.json?.data?.name) {
    throw new Error(`Failed to fetch module #${moduleId} metadata (HTTP ${metaResp.status}).`);
  }

  const title = sanitizeTitle(metaResp.json.data.name);
  appendLog(`Module: "${metaResp.json.data.name}" -> ${title}`);

  // 2. Sections list
  const sectionsResp = await academyRequest(`${ACADEMY_BASE}/api/v3/modules/${moduleId}/sections`, {
    refererUrl,
    manualCookie,
    tabId: tab?.id ?? null,
  });
  throwIfCancelled();

  if (sectionsResp.status !== 200 || !sectionsResp.json) {
    throw new Error(`Failed to fetch sections for module #${moduleId} (HTTP ${sectionsResp.status}).`);
  }

  const sections = flattenAndSortSections(sectionsResp.json);
  if (sections.length === 0) {
    throw new Error(`No sections found for module #${moduleId}.`);
  }

  appendLog(`Found ${sections.length} section(s). Downloading content...`);

  // 3. Download each section's markdown
  const pagesContent = [];
  for (let i = 0; i < sections.length; i++) {
    throwIfCancelled();
    const section = sections[i];
    const pct = baseProgress + moduleSpan * (0.08 + 0.52 * ((i + 1) / sections.length));
    updateState({
      progress: Math.round(pct),
      message: `[${moduleIndex + 1}/${totalModules}] ${title}: section ${i + 1}/${sections.length}`,
    });

    const contentResp = await academyRequest(
      `${ACADEMY_BASE}/api/v2/modules/${moduleId}/sections/${section.id}`,
      {
        refererUrl,
        manualCookie,
        tabId: tab?.id ?? null,
      },
    );

    if (contentResp.status !== 200 || typeof contentResp.json?.data?.content !== "string") {
      throw new Error(`Failed to fetch section ${section.id} of module #${moduleId} (HTTP ${contentResp.status}).`);
    }

    pagesContent.push(normalizeSectionContent(contentResp.json.data.content));
  }

  // 4. Process images
  let processedSections;
  let imageFiles = [];

  if (options.localImages) {
    appendLog(`Downloading images locally for "${title}"...`);
    const imgResult = await processImagesLocally(
      pagesContent,
      moduleId,
      (primaryUrl, fallbackUrl) => {
        throwIfCancelled();
        return fetchImageBytes(primaryUrl, fallbackUrl, manualCookie);
      },
      ({ done, total }) => {
        const pct = baseProgress + moduleSpan * (0.6 + 0.3 * (total > 0 ? done / total : 1));
        updateState({
          progress: Math.round(pct),
          message: `[${moduleIndex + 1}/${totalModules}] ${title}: image ${done}/${total}`,
        });
      },
    );
    processedSections = imgResult.sections;
    imageFiles = imgResult.files;
    const warnings = imgResult.warnings;
    if (warnings.length > 0) {
      for (const w of warnings) {
        exportState.warnings.push(w);
        appendLog(`Warning: ${w}`);
      }
    }
    appendLog(`Downloaded ${imageFiles.length} image(s)${warnings.length ? ` (${warnings.length} failed)` : ""}.`);
  } else {
    processedSections = fixImageUrls(pagesContent);
  }

  // 5. Clean Markdown
  const markdownContent = cleanMarkdown(processedSections);
  const mdFileName = `${title}.md`;

  // 6. Save output
  updateState({
    progress: Math.round(baseProgress + moduleSpan * 0.94),
    message: `[${moduleIndex + 1}/${totalModules}] Saving ${title}...`,
  });

  if (options.localImages && imageFiles.length > 0) {
    if (options.downloadFormat === "folder") {
      const mdBlob = new Blob([markdownContent], { type: "text/markdown;charset=utf-8" });
      await downloadBlob(mdBlob, `${title}/${mdFileName}`);
      for (const img of imageFiles) {
        throwIfCancelled();
        const imgBlob = new Blob([img.bytes]);
        await downloadBlob(imgBlob, `${title}/${img.path}`);
      }
      appendLog(`Saved folder "${title}/" (${imageFiles.length + 1} files).`);
    } else {
      const entries = [
        { name: mdFileName, data: markdownContent },
        ...imageFiles.map((f) => ({ name: f.path, data: f.bytes })),
      ];
      const zipBytes = buildZip(entries);
      const zipBlob = new Blob([/** @type {BlobPart} */ (zipBytes)], { type: "application/zip" });
      await downloadBlob(zipBlob, `${title}.zip`);
      appendLog(`Saved archive "${title}.zip" (${entries.length} entries).`);
    }
  } else {
    const mdBlob = new Blob([markdownContent], { type: "text/markdown;charset=utf-8" });
    await downloadBlob(mdBlob, mdFileName);
    appendLog(`Saved "${mdFileName}".`);
  }

  updateState({
    completedModules: moduleIndex + 1,
    progress: Math.round(((moduleIndex + 1) / totalModules) * 100),
  });
}

async function runExportJob(payload) {
  if (exportState.status === "running") {
    return;
  }

  activeAbort = false;
  let moduleInputs;
  try {
    moduleInputs = parseModuleInputs(payload.inputs || "");
  } catch (err) {
    exportState = {
      ...createIdleState(),
      status: "error",
      message: err?.message || String(err),
    };
    appendLog(`Error: ${exportState.message}`);
    setBadge("!", "#d93025");
    broadcastState();
    return;
  }

  if (moduleInputs.length === 0) {
    exportState = {
      ...createIdleState(),
      status: "error",
      message: "Enter at least one HTB Academy module URL or ID.",
    };
    setBadge("!", "#d93025");
    broadcastState();
    return;
  }

  const settings = await getSettings();
  const options = {
    localImages: payload.localImages ?? settings.localImages,
    downloadFormat: payload.downloadFormat ?? settings.downloadFormat,
    manualCookie: payload.manualCookie || "",
  };

  exportState = {
    status: "running",
    progress: 2,
    message: "Authenticating with HackTheBox Academy...",
    currentModuleId: null,
    logs: [],
    warnings: [],
    totalModules: moduleInputs.length,
    completedModules: 0,
  };
  appendLog(`Starting export of ${moduleInputs.length} module(s)...`);
  setBadge("...", "#6b9f00");
  broadcastState();

  try {
    const auth = await checkSession(options.manualCookie);
    if (!auth.authenticated) {
      throw new Error("Authentication failed. Log in to academy.hackthebox.com in your browser or provide a valid htb_academy_session cookie.");
    }
    appendLog(`Authenticated via ${auth.source.replace("_", " ")}.`);

    for (let i = 0; i < moduleInputs.length; i++) {
      throwIfCancelled();
      await exportSingleModule(moduleInputs[i], options, i, moduleInputs.length);
    }

    const warnNote = exportState.warnings.length > 0 ? ` (${exportState.warnings.length} image warning(s))` : "";
    updateState({
      status: "done",
      progress: 100,
      currentModuleId: null,
      message: `Finished exporting ${moduleInputs.length} module(s)!${warnNote}`,
    });
    appendLog(`Done!${warnNote}`);
    setBadge("✓", "#2e7d32");
    setTimeout(() => {
      if (exportState.status === "done") {
        setBadge("", "#6b9f00");
      }
    }, 6000);
  } catch (err) {
    if (err?.message === "__CANCELLED__") {
      updateState({
        status: "idle",
        progress: 0,
        currentModuleId: null,
        message: "Export cancelled.",
      });
      appendLog("Cancelled by user.");
      setBadge("", "#6b9f00");
    } else {
      const msg = err?.message || String(err);
      updateState({
        status: "error",
        currentModuleId: null,
        message: msg,
      });
      appendLog(`Error: ${msg}`);
      setBadge("!", "#d93025");
    }
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target === "offscreen") {
    return false;
  }

  switch (message.type) {
    case "GET_STATE":
      getSettings()
        .then((settings) => {
          sendResponse({
            ok: true,
            state: { ...exportState, logs: [...exportState.logs], warnings: [...exportState.warnings] },
            settings,
          });
        })
        .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
      return true;

    case "CHECK_SESSION":
      checkSession(message.manualCookie || "")
        .then((result) => sendResponse({ ok: true, ...result }))
        .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
      return true;

    case "SAVE_SETTINGS": {
      const next = {};
      if (typeof message.localImages === "boolean") next.localImages = message.localImages;
      if (message.downloadFormat === "zip" || message.downloadFormat === "folder") {
        next.downloadFormat = message.downloadFormat;
      }
      if (typeof message.showFloatingButton === "boolean") {
        next.showFloatingButton = message.showFloatingButton;
      }
      chrome.storage.local
        .set(next)
        .then(() => {
          if ("showFloatingButton" in next) {
            chrome.tabs.query({ url: `${ACADEMY_BASE}/*` }, (tabs) => {
              for (const tab of tabs || []) {
                if (tab.id != null) {
                  chrome.tabs
                    .sendMessage(tab.id, { type: "SETTINGS_UPDATED", settings: next })
                    .catch(() => {});
                }
              }
            });
          }
          sendResponse({ ok: true });
        })
        .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
      return true;
    }

    case "START_EXPORT":
      if (exportState.status === "running") {
        sendResponse({ ok: false, error: "An export is already in progress." });
        return false;
      }
      runExportJob(message).catch((err) => {
        console.error("Unhandled export job error:", err);
      });
      sendResponse({ ok: true });
      return false;

    case "CANCEL_EXPORT":
      activeAbort = true;
      sendResponse({ ok: true });
      return false;

    default:
      return false;
  }
});
