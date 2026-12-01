const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { HttpError } = require("../auth-service");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".woff2": "font/woff2"
};

const COMPRESSIBLE_EXTS = new Set([
  ".html",
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".svg",
  ".txt",
  ".xml",
  ".webmanifest"
]);

const STATIC_COMPRESSION_CACHE = new Map();
const MAX_COMPRESSION_CACHE_ENTRIES = 256;

function buildSecurityHeaders(config = {}) {
  let supabaseOrigin = "";
  try {
    if (config?.supabaseUrl) supabaseOrigin = new URL(config.supabaseUrl).origin;
  } catch (_) {}

  let r2Origin = "";
  try {
    if (config?.r2?.publicBaseUrl) r2Origin = new URL(config.r2.publicBaseUrl).origin;
  } catch (_) {}

  const connectSources = [
    "'self'",
    supabaseOrigin,
    r2Origin,
    "https://*.supabase.co",
    "https://api.github.com",
    "https://github.com",
    "https://www.google-analytics.com",
    "https://*.google-analytics.com",
    "https://*.analytics.google.com",
    "https://www.googletagmanager.com"
  ].filter(Boolean);

  const csp = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self'",
    `connect-src ${[...new Set(connectSources)].join(" ")}`,
    "frame-src https://www.youtube.com https://youtube.com https://*.youtube.com https://www.youtube-nocookie.com",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'"
  ].join("; ");

  return {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": csp
  };
}

function negotiateEncoding(acceptEncoding = "") {
  const header = String(acceptEncoding || "").toLowerCase();
  if (header.includes("br")) return "br";
  if (header.includes("gzip")) return "gzip";
  return null;
}

function compressBuffer(rawBuf, encoding, isStaticAsset = false) {
  if (encoding === "br") {
    return zlib.brotliCompressSync(rawBuf, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: isStaticAsset ? 5 : 4,
        [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT
      }
    });
  }
  if (encoding === "gzip") {
    return zlib.gzipSync(rawBuf, { level: isStaticAsset ? 6 : 4 });
  }
  return rawBuf;
}

function sendCompressedBody(res, statusCode, contentType, payload, extraHeaders = {}, isStaticAsset = false) {
  const raw = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload ?? ""), "utf8");
  const encoding = raw.length >= 512 ? negotiateEncoding(res._acceptEncoding) : null;
  const body = encoding ? compressBuffer(raw, encoding, isStaticAsset) : raw;
  const headers = {
    "Content-Type": contentType,
    "Vary": "Accept-Encoding",
    "X-Content-Type-Options": "nosniff",
    "Content-Length": String(body.length),
    ...extraHeaders
  };
  if (encoding) {
    headers["Content-Encoding"] = encoding;
  }
  res.writeHead(statusCode, headers);
  if (res._reqMethod === "HEAD") return res.end();
  return res.end(body);
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  return sendCompressedBody(
    res,
    statusCode,
    "application/json; charset=utf-8",
    JSON.stringify(payload),
    {
      "Cache-Control": "no-store",
      ...extraHeaders
    }
  );
}

function sendHtml(res, statusCode, html, extraHeaders = {}, config = {}) {
  const securityHeaders = buildSecurityHeaders(config);
  return sendCompressedBody(
    res,
    statusCode,
    "text/html; charset=utf-8",
    html,
    {
      ...securityHeaders,
      "Cache-Control": "no-cache",
      ...extraHeaders
    }
  );
}

function sendText(res, statusCode, text, extraHeaders = {}) {
  return sendCompressedBody(
    res,
    statusCode,
    "text/plain; charset=utf-8",
    text,
    extraHeaders
  );
}

function sendXml(res, statusCode, xml, extraHeaders = {}) {
  return sendCompressedBody(
    res,
    statusCode,
    "application/xml; charset=utf-8",
    xml,
    extraHeaders
  );
}

function sendSvg(res, statusCode, svg, extraHeaders = {}) {
  return sendCompressedBody(
    res,
    statusCode,
    "image/svg+xml; charset=utf-8",
    svg,
    extraHeaders
  );
}

function sendRedirect(res, statusCode, location, extraHeaders = {}) {
  res.writeHead(statusCode, {
    Location: location,
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders
  });
  return res.end();
}

function readRawBody(req, maxBytes = 6 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new HttpError(413, "Upload payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", (err) => reject(err));
  });
}

function readJsonBody(req, maxBytes = 512 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new HttpError(413, "Request payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (_) {
        reject(new HttpError(400, "Invalid JSON request body"));
      }
    });
    req.on("error", (err) => reject(err));
  });
}

async function parseMediaUploadPayload(req, reqUrl) {
  const contentType = String(req.headers["content-type"] || "").toLowerCase();
  if (contentType.includes("application/json")) {
    const body = await readJsonBody(req, 8 * 1024 * 1024);
    const b64 = String(body.dataBase64 || "").trim();
    if (!b64) throw new HttpError(400, "dataBase64 is required for JSON upload");
    return {
      buffer: Buffer.from(b64, "base64"),
      filename: body.filename || "upload.png",
      declaredMime: body.mimeType || "",
      category: body.category || reqUrl.searchParams.get("category") || "app_logo",
      appId: body.appId || reqUrl.searchParams.get("appId") || null,
      appName: body.appName || reqUrl.searchParams.get("appName") || "",
      legacyFirebasePath: body.legacyFirebasePath || null,
      legacyDownloadUrl: body.legacyDownloadUrl || null
    };
  }

  const rawBuf = await readRawBody(req, 6 * 1024 * 1024);
  const headerName = req.headers["x-openlib-filename"];
  const filename = headerName
    ? decodeURIComponent(String(headerName))
    : (reqUrl.searchParams.get("filename") || "upload.bin");
  return {
    buffer: rawBuf,
    filename,
    declaredMime: contentType.split(";")[0].trim(),
    category: reqUrl.searchParams.get("category") || "app_logo",
    appId: reqUrl.searchParams.get("appId") || null,
    appName: reqUrl.searchParams.get("appName") || "",
    legacyFirebasePath: reqUrl.searchParams.get("legacyFirebasePath") || null,
    legacyDownloadUrl: reqUrl.searchParams.get("legacyDownloadUrl") || null
  };
}

function resolvePublicFile(publicDir, rawPathname, { spaFallback = true } = {}) {
  let pathname;
  try {
    pathname = decodeURIComponent(rawPathname);
  } catch (_) {
    return { status: 400 };
  }

  if (pathname.split("/").some((seg) => seg.startsWith("."))) {
    return { status: 403 };
  }

  const rootResolved = path.resolve(publicDir);
  const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const candidates = [path.resolve(rootResolved, relPath)];

  if (!path.extname(relPath)) {
    candidates.push(path.resolve(rootResolved, `${relPath}.html`));
    candidates.push(path.resolve(rootResolved, relPath, "index.html"));
  }

  for (const candidate of candidates) {
    if (candidate !== rootResolved && !candidate.startsWith(`${rootResolved}${path.sep}`)) {
      return { status: 403 };
    }
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return { status: 200, filePath: candidate };
    }
  }

  if (spaFallback && !path.extname(relPath)) {
    const spaPath = path.join(rootResolved, "index.html");
    if (fs.existsSync(spaPath)) {
      return { status: 200, filePath: spaPath };
    }
  }

  return { status: 404 };
}

function resolveStaticCacheControl(pathname, searchParams, ext) {
  if (
    pathname === "/" ||
    pathname === "/index.html" ||
    pathname === "/version.json" ||
    pathname === "/service-worker.js" ||
    ext === ".html"
  ) {
    return "no-cache";
  }
  if (
    searchParams?.has("v") ||
    pathname.startsWith("/assets/fonts/") ||
    pathname.startsWith("/assets/tabler-icons-")
  ) {
    return "public, max-age=31536000, immutable";
  }
  if (
    pathname.startsWith("/assets/") ||
    ext === ".ico" ||
    ext === ".png" ||
    ext === ".svg" ||
    ext === ".webp" ||
    ext === ".avif" ||
    ext === ".woff2"
  ) {
    return "public, max-age=604800";
  }
  return "no-cache";
}

function getCompressedStaticAsset(filePath, stat, ext, encoding) {
  const cacheKey = `${filePath}:${Math.floor(stat.mtimeMs)}:${stat.size}:${encoding || "raw"}`;
  const cached = STATIC_COMPRESSION_CACHE.get(cacheKey);
  if (cached) return cached;

  const rawBuf = fs.readFileSync(filePath);
  const body = encoding ? compressBuffer(rawBuf, encoding, true) : rawBuf;
  if (STATIC_COMPRESSION_CACHE.size >= MAX_COMPRESSION_CACHE_ENTRIES) {
    const oldestKey = STATIC_COMPRESSION_CACHE.keys().next().value;
    if (oldestKey) STATIC_COMPRESSION_CACHE.delete(oldestKey);
  }
  STATIC_COMPRESSION_CACHE.set(cacheKey, body);
  return body;
}

function serveFile(req, res, filePath, cacheControl = "no-cache", extraHeaders = {}) {
  const ext = path.extname(filePath).toLowerCase();
  const stat = fs.statSync(filePath);
  const etag = `"${Math.floor(stat.mtimeMs).toString(36)}-${stat.size.toString(36)}"`;
  const compressible = COMPRESSIBLE_EXTS.has(ext) && stat.size >= 512;
  const encoding = compressible ? negotiateEncoding(res._acceptEncoding) : null;

  const baseHeaders = {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control": cacheControl,
    "ETag": etag,
    "Vary": compressible ? "Accept-Encoding" : "Origin",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders
  };

  const ifNoneMatch = String(req?.headers?.["if-none-match"] || "");
  if (ifNoneMatch && ifNoneMatch === etag) {
    res.writeHead(304, baseHeaders);
    return res.end();
  }

  if (compressible && stat.size <= 2 * 1024 * 1024) {
    const body = getCompressedStaticAsset(filePath, stat, ext, encoding);
    const headers = {
      ...baseHeaders,
      "Content-Length": String(body.length)
    };
    if (encoding) {
      headers["Content-Encoding"] = encoding;
    }
    res.writeHead(200, headers);
    if (res._reqMethod === "HEAD") return res.end();
    return res.end(body);
  }

  res.writeHead(200, {
    ...baseHeaders,
    "Content-Length": String(stat.size)
  });
  if (res._reqMethod === "HEAD") return res.end();
  fs.createReadStream(filePath).pipe(res);
}

module.exports = {
  MIME_TYPES,
  buildSecurityHeaders,
  sendJson,
  sendHtml,
  sendText,
  sendXml,
  sendSvg,
  sendRedirect,
  readRawBody,
  readJsonBody,
  parseMediaUploadPayload,
  resolvePublicFile,
  resolveStaticCacheControl,
  serveFile
};
