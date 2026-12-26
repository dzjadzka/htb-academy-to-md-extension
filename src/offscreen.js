import { getBlob, deleteBlob } from "./lib/idb.js";

const activeUrls = new Set();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== "offscreen") {
    return false;
  }

  if (message.type === "CREATE_OBJECT_URL") {
    (async () => {
      try {
        const blob = await getBlob(message.blobId);
        if (!blob) {
          sendResponse({ ok: false, error: `Blob not found for id: ${message.blobId}` });
          return;
        }
        const blobUrl = URL.createObjectURL(blob);
        activeUrls.add(blobUrl);
        await deleteBlob(message.blobId).catch(() => {});
        sendResponse({ ok: true, blobUrl });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (message.type === "REVOKE_OBJECT_URL") {
    if (message.blobUrl && activeUrls.has(message.blobUrl)) {
      URL.revokeObjectURL(message.blobUrl);
      activeUrls.delete(message.blobUrl);
    } else if (message.blobUrl) {
      try {
        URL.revokeObjectURL(message.blobUrl);
      } catch {
        // Ignore invalid URL
      }
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
