const http = require("http");
const path = require("path");
const { HttpError, createAuthService } = require("./auth-service");
const { createAppsService } = require("./apps-service");
const { createSocialService } = require("./social-service");
const { createModerationService } = require("./moderation-service");
const { createMediaService } = require("./media-service");
const { createOrgsService } = require("./orgs-service");
const { createSeoService } = require("./services/seo-service");
const { createApiRouter } = require("./routes/api");
const { createPagesRouter } = require("./routes/pages");
const { sendJson, resolvePublicFile } = require("./shared/http");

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
  orgsService = null,
  seoService = null
} = {}) {
  const resolvedAppsService = appsService || createAppsService({ authService });
  const resolvedSocialService = socialService || createSocialService({ authService });
  const resolvedModerationService = moderationService || createModerationService({ authService });
  const resolvedMediaService = mediaService || createMediaService({ authService });
  const resolvedOrgsService = orgsService || createOrgsService({ authService });
  const resolvedSeoService = seoService || createSeoService({ appsService: resolvedAppsService });

  const handleApiRoute = createApiRouter({
    config,
    authService,
    appsService: resolvedAppsService,
    socialService: resolvedSocialService,
    moderationService: resolvedModerationService,
    mediaService: resolvedMediaService,
    orgsService: resolvedOrgsService,
    onCatalogMutation: () => resolvedSeoService.invalidateCache()
  });

  const handlePageOrAsset = createPagesRouter({
    config,
    publicDir,
    vendorBundlePath,
    seoService: resolvedSeoService
  });

  const docsHost = (config?.docsHost || "docs.openlib.online").toLowerCase();

  function isDocsSubdomain(req) {
    const rawHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase();
    const hostname = rawHost.split(":")[0];
    return Boolean(hostname && (hostname === docsHost || hostname.startsWith("docs.")));
  }

  return http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://localhost");
    const pathname = reqUrl.pathname;
    res._acceptEncoding = String(req.headers["accept-encoding"] || "");
    res._reqMethod = req.method;

    try {
      if (!isDocsSubdomain(req) || pathname === "/health") {
        const handledApi = await handleApiRoute(req, res, reqUrl, pathname);
        if (handledApi) return;
      }

      return await handlePageOrAsset(req, res, reqUrl, pathname);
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
