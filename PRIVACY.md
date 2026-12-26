# Privacy Policy

**HTB Academy to Markdown** is a client-side Manifest V3 browser extension designed solely for personal note-taking on Hack The Box Academy 2.0 modules that you are already authorized to access.

Last updated: December 26, 2026

## Data Collection

This extension does **not** collect, store, sell, rent, or transmit any personal data, analytics, telemetry, or browsing history to the developer or to any third-party server.

## Network Requests

All network requests made by the extension go exclusively to:

- `https://academy.hackthebox.com/*` — to fetch metadata, sections, and content for modules you explicitly request to export.
- `https://cdn.services-k8s.prod.aws.htb.systems/*` — to download module images when **Save images locally** is enabled.

No other external hosts are contacted.

## Authentication & Cookies

- When signed in to HTB Academy in your browser, the extension reuses your existing browser session (via an open Academy tab or `chrome.cookies`) solely to make your requested export calls.
- Optional manual `htb_academy_session` cookies entered in the popup are held **strictly in memory** for the active session/export and are **never** written to `chrome.storage`, IndexedDB, or any external server.
- Temporary `declarativeNetRequest` session rules used to attach `Cookie`/`Referer` headers apply only to background service worker requests (`tabIds: [-1]`) and are removed immediately in a `finally` block once each request completes.

## Local Storage

- **`chrome.storage.local`** stores only three UI preferences: `localImages`, `downloadFormat`, and `showFloatingButton`.
- **IndexedDB** is used exclusively as a transient buffer to pass generated `.md` and `.zip` blobs to the MV3 Offscreen Document for download. Each blob entry is deleted immediately after creating its temporary Object URL.

## Contact

If you have questions about this privacy policy or how the extension handles data, please open an issue at:

https://github.com/dzjadzka/htb-academy-to-md-extension/issues
