# Security Policy

## Architecture & Privacy Principles

This extension is built around minimal privileges and zero external backends:

- **No telemetry or third-party servers**: All requests go exclusively to `https://academy.hackthebox.com/*` and `https://cdn.services-k8s.prod.aws.htb.systems/*`.
- **No stored credentials**: Optional manual `htb_academy_session` cookies are held only in memory for the current request/export and are never written to `chrome.storage` or IndexedDB.
- **Scoped header injection**: `declarativeNetRequest` session rules are strictly limited to background service worker requests (`tabIds: [-1]`) and always removed inside a `finally` block.
- **Temporary blob storage**: IndexedDB is used solely to pass generated `.md`/`.zip` blobs to the MV3 Offscreen Document; entries are deleted immediately after creating the Object URL.
- **Zero runtime dependencies**: Development packages (`eslint`, `typescript`, `knip`, etc.) are used exclusively for local and CI verification and are never packaged into the release ZIP.

## Reporting a Vulnerability

If you discover a security or privacy issue, please report it privately using [GitHub Security Advisories](https://github.com/dzjadzka/htb-academy-to-md-extension/security/advisories/new) instead of opening a public issue.

Please include:

1. A clear description of the issue and its potential impact.
2. Steps to reproduce (browser version, extension version, minimal repro).
3. Any suggested fix or mitigation if available.
