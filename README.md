# HTB Academy to Markdown

A Manifest V3 browser extension for Chrome, Brave, and other Chromium-based browsers that exports unlocked Hack The Box Academy 2.0 modules into clean, Obsidian-ready Markdown files—with optional local image bundling—directly from your browser.

No external runtime dependencies, no backend server, and no manual cookie extraction required.

## Features

- **Automatic session reuse**: Uses your existing signed-in browser session on `academy.hackthebox.com` automatically (with an optional field to supply a custom `htb_academy_session` cookie manually).
- **One-click page export**: Injects an isolated floating **Export MD** button (Shadow DOM) on HTB Academy module pages with SPA navigation tracking and a quick `+ img` toggle.
- **Batch export via popup**: Paste multiple module URLs or numeric IDs (one per line; `#` comments and duplicates are ignored) and track progress in the background even if the popup closes.
- **Local image bundling**: Downloads Markdown and inline HTML `<img>` assets outside fenced code blocks, handles automatic fallback between `academy.hackthebox.com` and the HTB CDN, detects file extensions via magic bytes (`PNG`, `JPEG`, `GIF`, `WebP`), and saves either a single `.zip` archive or a subfolder in Downloads.
- **Clean Markdown output**: Normalizes line endings, converts `shell-session`/`cmd-session` to `shell` and `powershell-session` to `powershell`, strips `[!bash!]$ ` prompts, and trims whitespace around fenced code block delimiters.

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

Host access is restricted to `https://academy.hackthebox.com/*` and `https://cdn.services-k8s.prod.aws.htb.systems/*`.

## Development

Requires Node.js 20+ (zero external npm dependencies):

```bash
npm test    # Run unit tests (converter + ZIP verification)
npm run build  # Regenerate icons, validate manifest.json, build dist/*.zip
npm run check  # Run build and tests together
```

## Disclaimer

This extension is intended strictly for personal note-taking on modules you are authorized to access and have unlocked on your own account. Do not upload, publish, or redistribute exported course material without permission from Hack The Box. This project is independent and not affiliated with Hack The Box.

## License

[MIT](LICENSE) © 2026 dzjadzka
