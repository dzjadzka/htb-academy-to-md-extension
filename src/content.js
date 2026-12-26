(function () {
  const win = /** @type {Window & { __htbAcademyMdInjected?: boolean }} */ (window);
  if (win.__htbAcademyMdInjected) {
    return;
  }
  win.__htbAcademyMdInjected = true;

  const HOST_ID = "htb-academy-md-floating-host";
  const MODULE_URL_RE = /^https:\/\/academy\.hackthebox\.com\/(?:app\/)?module\/(\d+)/;

  let showEnabled = true;
  let localImages = true;
  let exportStatus = "idle";
  let exportMessage = "";
  /** @type {HTMLDivElement | null} */
  let hostEl = null;
  /** @type {HTMLButtonElement | null} */
  let exportBtn = null;
  /** @type {HTMLInputElement | null} */
  let imgToggle = null;
  let lastUrl = location.href;

  function getCurrentModuleId() {
    const match = location.href.match(MODULE_URL_RE);
    return match ? match[1] : null;
  }

  function ensureWidget() {
    if (hostEl && document.body?.contains(hostEl)) {
      return;
    }
    if (!document.body) {
      return;
    }

    hostEl = document.createElement("div");
    hostEl.id = HOST_ID;
    hostEl.style.position = "fixed";
    hostEl.style.right = "20px";
    hostEl.style.bottom = "20px";
    hostEl.style.zIndex = "2147483646";
    hostEl.style.fontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

    const shadow = hostEl.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      .bar {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 6px 8px 6px 10px;
        border-radius: 999px;
        background: rgba(11, 18, 31, 0.94);
        border: 1px solid #263449;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
        color: #e6edf3;
        font-size: 12px;
        backdrop-filter: blur(8px);
      }
      .toggle {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        color: #8b9bb4;
        cursor: pointer;
        user-select: none;
        font-size: 11px;
      }
      .toggle input {
        accent-color: #9fef00;
        margin: 0;
        cursor: pointer;
      }
      button {
        border: none;
        border-radius: 999px;
        padding: 6px 12px;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
        background: #9fef00;
        color: #0b121f;
        transition: background 0.15s ease, opacity 0.15s ease;
        white-space: nowrap;
      }
      button:hover:not(:disabled) {
        background: #84c900;
      }
      button:disabled {
        opacity: 0.7;
        cursor: wait;
      }
      button.error {
        background: #ff5b5b;
        color: #fff;
      }
      button.done {
        background: #2e7d32;
        color: #fff;
      }
    `;

    const bar = document.createElement("div");
    bar.className = "bar";

    const label = document.createElement("label");
    label.className = "toggle";
    label.title = "Save images locally";

    imgToggle = document.createElement("input");
    imgToggle.type = "checkbox";
    imgToggle.checked = localImages;
    imgToggle.addEventListener("change", () => {
      localImages = imgToggle.checked;
      chrome.runtime.sendMessage({ type: "SAVE_SETTINGS", localImages });
    });

    const labelText = document.createElement("span");
    labelText.textContent = "+ img";
    label.append(imgToggle, labelText);

    exportBtn = document.createElement("button");
    exportBtn.type = "button";
    exportBtn.textContent = "Export MD";
    exportBtn.addEventListener("click", () => {
      if (exportStatus === "running") return;
      chrome.runtime.sendMessage({
        type: "START_EXPORT",
        inputs: location.href,
        localImages,
      });
    });

    bar.append(label, exportBtn);
    shadow.append(style, bar);
    document.body.appendChild(hostEl);
  }

  function renderWidget() {
    const moduleId = getCurrentModuleId();
    const shouldShow = showEnabled && Boolean(moduleId);

    if (!shouldShow) {
      if (hostEl) {
        hostEl.style.display = "none";
      }
      return;
    }

    ensureWidget();
    if (!hostEl || !exportBtn || !imgToggle) {
      return;
    }

    hostEl.style.display = "block";
    imgToggle.checked = localImages;
    exportBtn.classList.remove("done", "error");

    if (exportStatus === "running") {
      exportBtn.disabled = true;
      exportBtn.textContent = exportMessage ? exportMessage.replace(/^\[\d+\/\d+\]\s*/, "").slice(0, 28) : "Exporting…";
    } else if (exportStatus === "done") {
      exportBtn.disabled = false;
      exportBtn.classList.add("done");
      exportBtn.textContent = "Saved!";
    } else if (exportStatus === "error") {
      exportBtn.disabled = false;
      exportBtn.classList.add("error");
      exportBtn.textContent = "Export Error";
      exportBtn.title = exportMessage;
    } else {
      exportBtn.disabled = false;
      exportBtn.textContent = "Export MD";
      exportBtn.title = `Export module #${moduleId} to Markdown`;
    }
  }

  function syncUrl() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      if (exportStatus !== "running") {
        exportStatus = "idle";
        exportMessage = "";
      }
      renderWidget();
    }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "EXPORT_STATE" && message.state) {
      exportStatus = message.state.status;
      exportMessage = message.state.message || "";
      renderWidget();
      if (exportStatus === "done") {
        setTimeout(() => {
          if (exportStatus === "done") {
            exportStatus = "idle";
            exportMessage = "";
            renderWidget();
          }
        }, 4500);
      }
    } else if (message?.type === "SETTINGS_UPDATED" && message.settings) {
      if (typeof message.settings.showFloatingButton === "boolean") {
        showEnabled = message.settings.showFloatingButton;
      }
      if (typeof message.settings.localImages === "boolean") {
        localImages = message.settings.localImages;
      }
      renderWidget();
    }
  });

  // Track SPA navigations on HTB Academy 2.0
  const origPushState = history.pushState;
  history.pushState = function (...args) {
    const res = origPushState.apply(this, args);
    setTimeout(syncUrl, 50);
    return res;
  };
  const origReplaceState = history.replaceState;
  history.replaceState = function (...args) {
    const res = origReplaceState.apply(this, args);
    setTimeout(syncUrl, 50);
    return res;
  };
  window.addEventListener("popstate", syncUrl);
  window.addEventListener("hashchange", syncUrl);
  setInterval(() => {
    if (!document.hidden) {
      syncUrl();
    }
  }, 800);

  // Initialize from background settings & state
  chrome.runtime
    .sendMessage({ type: "GET_STATE" })
    .then((resp) => {
      if (resp?.settings) {
        showEnabled = resp.settings.showFloatingButton !== false;
        localImages = Boolean(resp.settings.localImages);
      }
      if (resp?.state) {
        exportStatus = resp.state.status;
        exportMessage = resp.state.message || "";
      }
      renderWidget();
    })
    .catch(() => {
      renderWidget();
    });
})();
