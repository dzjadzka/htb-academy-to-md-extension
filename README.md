# HTB Academy to Markdown

[![CI](https://github.com/dzjadzka/htb-academy-to-md-extension/actions/workflows/ci.yml/badge.svg)](https://github.com/dzjadzka/htb-academy-to-md-extension/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-9fef00.svg)](LICENSE)
![Manifest V3](https://img.shields.io/badge/Manifest-V3-0b121f?logo=googlechrome&logoColor=9fef00)
![Node >=20.19](https://img.shields.io/badge/Node-%3E%3D20.19.0-339933?logo=nodedotjs&logoColor=white)
![Zero Runtime Deps](https://img.shields.io/badge/Runtime%20Dependencies-0-brightgreen)

A Manifest V3 browser extension for Chrome, Brave, and other Chromium-based browsers that exports unlocked Hack The Box Academy 2.0 modules into clean, Obsidian-ready Markdown files—with optional local image bundling—directly from your browser.

Zero runtime dependencies, no bundler, no backend server, and no manual cookie extraction required.

## Features

- **Automatic session reuse**: Uses your existing signed-in browser session on `academy.hackthebox.com` automatically (with an optional field to supply a custom `htb_academy_session` cookie manually, kept strictly in memory).
- **One-click page export**: Injects an isolated floating **Export MD** button (Shadow DOM) on HTB Academy module pages with SPA navigation tracking and a quick `+ img` toggle.
- **Batch export via popup**: Paste multiple module URLs or numeric IDs (one per line; `#` comments and duplicates are ignored) and track progress in the background even if the popup closes.
- **Local image bundling**: Downloads Markdown and inline HTML `<img>` assets outside fenced code blocks, handles automatic fallback between `academy.hackthebox.com` and the HTB CDN, detects file extensions via magic bytes (`PNG`, `JPEG`, `GIF`, `WebP`), and saves either a single `.zip` archive or a subfolder in Downloads.
- **Clean Markdown output**: Normalizes line endings, converts `shell-session`/`cmd-session` to `shell` and `powershell-session` to `powershell`, strips `[!bash!]$ ` prompts, and trims whitespace around fenced code block delimiters.

## Architecture

```mermaid
flowchart LR
  UI["Popup UI / Floating Button (Shadow DOM)"] -->|chrome.runtime messages| SW["Service Worker (background.js)"]
  SW --> Auth["3-tier Auth Strategy"]
  Auth -->|1. Manual cookie| DNR["DNR header rule (tabIds: -1)"]
  Auth -->|2. Open Academy tab| Script["executeScript fetch"]
  Auth -->|3. Browser cookies| Cookies["chrome.cookies + DNR"]
  SW --> Conv["Markdown & Image Converter (converter.js)"]
  Conv --> Zip["Pure-JS STORE ZIP (zip.js)"]
  Zip --> IDB["IndexedDB (idb.js)"]
  IDB --> Off["Offscreen Document (offscreen.js)"]
  Off -->|Object URL| DL["chrome.downloads"]
```

### Project Structure

```text
├── manifest.json            # Chrome Extension Manifest V3 definition
├── src/
│   ├── background.js        # Service worker: auth, export pipeline, downloads
│   ├── content.js           # Shadow DOM floating export widget + SPA tracker
│   ├── popup.{html,css,js}  # Extension popup UI with live progress & logs
│   ├── offscreen.{html,js}  # MV3 Offscreen Document for Object URL creation
│   └── lib/
│       ├── converter.js     # URL/section parsing, image & Markdown cleanup
│       ├── idb.js           # Promise-based IndexedDB blob store wrapper
│       └── zip.js           # Zero-dependency UTF-8 ZIP writer & CRC-32
├── scripts/build.mjs        # Procedural PNG icons, manifest checks, ZIP build
├── tests/                   # Node built-in unit tests (converter, zip, idb)
└── .github/workflows/       # CI quality gate & automated tag releases
```

## Installation

### From Releases (recommended)

1. Download the latest `htb-academy-to-md-extension-vX.Y.Z.zip` from [Releases](https://github.com/dzjadzka/htb-academy-to-md-extension/releases).
2. Extract the archive to a local folder.
3. Open `chrome://extensions` (or `brave://extensions`).
4. Enable **Developer mode**.
5. Click **Load unpacked** and select the extracted folder.

### From Source

```bash
git clone https://github.com/dzjadzka/htb-academy-to-md-extension.git
```

Then open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the cloned repository directory.

## Output Format

With **Save images locally** enabled and format set to **ZIP**:

```text
<Module Title>.zip
├── <Module Title>.md
└── images/
    ├── module-<id>-001.png
    ├── module-<id>-002.jpg
    └── ...
```

Extracting the archive directly into an Obsidian vault preserves all relative image links. Choosing **Downloads folder** writes the same directory layout under `<Downloads>/<Module Title>/`.

## Permissions

| Permission | Purpose |
| --- | --- |
| `activeTab`, `tabs` | Detect the active module URL and prefer an open HTB Academy tab for API requests. |
| `scripting` | Execute authenticated `fetch` calls inside an open `academy.hackthebox.com` tab using its existing session. |
| `cookies` | Read `academy.hackthebox.com` cookies when exporting without an open Academy tab. |
| `declarativeNetRequestWithHostAccess` | Temporarily attach `Cookie`/`Referer` headers to background service worker requests only (`tabIds: [-1]`), without modifying normal browsing tabs. |
| `downloads` | Save generated `.md`, `.zip`, and image files to your Downloads folder. |
| `offscreen` | Create temporary Object URLs from IndexedDB blobs so large archives can be downloaded reliably in MV3. |
| `storage` | Persist UI preferences (`localImages`, `downloadFormat`, `showFloatingButton`). Manual cookies are never stored. |

Host access is restricted to `https://academy.hackthebox.com/*` and `https://cdn.services-k8s.prod.aws.htb.systems/*`. See [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md) for privacy details and vulnerability reporting.

## Development

Requires Node.js `>=20.19.0`. The extension itself has **zero runtime dependencies**; all packages in `devDependencies` are strictly for local/CI quality checks and are never bundled into the release ZIP.

```bash
npm ci               # Install dev tooling (ESLint, TypeScript, Knip)
npm run check        # Run full gate: lint, typecheck, knip, knip:prod, test, build
npm run lint         # Run ESLint across src/, scripts/, and tests/
npm run typecheck    # Run TypeScript checkJs analysis via JSDoc types
npm run knip         # Check unused files, exports, and dependencies
npm run knip:prod    # Check production code graph only
npm test             # Run unit tests (node --test)
npm run build        # Regenerate icons, validate manifest.json, build dist/*.zip
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for pull request guidelines.

### Automated Releases & Chrome Web Store Sync

Pushing a version tag matching `manifest.json` (for example `v1.0.1`) runs [.github/workflows/release.yml](.github/workflows/release.yml), which executes `npm run check`, attaches the verified ZIP to a GitHub Release, and publishes to the **Chrome Web Store API v2** via [scripts/publish-cws.mjs](scripts/publish-cws.mjs).

Authentication uses **keyless Google Cloud Workload Identity Federation (OIDC)** — zero long-lived secrets or refresh tokens stored in GitHub:

- **Variables:** `CWS_PUBLISHER_ID`, `CWS_EXTENSION_ID`, `CWS_WIF_PROVIDER`, `CWS_SERVICE_ACCOUNT`
- *(Optional legacy fallback)* **Secrets:** `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN` (OAuth 2.0 scope: `https://www.googleapis.com/auth/chromewebstore`)

## Disclaimer

This extension is intended strictly for personal note-taking on modules you are authorized to access and have unlocked on your own account. Do not upload, publish, or redistribute exported course material without permission from Hack The Box. This project is independent and not affiliated with Hack The Box.

## License

[MIT](LICENSE) © 2026 dzjadzka
