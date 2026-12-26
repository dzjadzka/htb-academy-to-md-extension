/**
 * @template {HTMLElement} T
 * @param {string} id
 * @param {new () => T} Ctor
 * @returns {T}
 */
function getEl(id, Ctor) {
  const node = document.getElementById(id);
  if (!(node instanceof Ctor)) {
    throw new Error(`Missing or invalid element #${id}`);
  }
  return node;
}

const el = {
  versionBadge: getEl("versionBadge", HTMLElement),
  sessionBadge: getEl("sessionBadge", HTMLElement),
  sessionText: getEl("sessionText", HTMLElement),
  moduleInput: getEl("moduleInput", HTMLTextAreaElement),
  grabTabBtn: getEl("grabTabBtn", HTMLButtonElement),
  localImages: getEl("localImages", HTMLInputElement),
  formatRow: getEl("formatRow", HTMLElement),
  showFloatingButton: getEl("showFloatingButton", HTMLInputElement),
  manualCookie: getEl("manualCookie", HTMLTextAreaElement),
  exportBtn: getEl("exportBtn", HTMLButtonElement),
  cancelBtn: getEl("cancelBtn", HTMLButtonElement),
  progressWrap: getEl("progressWrap", HTMLElement),
  progressBar: getEl("progressBar", HTMLElement),
  statusMessage: getEl("statusMessage", HTMLElement),
  logOutput: getEl("logOutput", HTMLElement),
};

function getSelectedFormat() {
  const checked = document.querySelector('input[name="downloadFormat"]:checked');
  return checked instanceof HTMLInputElement ? checked.value : "zip";
}

/**
 * @param {string} fmt
 */
function setSelectedFormat(fmt) {
  const radio = document.querySelector(`input[name="downloadFormat"][value="${fmt}"]`);
  if (radio instanceof HTMLInputElement) {
    radio.checked = true;
  }
}

function syncFormatRowState() {
  el.formatRow.classList.toggle("disabled", !el.localImages.checked);
}

/**
 * @param {{ status?: string, progress?: number, message?: string, logs?: string[] }} state
 */
function renderState(state) {
  if (!state) return;

  const isRunning = state.status === "running";
  el.exportBtn.disabled = isRunning;
  el.exportBtn.textContent = isRunning ? "Exporting…" : "Export to Markdown";
  el.cancelBtn.classList.toggle("hidden", !isRunning);

  const progress = Math.max(0, Math.min(100, state.progress || 0));
  el.progressWrap.setAttribute("aria-valuenow", String(Math.round(progress)));
  el.progressBar.style.width = `${progress}%`;
  el.progressBar.classList.toggle("error", state.status === "error");

  el.statusMessage.textContent = state.message || "";
  el.statusMessage.classList.remove("done", "error");
  if (state.status === "done") el.statusMessage.classList.add("done");
  if (state.status === "error") el.statusMessage.classList.add("error");

  if (Array.isArray(state.logs) && state.logs.length > 0) {
    el.logOutput.classList.remove("hidden");
    el.logOutput.textContent = state.logs.join("\n");
    el.logOutput.scrollTop = el.logOutput.scrollHeight;
  } else {
    el.logOutput.classList.add("hidden");
  }
}

async function refreshSessionStatus() {
  el.sessionBadge.className = "session-badge checking";
  el.sessionText.textContent = "Checking…";

  try {
    const resp = await chrome.runtime.sendMessage({
      type: "CHECK_SESSION",
      manualCookie: el.manualCookie.value.trim(),
    });
    if (resp?.authenticated) {
      el.sessionBadge.className = "session-badge ok";
      el.sessionText.textContent = resp.source === "manual_cookie" ? "Cookie Active" : "Session Active";
    } else {
      el.sessionBadge.className = "session-badge fail";
      el.sessionText.textContent = "No Session";
    }
  } catch {
    el.sessionBadge.className = "session-badge fail";
    el.sessionText.textContent = "No Session";
  }
}

async function grabActiveTabUrl(silentIfNotModule = false) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = tab?.url || "";
    const isModulePage = /^https:\/\/academy\.hackthebox\.com\/(?:app\/)?module\/\d+/.test(url);
    if (isModulePage) {
      el.moduleInput.value = url;
      return true;
    }
    if (!silentIfNotModule) {
      el.statusMessage.textContent = "Current tab is not an HTB Academy module page.";
      el.statusMessage.className = "status-message";
    }
  } catch {
    // Ignore tab query errors
  }
  return false;
}

function saveSettings() {
  chrome.runtime.sendMessage({
    type: "SAVE_SETTINGS",
    localImages: el.localImages.checked,
    downloadFormat: getSelectedFormat(),
    showFloatingButton: el.showFloatingButton.checked,
  });
}

el.localImages.addEventListener("change", () => {
  syncFormatRowState();
  saveSettings();
});

for (const radio of document.querySelectorAll('input[name="downloadFormat"]')) {
  radio.addEventListener("change", saveSettings);
}

el.showFloatingButton.addEventListener("change", saveSettings);

el.grabTabBtn.addEventListener("click", () => grabActiveTabUrl(false));

/** @type {ReturnType<typeof setTimeout> | null} */
let cookieDebounce = null;
el.manualCookie.addEventListener("input", () => {
  if (cookieDebounce != null) {
    clearTimeout(cookieDebounce);
  }
  cookieDebounce = setTimeout(refreshSessionStatus, 500);
});

el.exportBtn.addEventListener("click", async () => {
  const inputs = el.moduleInput.value.trim();
  if (!inputs) {
    el.statusMessage.textContent = "Please enter a module URL or ID.";
    el.statusMessage.className = "status-message error";
    el.moduleInput.focus();
    return;
  }

  const resp = await chrome.runtime.sendMessage({
    type: "START_EXPORT",
    inputs,
    localImages: el.localImages.checked,
    downloadFormat: getSelectedFormat(),
    manualCookie: el.manualCookie.value.trim(),
  });

  if (resp && !resp.ok && resp.error) {
    el.statusMessage.textContent = resp.error;
    el.statusMessage.className = "status-message error";
  }
});

el.cancelBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "CANCEL_EXPORT" });
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "EXPORT_STATE" && message.state) {
    renderState(message.state);
  }
});

(async function init() {
  try {
    const { version } = chrome.runtime.getManifest();
    el.versionBadge.textContent = `v${version}`;
  } catch {
    // Ignore outside extension context
  }

  try {
    const data = await chrome.runtime.sendMessage({ type: "GET_STATE" });
    if (data?.settings) {
      el.localImages.checked = Boolean(data.settings.localImages);
      setSelectedFormat(data.settings.downloadFormat || "zip");
      el.showFloatingButton.checked = data.settings.showFloatingButton !== false;
      syncFormatRowState();
    }
    if (data?.state) {
      renderState(data.state);
    }
  } catch (err) {
    el.statusMessage.textContent = err instanceof Error ? err.message : "Failed to connect to background worker.";
    el.statusMessage.className = "status-message error";
  }

  await grabActiveTabUrl(true);
  await refreshSessionStatus();
})();
