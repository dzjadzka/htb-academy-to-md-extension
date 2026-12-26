# Contributing

Thank you for your interest in contributing to **HTB Academy to Markdown**!

## Prerequisites

- Node.js `>=20.19.0`
- A Chromium-based browser (Chrome, Brave, Edge, Arc, etc.)

## Local Setup

```bash
git clone https://github.com/dzjadzka/htb-academy-to-md-extension.git
cd htb-academy-to-md-extension
npm ci
```

To test the extension manually:

1. Open `chrome://extensions` (or `brave://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the repository root folder.
4. After editing `src/`, click the reload icon on the extension card.

## Quality Gate

Before opening a pull request, run the full local check suite:

```bash
npm run check
```

This runs:

- `npm run lint` — ESLint (flat config) across `src/`, `scripts/`, and `tests/`
- `npm run typecheck` — TypeScript `checkJs` static analysis with JSDoc types
- `npm run knip` & `npm run knip:prod` — dead code, unused file, export, and dependency detection
- `npm test` — Node.js built-in test runner (`tests/*.test.mjs`)
- `npm run build` — icon generation, `manifest.json` + version consistency check, and ZIP packaging

## Design Principles

- **Zero runtime dependencies**: Keep `src/` pure browser ES modules with no bundler required.
- **Minimal permissions**: Do not add broad host permissions or unused Chrome APIs.
- **Small, focused PRs**: Include unit tests for any new parsing, archive, or storage behavior.
