const fs = require("fs");
const path = require("path");

const SUPPORTED_BACKENDS = new Set(["supabase", "firebase"]);

/**
 * Load `.env` key-value pairs into a target object without overriding existing env vars.
 */
function loadDotEnvFile(filePath, targetEnv = process.env) {
  if (!filePath || !fs.existsSync(filePath)) return false;
  const raw = fs.readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (targetEnv[key] === undefined) {
      targetEnv[key] = val;
    }
  }
  return true;
}

function readLinkedProjectRef(repoRoot = path.resolve(__dirname, "..")) {
  const refPath = path.join(repoRoot, "supabase", ".temp", "project-ref");
  if (!fs.existsSync(refPath)) return null;
  const ref = fs.readFileSync(refPath, "utf8").trim();
  return /^[a-z0-9]{20}$/.test(ref) ? ref : null;
}

function parsePort(rawPort, fallback = 3000) {
  if (rawPort === undefined || rawPort === "") return fallback;
  const num = Number(rawPort);
  if (!Number.isInteger(num) || num < 0 || num > 65535) {
    throw new Error(`Invalid OPENLIB_BACKEND_PORT: ${rawPort}`);
  }
  return num;
}

function parseOrigins(rawOrigins) {
  if (!rawOrigins) {
    return [
      "http://localhost:3000",
      "http://localhost:5174",
      "https://www.openlib.online",
      "https://openlib.online"
    ];
  }
  return String(rawOrigins)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Build normalized application configuration from environment variables.
 */
function loadConfig(env = process.env, options = {}) {
  const { allowProjectRefFallback = true, repoRoot = path.resolve(__dirname, "..") } = options;
  const projectRef = allowProjectRefFallback ? readLinkedProjectRef(repoRoot) : null;
  const supabaseUrl = (
    env.SUPABASE_URL
    || env.NEXT_PUBLIC_SUPABASE_URL
    || (projectRef ? `https://${projectRef}.supabase.co` : "")
  ).trim().replace(/\/+$/, "");

  const supabaseAnonKey = String(
    env.SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ""
  ).trim();

  const serviceRoleKey = String(env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  const authBackend = String(env.OPENLIB_AUTH_BACKEND || "supabase").trim().toLowerCase();
  if (!SUPPORTED_BACKENDS.has(authBackend)) {
    throw new Error(`Unsupported OPENLIB_AUTH_BACKEND: ${authBackend}`);
  }

  const docsUrl = String(env.OPENLIB_DOCS_URL || "https://docs.openlib.online").trim().replace(/\/+$/, "");
  const docsHost = String(env.OPENLIB_DOCS_HOST || new URL(docsUrl).hostname).trim().toLowerCase();
  const docsRedirectEnabled = String(env.OPENLIB_DOCS_REDIRECT_ENABLED || "").trim().toLowerCase() === "true";

  return {
    port: parsePort(env.OPENLIB_BACKEND_PORT, 3000),
    authBackend,
    siteUrl: String(env.OPENLIB_SITE_URL || "https://www.openlib.online").trim().replace(/\/+$/, ""),
    docsUrl,
    docsHost,
    docsRedirectEnabled,
    allowedOrigins: parseOrigins(env.OPENLIB_ALLOWED_ORIGINS),
    adsEnabled: String(env.OPENLIB_ADS_ENABLED || "").trim().toLowerCase() === "true",
    githubOAuthEnabled: String(env.OPENLIB_GITHUB_OAUTH_ENABLED || "").trim().toLowerCase() === "true",
    supabaseUrl,
    supabaseAnonKey,
    serviceRoleKey,
    r2: {
      accountId: String(env.R2_ACCOUNT_ID || "").trim(),
      accessKeyId: String(env.R2_ACCESS_KEY_ID || "").trim(),
      secretAccessKey: String(env.R2_SECRET_ACCESS_KEY || "").trim(),
      bucket: String(env.R2_BUCKET || "openlib-media").trim(),
      publicBaseUrl: String(env.R2_PUBLIC_BASE_URL || "").trim().replace(/\/+$/, "")
    }
  };
}

/**
 * Validate required runtime fields without exposing secret values in error messages.
 */
function validateConfig(config, { requireAnonKey = true, requireServiceRole = false, requireR2 = false } = {}) {
  if (!config?.supabaseUrl || !/^https:\/\/[a-z0-9.-]+$/i.test(config.supabaseUrl)) {
    throw new Error("Missing or invalid SUPABASE_URL (must be an https:// URL)");
  }
  if (requireAnonKey && !config.supabaseAnonKey) {
    throw new Error("Missing SUPABASE_ANON_KEY (or NEXT_PUBLIC_SUPABASE_ANON_KEY)");
  }
  if (requireServiceRole && !config.serviceRoleKey) {
    throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY for server-privileged client");
  }
  if (requireR2) {
    const missing = ["accountId", "accessKeyId", "secretAccessKey", "bucket"]
      .filter((k) => !config.r2?.[k]);
    if (missing.length > 0) {
      throw new Error(`Missing Cloudflare R2 configuration keys: ${missing.join(", ")}`);
    }
  }
  return true;
}

/**
 * Return strictly public configuration safe to expose to browser clients.
 */
function getPublicConfig(config) {
  return {
    supabaseUrl: config.supabaseUrl,
    supabaseAnonKey: config.supabaseAnonKey,
    authBackend: config.authBackend,
    siteUrl: config.siteUrl,
    githubOAuthEnabled: Boolean(config.githubOAuthEnabled)
  };
}

module.exports = {
  loadDotEnvFile,
  loadConfig,
  validateConfig,
  getPublicConfig
};
