# AGENTS.md

Project-specific instructions for AI coding agents working in `htb-academy-to-md-extension`.

## 1. Architecture Invariants

- **Zero runtime dependencies & no bundler:** Keep `src/` pure browser ES modules loaded directly by Chrome Manifest V3. Packages in `devDependencies` are strictly for local/CI checks and must never be bundled into `dist/*.zip`.
- **MV3 entry points:**
  - `src/background.js` — service worker (3-tier auth, export pipeline, downloads)
  - `src/content.js` — Shadow DOM floating widget & SPA URL tracker
  - `src/popup.js` — popup UI (`src/popup.html` / `src/popup.css`)
  - `src/offscreen.js` — Offscreen Document (`src/offscreen.html`) for Object URLs
- **Shared libraries (`src/lib/`):** `converter.js` (URL/section parsing, image & Markdown cleanup), `idb.js` (IndexedDB blob wrapper), `zip.js` (zero-dependency UTF-8 STORE ZIP writer & CRC-32).
- **Packaging boundary:** `scripts/build.mjs` packages only `manifest.json`, `icons/`, `src/`, `LICENSE`, and `README.md` into `dist/htb-academy-to-md-extension-v<version>.zip`.
- **Security & privacy invariants:**
  - Host permissions stay restricted to `https://academy.hackthebox.com/*` and `https://cdn.services-k8s.prod.aws.htb.systems/*`.
  - Optional manual `htb_academy_session` cookies are held strictly in memory and never persisted to `chrome.storage` or IndexedDB.
  - `declarativeNetRequest` session rules must stay scoped to `tabIds: [-1]` (service worker requests only) and be removed inside a `finally` block.
  - IndexedDB blob entries must be deleted immediately after creating the download Object URL.

## 2. Quality Gate (Run Before Every Commit / PR)

Requires Node.js `>=20.19.0`. Always run the full check suite from the repository root:

```bash
npm run check
```

This runs, in order (all must exit `0` with zero errors/warnings):

1. `npm run lint` — ESLint flat config (`eslint.config.mjs`) across `src/`, `scripts/`, and `tests/`.
2. `npm run typecheck` — TypeScript `checkJs` via JSDoc types (`tsconfig.json`, `@types/chrome`, `@types/node`).
3. `npm run knip` — Unused files, exports, and dependencies check (`knip.json`).
4. `npm run knip:prod` — Production-mode Knip check (`!` entry/project markers).
5. `npm test` — Node.js built-in test runner (`node --test tests/*.test.mjs`).
6. `npm run build` — Regenerates PNG icons, validates `manifest.json` (including matching `package.json` version), and builds `dist/*.zip`.

### Conventions

- When adding a new MV3 entry point, add it with the `!` suffix to `entry` in `knip.json`.
- Mark exports used only internally or by tests/build scripts with `/** @internal */` so `npm run knip:prod` stays clean.
- Do not add `"WebWorker"` alongside `"DOM"` in `tsconfig.json` `lib` (they conflict); access `clients` in `src/background.js` via `Reflect.get(globalThis, "clients")`.
- Add or update unit tests in `tests/*.test.mjs` for any change in `src/lib/`.

## 3. Release & Chrome Web Store Auto-Publishing (Keyless OIDC + API v2)

Updates pushed as version tags publish automatically from GitHub Actions to the Chrome Web Store using **keyless Google Cloud Workload Identity Federation (OIDC)** — no long-lived OAuth refresh tokens or service account keys are stored in GitHub Secrets.

### Key Identifiers

- **Chrome Web Store Extension ID:** `gmcoofkekmodjinbnolofgealcaeiolf`
- **Chrome Web Store Publisher ID:** `25534094-6aed-4e0b-becd-261b75364e7c`
- **GCP Project:** `htb-academy-md-cws` (APIs enabled: `chromewebstore.googleapis.com`, `iamcredentials.googleapis.com`, `sts.googleapis.com`, `iam.googleapis.com`)
- **Service Account:** `cws-publisher@htb-academy-md-cws.iam.gserviceaccount.com` (linked in Chrome Web Store **Settings → Service account**)
- **WIF Repository Restriction:** `assertion.repository == "dzjadzka/htb-academy-to-md-extension"`
- **GitHub Actions Variables (already configured):**
  - `CWS_PUBLISHER_ID`
  - `CWS_EXTENSION_ID`
  - `CWS_WIF_PROVIDER`
  - `CWS_SERVICE_ACCOUNT`

### Release Procedure

1. Bump `"version"` to the **exact same value** in both `manifest.json` and `package.json` (enforced by `scripts/build.mjs` and `.github/workflows/release.yml`).
2. If permissions or host permissions change, update `PRIVACY.md`, `SECURITY.md`, `README.md`, and the **Privacy practices** tab in the Chrome Web Store Developer Dashboard.
3. Run `npm run check` locally. Optionally validate API v2 target endpoints without uploading:
   ```bash
   CWS_PUBLISHER_ID=25534094-6aed-4e0b-becd-261b75364e7c CWS_EXTENSION_ID=gmcoofkekmodjinbnolofgealcaeiolf node scripts/publish-cws.mjs --dry-run
   ```
4. Commit, tag `vX.Y.Z`, and push:
   ```bash
   git tag vX.Y.Z && git push origin main --tags
   ```
5. `.github/workflows/release.yml` then runs `npm run check`, verifies the tag matches `manifest.json`, tests ZIP integrity, creates a GitHub Release with `dist/*.zip`, requests a short-lived OAuth token via `google-github-actions/auth@v3` (scope `https://www.googleapis.com/auth/chromewebstore`), and uploads/submits via `scripts/publish-cws.mjs`.

*(Note: Never create a new store item via API — Chrome Web Store API v2 only updates existing items. Store listing images and the first submission must be completed in the Developer Dashboard.)*
