const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { getPublicConfig, validateConfig } = require("./config");
const { HttpError, createAuthService } = require("./auth-service");
const { createAppsService } = require("./apps-service");
const { createSocialService } = require("./social-service");
const { createModerationService } = require("./moderation-service");
const { createMediaService } = require("./media-service");
const { createOrgsService } = require("./orgs-service");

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

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const raw = Buffer.from(JSON.stringify(payload), "utf8");
  const encoding = raw.length >= 1024 ? negotiateEncoding(res._acceptEncoding) : null;
  const body = encoding ? compressBuffer(raw, encoding, false) : raw;
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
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
  res.end(body);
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

function resolvePublicFile(publicDir, rawPathname) {
  let pathname;
  try {
    pathname = decodeURIComponent(rawPathname);
  } catch (_) {
    return { status: 400 };
  }

  // Reject dotfiles and path traversal segments explicitly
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

  // SPA fallback for client routes without a file extension
  if (!path.extname(relPath)) {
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

function serveFile(req, res, filePath, cacheControl = "no-cache") {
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
    "X-Content-Type-Options": "nosniff"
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

/**
 * Create the Node.js 22 HTTP application server for OpenLib.
 */
function createApp({
  config,
  publicDir = path.resolve(__dirname, "..", "public"),
  vendorBundlePath = path.resolve(__dirname, "..", "node_modules", "@supabase", "supabase-js", "dist", "umd", "supabase.js"),
  authService = createAuthService(),
  appsService = null,
  socialService = null,
  moderationService = null,
  mediaService = null,
  orgsService = null
} = {}) {
  const resolvedAppsService = appsService || createAppsService({ authService });
  const resolvedSocialService = socialService || createSocialService({ authService });
  const resolvedModerationService = moderationService || createModerationService({ authService });
  const resolvedMediaService = mediaService || createMediaService({ authService });
  const resolvedOrgsService = orgsService || createOrgsService({ authService });
  return http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://localhost");
    const pathname = reqUrl.pathname;
    res._acceptEncoding = String(req.headers["accept-encoding"] || "");
    res._reqMethod = req.method;

    try {
      if (pathname === "/health" && req.method === "GET") {
        return sendJson(res, 200, {
          ok: true,
          service: "openlib-backend",
          authBackend: config.authBackend,
          supabaseUrlConfigured: Boolean(config.supabaseUrl),
          supabaseAnonKeyConfigured: Boolean(config.supabaseAnonKey),
          timestamp: new Date().toISOString()
        });
      }

      if (pathname === "/api/public-config" && req.method === "GET") {
        try {
          validateConfig(config, { requireAnonKey: true });
          return sendJson(res, 200, getPublicConfig(config));
        } catch (err) {
          return sendJson(res, 503, { error: err.message });
        }
      }

      if (pathname === "/api/auth/session" && req.method === "GET") {
        const sessionPayload = await authService.getAuthenticatedSession(req, config);
        return sendJson(res, 200, sessionPayload);
      }

      if (pathname === "/api/auth/resolve-uid" && req.method === "GET") {
        const uid = reqUrl.searchParams.get("uid");
        const resolved = await authService.resolveUidProfile(req, config, uid);
        return sendJson(res, 200, resolved);
      }

      if (pathname === "/api/auth/admin/check" && req.method === "GET") {
        const requireSiteAdmin = reqUrl.searchParams.get("scope") === "site";
        const authz = await authService.checkAdminAuthorization(req, config, { requireSiteAdmin });
        return sendJson(res, 200, authz);
      }

      if (pathname === "/api/auth/admin/users" && req.method === "GET") {
        const users = await authService.listAdminUsers(req, config);
        return sendJson(res, 200, { users });
      }

      if (pathname === "/api/auth/profile" && req.method === "POST") {
        const body = await readJsonBody(req);
        const result = await authService.updateOwnProfile(req, config, body);
        return sendJson(res, 200, result);
      }

      // ── Stage D: Applications & App Versions APIs ─────────────────────────────
      if (pathname === "/api/apps" && req.method === "GET") {
        const result = await resolvedAppsService.listApps(req, config, reqUrl.searchParams);
        return sendJson(res, 200, result);
      }

      if (pathname === "/api/apps" && req.method === "POST") {
        const body = await readJsonBody(req);
        const result = await resolvedAppsService.createApp(req, config, body);
        return sendJson(res, 201, result);
      }

      const appRestoreMatch = pathname.match(/^\/api\/apps\/([^/]+)\/versions\/([^/]+)\/restore$/);
      if (appRestoreMatch && req.method === "POST") {
        const result = await resolvedAppsService.restoreVersion(
          req,
          config,
          decodeURIComponent(appRestoreMatch[1]),
          decodeURIComponent(appRestoreMatch[2])
        );
        return sendJson(res, 200, result);
      }

      const appVersionItemMatch = pathname.match(/^\/api\/apps\/([^/]+)\/versions\/([^/]+)$/);
      if (appVersionItemMatch && req.method === "PATCH") {
        const body = await readJsonBody(req);
        const result = await resolvedAppsService.updateVersionMetadata(
          req,
          config,
          decodeURIComponent(appVersionItemMatch[1]),
          decodeURIComponent(appVersionItemMatch[2]),
          body
        );
        return sendJson(res, 200, result);
      }

      const appVersionsMatch = pathname.match(/^\/api\/apps\/([^/]+)\/versions$/);
      if (appVersionsMatch) {
        const appId = decodeURIComponent(appVersionsMatch[1]);
        if (req.method === "GET") {
          const result = await resolvedAppsService.listAppVersions(req, config, appId);
          return sendJson(res, 200, result);
        }
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          const result = await resolvedAppsService.createVersion(req, config, appId, body);
          return sendJson(res, 201, result);
        }
      }

      const appTransferMatch = pathname.match(/^\/api\/apps\/([^/]+)\/transfer-ownership$/);
      if (appTransferMatch && req.method === "POST") {
        const body = await readJsonBody(req);
        const result = await resolvedAppsService.transferAppOwnership(req, config, decodeURIComponent(appTransferMatch[1]), body);
        return sendJson(res, 200, result);
      }

      const appItemMatch = pathname.match(/^\/api\/apps\/([^/]+)$/);
      if (appItemMatch) {
        const appId = decodeURIComponent(appItemMatch[1]);
        if (req.method === "GET") {
          const includeVersions = reqUrl.searchParams.get("includeVersions") === "true";
          const result = await resolvedAppsService.getAppById(req, config, appId, { includeVersions });
          return sendJson(res, 200, result);
        }
        if (req.method === "PATCH") {
          const body = await readJsonBody(req);
          const result = await resolvedAppsService.updateApp(req, config, appId, body);
          return sendJson(res, 200, result);
        }
        if (req.method === "DELETE") {
          const result = await resolvedAppsService.deleteApp(req, config, appId);
          return sendJson(res, 200, result);
        }
      }

      // ── Stage E: Reviews, Comments, Votes, Bookmarks & Follows APIs ───────────
      const appReviewsMineMatch = pathname.match(/^\/api\/apps\/([^/]+)\/reviews\/mine$/);
      if (appReviewsMineMatch && req.method === "GET") {
        const result = await resolvedSocialService.getUserReviewForApp(
          req,
          config,
          decodeURIComponent(appReviewsMineMatch[1])
        );
        return sendJson(res, 200, result);
      }

      const appReviewsMatch = pathname.match(/^\/api\/apps\/([^/]+)\/reviews$/);
      if (appReviewsMatch) {
        const appId = decodeURIComponent(appReviewsMatch[1]);
        if (req.method === "GET") {
          const sortBy = reqUrl.searchParams.get("sortBy") || "latest";
          const result = await resolvedSocialService.listAppReviews(req, config, appId, sortBy);
          return sendJson(res, 200, result);
        }
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          const result = await resolvedSocialService.createAppReview(req, config, appId, body);
          return sendJson(res, 201, result);
        }
      }

      const reviewModerateMatch = pathname.match(/^\/api\/reviews\/([^/]+)\/moderate$/);
      if (reviewModerateMatch && req.method === "POST") {
        const body = await readJsonBody(req);
        const result = await resolvedSocialService.deleteOrModerateReview(
          req,
          config,
          decodeURIComponent(reviewModerateMatch[1]),
          { moderate: true, reason: body?.reason || "" }
        );
        return sendJson(res, 200, result);
      }

      const reviewVoteMatch = pathname.match(/^\/api\/reviews\/([^/]+)\/vote$/);
      if (reviewVoteMatch) {
        const reviewId = decodeURIComponent(reviewVoteMatch[1]);
        if (req.method === "GET") {
          const result = await resolvedSocialService.getUserReviewVote(req, config, reviewId);
          return sendJson(res, 200, result);
        }
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          const result = await resolvedSocialService.toggleReviewVote(req, config, reviewId, body);
          return sendJson(res, 200, result);
        }
      }

      const reviewItemMatch = pathname.match(/^\/api\/reviews\/([^/]+)$/);
      if (reviewItemMatch) {
        const reviewId = decodeURIComponent(reviewItemMatch[1]);
        if (req.method === "PATCH") {
          const body = await readJsonBody(req);
          const result = await resolvedSocialService.updateAppReview(req, config, reviewId, body);
          return sendJson(res, 200, result);
        }
        if (req.method === "DELETE") {
          const result = await resolvedSocialService.deleteOrModerateReview(req, config, reviewId, {
            moderate: false
          });
          return sendJson(res, 200, result);
        }
      }

      const appVoteMatch = pathname.match(/^\/api\/apps\/([^/]+)\/vote$/);
      if (appVoteMatch) {
        const appId = decodeURIComponent(appVoteMatch[1]);
        if (req.method === "GET") {
          const result = await resolvedSocialService.getUserAppVote(req, config, appId);
          return sendJson(res, 200, result);
        }
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          const result = await resolvedSocialService.toggleAppVote(req, config, appId, body);
          return sendJson(res, 200, result);
        }
      }

      const appBookmarkMatch = pathname.match(/^\/api\/apps\/([^/]+)\/bookmark$/);
      if (appBookmarkMatch) {
        const appId = decodeURIComponent(appBookmarkMatch[1]);
        if (req.method === "GET") {
          const result = await resolvedSocialService.getBookmarkStatus(req, config, appId);
          return sendJson(res, 200, result);
        }
        if (req.method === "POST") {
          const result = await resolvedSocialService.toggleBookmark(req, config, appId);
          return sendJson(res, 200, result);
        }
      }

      if (pathname === "/api/bookmarks" && req.method === "GET") {
        const result = await resolvedSocialService.listBookmarks(req, config);
        return sendJson(res, 200, result);
      }

      const userFollowMatch = pathname.match(/^\/api\/users\/([^/]+)\/follow$/);
      if (userFollowMatch) {
        const targetUid = decodeURIComponent(userFollowMatch[1]);
        if (req.method === "GET") {
          const result = await resolvedSocialService.getFollowStatus(req, config, targetUid);
          return sendJson(res, 200, result);
        }
        if (req.method === "POST") {
          const result = await resolvedSocialService.followUser(req, config, targetUid);
          return sendJson(res, 200, result);
        }
        if (req.method === "DELETE") {
          const result = await resolvedSocialService.unfollowUser(req, config, targetUid);
          return sendJson(res, 200, result);
        }
      }

      const editCommentsMatch = pathname.match(/^\/api\/edit-requests\/([^/]+)\/comments$/);
      if (editCommentsMatch) {
        const editRequestId = decodeURIComponent(editCommentsMatch[1]);
        if (req.method === "GET") {
          const result = await resolvedSocialService.listComments(req, config, { editRequestId });
          return sendJson(res, 200, result);
        }
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          const result = await resolvedSocialService.addComment(req, config, {
            editRequestId,
            text: body?.text,
            type: body?.type
          });
          return sendJson(res, 201, result);
        }
      }

      const subCommentsMatch = pathname.match(/^\/api\/submissions\/([^/]+)\/comments$/);
      if (subCommentsMatch) {
        const submissionId = decodeURIComponent(subCommentsMatch[1]);
        if (req.method === "GET") {
          const result = await resolvedSocialService.listComments(req, config, { submissionId });
          return sendJson(res, 200, result);
        }
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          const result = await resolvedSocialService.addComment(req, config, {
            submissionId,
            text: body?.text,
            type: body?.type
          });
          return sendJson(res, 201, result);
        }
      }

      const commentItemMatch = pathname.match(/^\/api\/comments\/([^/]+)$/);
      if (commentItemMatch) {
        const commentId = decodeURIComponent(commentItemMatch[1]);
        if (req.method === "PATCH") {
          const body = await readJsonBody(req);
          const result = await resolvedSocialService.moderateComment(req, config, commentId, {
            action: "edit",
            text: body?.text
          });
          return sendJson(res, 200, result);
        }
        if (req.method === "DELETE") {
          const result = await resolvedSocialService.moderateComment(req, config, commentId, {
            action: "delete"
          });
          return sendJson(res, 200, result);
        }
      }

      // ── Stage F: Submissions, Edit Requests, Reports & Moderation APIs ──────
      if (pathname === "/api/submissions") {
        if (req.method === "GET") {
          const result = await resolvedModerationService.listSubmissions(req, config, reqUrl.searchParams);
          return sendJson(res, 200, result);
        }
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          const result = await resolvedModerationService.createSubmission(req, config, body);
          return sendJson(res, 201, result);
        }
      }

      const userSubmissionsMatch = pathname.match(/^\/api\/users\/([^/]+)\/submissions$/);
      if (userSubmissionsMatch && req.method === "GET") {
        const result = await resolvedModerationService.listUserSubmissions(
          req,
          config,
          decodeURIComponent(userSubmissionsMatch[1])
        );
        return sendJson(res, 200, result);
      }

      const subActionMatch = pathname.match(/^\/api\/submissions\/([^/]+)\/(approve|reject|request-changes)$/);
      if (subActionMatch && req.method === "POST") {
        const subId = decodeURIComponent(subActionMatch[1]);
        const action = subActionMatch[2];
        const body = await readJsonBody(req);
        if (action === "approve") {
          return sendJson(res, 200, await resolvedModerationService.approveSubmission(req, config, subId));
        }
        if (action === "reject") {
          return sendJson(res, 200, await resolvedModerationService.rejectSubmission(req, config, subId, body));
        }
        return sendJson(res, 200, await resolvedModerationService.requestChangesOnSubmission(req, config, subId, body));
      }

      const subItemMatch = pathname.match(/^\/api\/submissions\/([^/]+)$/);
      if (subItemMatch) {
        const subId = decodeURIComponent(subItemMatch[1]);
        if (req.method === "GET") {
          return sendJson(res, 200, await resolvedModerationService.getSubmission(req, config, subId));
        }
        if (req.method === "PATCH") {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await resolvedModerationService.updateSubmission(req, config, subId, body));
        }
        if (req.method === "DELETE") {
          return sendJson(res, 200, await resolvedModerationService.deleteSubmission(req, config, subId));
        }
      }

      if (pathname === "/api/edit-requests") {
        if (req.method === "GET") {
          const result = await resolvedModerationService.listEditRequests(req, config, {
            appId: reqUrl.searchParams.get("appId") || "",
            status: reqUrl.searchParams.get("status") || "",
            userId: reqUrl.searchParams.get("userId") || "",
            limit: reqUrl.searchParams.get("limit") || 100
          });
          return sendJson(res, 200, result);
        }
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          return sendJson(res, 201, await resolvedModerationService.createEditRequest(req, config, body));
        }
      }

      const appEditRequestsMatch = pathname.match(/^\/api\/apps\/([^/]+)\/edit-requests$/);
      if (appEditRequestsMatch && req.method === "GET") {
        const result = await resolvedModerationService.listEditRequests(req, config, {
          appId: decodeURIComponent(appEditRequestsMatch[1])
        });
        return sendJson(res, 200, result);
      }

      const userEditRequestsMatch = pathname.match(/^\/api\/users\/([^/]+)\/edit-requests$/);
      if (userEditRequestsMatch && req.method === "GET") {
        const result = await resolvedModerationService.listEditRequests(req, config, {
          userId: decodeURIComponent(userEditRequestsMatch[1])
        });
        return sendJson(res, 200, result);
      }

      const erActionMatch = pathname.match(/^\/api\/edit-requests\/([^/]+)\/(approve|merge|reject)$/);
      if (erActionMatch && req.method === "POST") {
        const erId = decodeURIComponent(erActionMatch[1]);
        const action = erActionMatch[2];
        const body = await readJsonBody(req);
        if (action === "approve") {
          return sendJson(res, 200, await resolvedModerationService.approveEditRequest(req, config, erId));
        }
        if (action === "merge") {
          return sendJson(res, 200, await resolvedModerationService.mergeEditRequest(req, config, erId));
        }
        return sendJson(res, 200, await resolvedModerationService.rejectEditRequest(req, config, erId, body));
      }

      const erItemMatch = pathname.match(/^\/api\/edit-requests\/([^/]+)$/);
      if (erItemMatch && req.method === "GET") {
        return sendJson(res, 200, await resolvedModerationService.getEditRequest(req, config, decodeURIComponent(erItemMatch[1])));
      }

      if (pathname === "/api/reports/stats" && req.method === "GET") {
        return sendJson(res, 200, await resolvedModerationService.getReportStats(req, config));
      }

      if (pathname === "/api/reports") {
        if (req.method === "GET") {
          return sendJson(res, 200, await resolvedModerationService.listReports(req, config, reqUrl.searchParams));
        }
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          return sendJson(res, 201, await resolvedModerationService.createReport(req, config, body));
        }
      }

      const reportActionMatch = pathname.match(/^\/api\/reports\/([^/]+)\/(resolve|dismiss)$/);
      if (reportActionMatch && req.method === "POST") {
        const reportId = decodeURIComponent(reportActionMatch[1]);
        const status = reportActionMatch[2] === "resolve" ? "resolved" : "rejected";
        const body = await readJsonBody(req);
        return sendJson(res, 200, await resolvedModerationService.updateReportStatus(req, config, reportId, {
          status,
          notes: body?.notes || body?.adminNotes || ""
        }));
      }

      const reportItemMatch = pathname.match(/^\/api\/reports\/([^/]+)$/);
      if (reportItemMatch) {
        const reportId = decodeURIComponent(reportItemMatch[1]);
        if (req.method === "GET") {
          return sendJson(res, 200, await resolvedModerationService.getReport(req, config, reportId));
        }
        if (req.method === "PATCH") {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await resolvedModerationService.updateReportStatus(req, config, reportId, body));
        }
        if (req.method === "DELETE") {
          return sendJson(res, 200, await resolvedModerationService.deleteReport(req, config, reportId));
        }
      }

      const appModerationMatch = pathname.match(/^\/api\/apps\/([^/]+)\/moderation$/);
      if (appModerationMatch && req.method === "POST") {
        const body = await readJsonBody(req);
        return sendJson(
          res,
          200,
          await resolvedModerationService.setAppModerationStatus(req, config, decodeURIComponent(appModerationMatch[1]), body)
        );
      }

      if (pathname === "/api/moderation/restore-expired" && req.method === "POST") {
        return sendJson(res, 200, await resolvedModerationService.restoreExpiredSuspensions(req, config));
      }

      if (pathname === "/api/moderation/logs") {
        if (req.method === "GET") {
          return sendJson(res, 200, await resolvedModerationService.listModerationLogs(req, config, reqUrl.searchParams));
        }
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          return sendJson(res, 201, await resolvedModerationService.createModerationLog(req, config, body));
        }
      }

      if (pathname === "/api/reputation/events" && req.method === "GET") {
        return sendJson(res, 200, await resolvedModerationService.listReputationEvents(req, config, reqUrl.searchParams));
      }

      if (pathname === "/api/admin/role-changes" && req.method === "GET") {
        return sendJson(res, 200, await resolvedModerationService.listRoleChangeLogs(req, config, reqUrl.searchParams));
      }

      const adminUserRoleMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/role$/);
      if (adminUserRoleMatch && req.method === "POST") {
        const body = await readJsonBody(req);
        return sendJson(
          res,
          200,
          await resolvedModerationService.updateUserRole(req, config, decodeURIComponent(adminUserRoleMatch[1]), body)
        );
      }

      const adminUserFlagMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/(verify|team-account)$/);
      if (adminUserFlagMatch && req.method === "POST") {
        const uid = decodeURIComponent(adminUserFlagMatch[1]);
        const body = await readJsonBody(req);
        const isVerify = adminUserFlagMatch[2] === "verify";
        return sendJson(
          res,
          200,
          await resolvedModerationService.setUserFlag(req, config, uid, {
            field: isVerify ? "verified" : "team_account",
            value: isVerify ? body?.verified : body?.teamAccount
          })
        );
      }

      if (pathname === "/api/admin/team/stats" && req.method === "GET") {
        return sendJson(res, 200, await resolvedModerationService.getTeamStats(req, config));
      }

      if (pathname === "/api/admin/team" && req.method === "GET") {
        return sendJson(res, 200, await resolvedModerationService.listTeamMembers(req, config));
      }

      const teamPermsMatch = pathname.match(/^\/api\/admin\/team\/([^/]+)\/permissions$/);
      if (teamPermsMatch) {
        const uid = decodeURIComponent(teamPermsMatch[1]);
        if (req.method === "GET") {
          return sendJson(res, 200, await resolvedModerationService.getTeamMemberPermissions(req, config, uid));
        }
        if (req.method === "PATCH") {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await resolvedModerationService.updateTeamMemberPermissions(req, config, uid, body));
        }
      }

      const teamMemberMatch = pathname.match(/^\/api\/admin\/team\/([^/]+)$/);
      if (teamMemberMatch) {
        const uid = decodeURIComponent(teamMemberMatch[1]);
        if (req.method === "POST") {
          return sendJson(res, 200, await resolvedModerationService.addTeamMember(req, config, uid));
        }
        if (req.method === "DELETE") {
          return sendJson(res, 200, await resolvedModerationService.removeTeamMember(req, config, uid));
        }
      }

      if (pathname === "/api/openlib-config") {
        if (req.method === "GET") {
          return sendJson(res, 200, await resolvedModerationService.getOpenLibConfig(req, config));
        }
        if (req.method === "PATCH") {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await resolvedModerationService.updateOpenLibConfig(req, config, body));
        }
      }

      if (pathname === "/api/role-applications") {
        if (req.method === "GET") {
          return sendJson(res, 200, await resolvedModerationService.listRoleApplications(req, config, reqUrl.searchParams));
        }
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          return sendJson(res, 201, await resolvedModerationService.submitRoleApplication(req, config, body));
        }
      }

      const roleAppActionMatch = pathname.match(/^\/api\/role-applications\/([^/]+)\/(approve|reject)$/);
      if (roleAppActionMatch && req.method === "POST") {
        const body = await readJsonBody(req);
        return sendJson(
          res,
          200,
          await resolvedModerationService.reviewRoleApplication(req, config, decodeURIComponent(roleAppActionMatch[1]), {
            approve: roleAppActionMatch[2] === "approve",
            notes: body?.notes || body?.reason || ""
          })
        );
      }

      if (pathname === "/api/ownership-claims") {
        if (req.method === "GET") {
          return sendJson(res, 200, await resolvedModerationService.listOwnershipClaims(req, config, reqUrl.searchParams));
        }
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          return sendJson(res, 201, await resolvedModerationService.submitOwnershipClaim(req, config, body));
        }
      }

      const claimActionMatch = pathname.match(/^\/api\/ownership-claims\/([^/]+)\/(approve|reject)$/);
      if (claimActionMatch && req.method === "POST") {
        const body = await readJsonBody(req);
        return sendJson(
          res,
          200,
          await resolvedModerationService.reviewOwnershipClaim(req, config, decodeURIComponent(claimActionMatch[1]), {
            approve: claimActionMatch[2] === "approve",
            notes: body?.notes || body?.reason || ""
          })
        );
      }

      // ── Stage G: Cloudflare R2 Media Storage & Sharp Optimization APIs ───────
      if (pathname === "/api/media/upload" && req.method === "POST") {
        const payload = await parseMediaUploadPayload(req, reqUrl);
        const result = await resolvedMediaService.uploadMedia(req, config, payload);
        return sendJson(res, 201, result);
      }

      if (pathname === "/api/media/resolve" && req.method === "GET") {
        const result = await resolvedMediaService.resolveLegacyUrl(req, config, {
          url: reqUrl.searchParams.get("url") || "",
          legacyPath: reqUrl.searchParams.get("legacyPath") || ""
        });
        return sendJson(res, 200, result);
      }

      if (pathname === "/api/media/quarantine" && req.method === "GET") {
        return sendJson(res, 200, await resolvedMediaService.listQuarantined(req, config));
      }

      const mediaFileMatch = pathname.match(/^\/api\/media\/file\/(.+)$/);
      if (mediaFileMatch && (req.method === "GET" || req.method === "HEAD")) {
        const obj = await resolvedMediaService.getR2File(config, mediaFileMatch[1]);
        const headers = {
          "Content-Type": obj.contentType,
          "Content-Length": String(obj.body.length),
          "Cache-Control": obj.cacheControl || "public, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff"
        };
        if (String(obj.contentType).toLowerCase().includes("svg")) {
          headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
        }
        res.writeHead(200, headers);
        if (req.method === "HEAD") return res.end();
        return res.end(obj.body);
      }

      if (pathname === "/api/media" && req.method === "GET") {
        return sendJson(res, 200, await resolvedMediaService.listMedia(req, config, reqUrl.searchParams));
      }

      const mediaItemMatch = pathname.match(/^\/api\/media\/([^/]+)$/);
      if (mediaItemMatch) {
        const mediaId = decodeURIComponent(mediaItemMatch[1]);
        if (req.method === "GET") {
          return sendJson(res, 200, await resolvedMediaService.getMediaById(req, config, mediaId));
        }
        if (req.method === "PUT") {
          const payload = await parseMediaUploadPayload(req, reqUrl);
          return sendJson(res, 200, await resolvedMediaService.replaceMedia(req, config, mediaId, payload));
        }
        if (req.method === "DELETE") {
          const force = reqUrl.searchParams.get("force") === "true";
          return sendJson(res, 200, await resolvedMediaService.deleteMedia(req, config, mediaId, { force }));
        }
      }

      // ── Stage H Parity: Telemetry, Taxonomy & Organizations APIs ─────────────
      const appTelemetryMatch = pathname.match(/^\/api\/apps\/([^/]+)\/(views|downloads|opens)$/);
      if (appTelemetryMatch && req.method === "POST") {
        const appId = decodeURIComponent(appTelemetryMatch[1]);
        const kind = appTelemetryMatch[2];
        if (kind === "views") return sendJson(res, 200, await resolvedAppsService.trackAppView(req, config, appId));
        if (kind === "downloads") return sendJson(res, 200, await resolvedAppsService.trackAppDownload(req, config, appId));
        return sendJson(res, 200, await resolvedAppsService.trackAppOpen(req, config, appId));
      }

      const weeklyDownloadsMatch = pathname.match(/^\/api\/apps\/([^/]+)\/downloads\/weekly$/);
      if (weeklyDownloadsMatch && req.method === "GET") {
        return sendJson(
          res,
          200,
          await resolvedAppsService.getWeeklyDownloads(req, config, decodeURIComponent(weeklyDownloadsMatch[1]))
        );
      }

      if (pathname === "/api/activity" && req.method === "POST") {
        const body = await readJsonBody(req);
        return sendJson(res, 200, await resolvedAppsService.trackUserActivity(req, config, body));
      }

      if (pathname === "/api/taxonomy") {
        if (req.method === "GET") return sendJson(res, 200, await resolvedOrgsService.getTaxonomy(req, config));
        if (req.method === "PATCH") {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await resolvedOrgsService.updateTaxonomy(req, config, body));
        }
      }

      if (pathname === "/api/organizations") {
        if (req.method === "GET") {
          return sendJson(res, 200, await resolvedOrgsService.listOrganizations(req, config, reqUrl.searchParams));
        }
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          return sendJson(res, 201, await resolvedOrgsService.createOrganization(req, config, body));
        }
      }

      const orgTransferMatch = pathname.match(/^\/api\/organizations\/([^/]+)\/transfer$/);
      if (orgTransferMatch && req.method === "POST") {
        const body = await readJsonBody(req);
        return sendJson(res, 200, await resolvedOrgsService.transferOrganization(req, config, decodeURIComponent(orgTransferMatch[1]), body));
      }

      const orgMemberDelMatch = pathname.match(/^\/api\/organizations\/([^/]+)\/members\/([^/]+)$/);
      if (orgMemberDelMatch && req.method === "DELETE") {
        return sendJson(
          res,
          200,
          await resolvedOrgsService.removeOrganizationMember(
            req,
            config,
            decodeURIComponent(orgMemberDelMatch[1]),
            decodeURIComponent(orgMemberDelMatch[2])
          )
        );
      }

      const orgMembersMatch = pathname.match(/^\/api\/organizations\/([^/]+)\/members$/);
      if (orgMembersMatch && req.method === "POST") {
        const body = await readJsonBody(req);
        return sendJson(res, 201, await resolvedOrgsService.addOrganizationMember(req, config, decodeURIComponent(orgMembersMatch[1]), body));
      }

      const orgItemMatch = pathname.match(/^\/api\/organizations\/([^/]+)$/);
      if (orgItemMatch) {
        const orgId = decodeURIComponent(orgItemMatch[1]);
        if (req.method === "GET") return sendJson(res, 200, await resolvedOrgsService.getOrganization(req, config, orgId));
        if (req.method === "PATCH") {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await resolvedOrgsService.updateOrganization(req, config, orgId, body));
        }
      }

      if (req.method !== "GET" && req.method !== "HEAD") {
        return sendJson(res, 405, { error: "Method Not Allowed" });
      }

      if (pathname === "/vendor/supabase.js") {
        if (!fs.existsSync(vendorBundlePath)) {
          return sendJson(res, 404, { error: "Supabase browser bundle not installed" });
        }
        return serveFile(req, res, vendorBundlePath, "public, max-age=86400");
      }

      const resolved = resolvePublicFile(publicDir, pathname);
      if (resolved.status !== 200) {
        return sendJson(res, resolved.status, {
          error: resolved.status === 403 ? "Forbidden" : resolved.status === 400 ? "Bad Request" : "Not Found"
        });
      }

      const resolvedExt = path.extname(resolved.filePath).toLowerCase();
      return serveFile(req, res, resolved.filePath, resolveStaticCacheControl(pathname, reqUrl.searchParams, resolvedExt));
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status >= 500) {
        console.error("[openlib-backend] Request error:", pathname, err.message);
      }
      const extraHeaders = err?.retryAfterSec ? { "Retry-After": String(err.retryAfterSec) } : {};
      return sendJson(res, status, { error: err.message || "Internal Server Error" }, extraHeaders);
    }
  });
}

module.exports = {
  createApp,
  resolvePublicFile
};
