import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const CWS_API_BASE = "https://chromewebstore.googleapis.com";
const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const POLL_INTERVAL_MS = 5000;
const MAX_POLL_ATTEMPTS = 12;

/**
 * Parse CLI arguments.
 * @param {string[]} argv
 * @returns {{ zipPath: string, uploadOnly: boolean, dryRun: boolean }}
 */
function parseArgs(argv) {
  let uploadOnly = false;
  let dryRun = false;
  let zipArg = "";

  for (const arg of argv) {
    if (arg === "--upload-only") {
      uploadOnly = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (!arg.startsWith("-")) {
      zipArg = arg;
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
  const defaultZip = path.join(rootDir, "dist", `htb-academy-to-md-extension-v${manifest.version}.zip`);
  return {
    zipPath: zipArg ? path.resolve(zipArg) : defaultZip,
    uploadOnly,
    dryRun,
  };
}

/**
 * Require a non-empty environment variable.
 * @param {string} name
 * @returns {string}
 */
function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

/**
 * Exchange OAuth refresh token for a short-lived access token.
 * @returns {Promise<string>}
 */
async function getAccessToken() {
  const directToken = process.env.CWS_ACCESS_TOKEN?.trim();
  if (directToken) {
    return directToken;
  }

  const clientId = requireEnv("CWS_CLIENT_ID");
  const clientSecret = requireEnv("CWS_CLIENT_SECRET");
  const refreshToken = requireEnv("CWS_REFRESH_TOKEN");

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const resp = await fetch(OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  const data = /** @type {{ access_token?: string, error_description?: string, error?: string }} */ (
    await resp.json().catch(() => ({}))
  );

  if (!resp.ok || !data.access_token) {
    throw new Error(`Failed to obtain OAuth access token (HTTP ${resp.status}): ${data.error_description || data.error || "unknown error"}`);
  }

  return data.access_token;
}

/**
 * Delay execution.
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Upload ZIP and optionally publish using Chrome Web Store API v2.
 */
async function main() {
  const { zipPath, uploadOnly, dryRun } = parseArgs(process.argv.slice(2));
  const publisherId = requireEnv("CWS_PUBLISHER_ID");
  const extensionId = requireEnv("CWS_EXTENSION_ID");

  if (!fs.existsSync(zipPath)) {
    throw new Error(`Extension archive not found: ${zipPath}`);
  }

  const zipStat = fs.statSync(zipPath);
  const uploadUrl = `${CWS_API_BASE}/upload/v2/publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(extensionId)}:upload`;
  const fetchStatusUrl = `${CWS_API_BASE}/v2/publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(extensionId)}:fetchStatus`;
  const publishUrl = `${CWS_API_BASE}/v2/publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(extensionId)}:publish`;

  if (dryRun) {
    console.log(`Dry run OK: ${path.relative(rootDir, zipPath)} (${zipStat.size} bytes)`);
    console.log(`Upload endpoint:  POST ${uploadUrl}`);
    console.log(`Status endpoint:  GET  ${fetchStatusUrl}`);
    if (!uploadOnly) {
      console.log(`Publish endpoint: POST ${publishUrl}`);
    }
    return;
  }

  const token = await getAccessToken();
  const zipBytes = fs.readFileSync(zipPath);

  console.log(`Uploading ${path.basename(zipPath)} (${zipStat.size} bytes) to Chrome Web Store API v2...`);
  const uploadResp = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/zip",
    },
    body: zipBytes,
  });

  const uploadText = await uploadResp.text();
  if (!uploadResp.ok) {
    throw new Error(`Upload failed (HTTP ${uploadResp.status}): ${uploadText}`);
  }

  /** @type {{ uploadState?: string, crxVersion?: string }} */
  let uploadData = JSON.parse(uploadText || "{}");
  console.log(`Upload state: ${uploadData.uploadState || "UNKNOWN"} (version: ${uploadData.crxVersion || "n/a"})`);

  if (uploadData.uploadState === "IN_PROGRESS") {
    for (let attempt = 1; attempt <= MAX_POLL_ATTEMPTS; attempt++) {
      await sleep(POLL_INTERVAL_MS);
      const statusResp = await fetch(fetchStatusUrl, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      const statusText = await statusResp.text();
      if (!statusResp.ok) {
        throw new Error(`fetchStatus failed (HTTP ${statusResp.status}): ${statusText}`);
      }
      uploadData = JSON.parse(statusText || "{}");
      console.log(`Poll ${attempt}/${MAX_POLL_ATTEMPTS} uploadState: ${uploadData.uploadState || "UNKNOWN"}`);
      if (uploadData.uploadState !== "IN_PROGRESS") {
        break;
      }
    }
  }

  if (uploadData.uploadState !== "SUCCEEDED") {
    throw new Error(`Upload did not succeed (state=${uploadData.uploadState || "UNKNOWN"})`);
  }

  if (uploadOnly) {
    console.log("Upload completed (--upload-only specified, skipping publish).");
    return;
  }

  console.log("Submitting extension for review...");
  const publishResp = await fetch(publishUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ publishType: "DEFAULT_PUBLISH" }),
  });

  const publishText = await publishResp.text();
  if (!publishResp.ok) {
    throw new Error(`Publish failed (HTTP ${publishResp.status}): ${publishText}`);
  }

  const publishData = /** @type {{ state?: string }} */ (JSON.parse(publishText || "{}"));
  console.log(`Publish response state: ${publishData.state || "OK"}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
