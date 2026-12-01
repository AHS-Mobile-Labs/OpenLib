const fs = require("fs");
const path = require("path");
const {
  BASE_URL,
  SEO_TOPIC_BY_SLUG,
  canonicalRedirectPath,
  robotsTxt,
  slugify
} = require("../shared/seo");
const { parseDiscoveryParams } = require("../shared/discovery");
const {
  sendJson,
  sendHtml,
  sendText,
  sendXml,
  sendSvg,
  sendRedirect,
  resolvePublicFile,
  resolveStaticCacheControl,
  serveFile
} = require("../shared/http");
const {
  renderHomePage,
  renderAppPage,
  renderCollectionPage,
  renderComparePage,
  renderRankingsPage,
  renderTrendingPage,
  renderRolesPage,
  renderTeamPage,
  renderPolicyPage,
  renderAppShellViewPage,
  renderNotFoundPage
} = require("../views/ssr-pages");
const { renderSsrPage } = require("../views/layout");

function createPagesRouter({ config, publicDir, vendorBundlePath, seoService }) {
  const siteUrl = config?.siteUrl || BASE_URL;

  function sendPageModel(res, model) {
    const html = renderSsrPage(publicDir, model, config);
    const headers = { "X-Rendered-By": "openlib-node-ssr" };
    if (model.noindex) {
      headers["X-Robots-Tag"] = "noindex, nofollow";
    }
    return sendHtml(res, model.statusCode || 200, html, headers, config);
  }

  return async function handlePageOrAsset(req, res, reqUrl, pathname) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return sendJson(res, 405, { error: "Method Not Allowed" });
    }

    if (pathname === "/vendor/supabase.js") {
      if (!fs.existsSync(vendorBundlePath)) {
        return sendJson(res, 404, { error: "Supabase browser bundle not installed" });
      }
      return serveFile(req, res, vendorBundlePath, "public, max-age=86400");
    }

    // 1. SEO & Utility Feeds
    if (pathname === "/robots.txt") {
      return sendText(res, 200, robotsTxt(siteUrl), {
        "Cache-Control": "public, max-age=600, s-maxage=3600",
        "X-Rendered-By": "openlib-node-ssr"
      });
    }

    if (pathname === "/sitemap.xml") {
      const xml = await seoService.getSitemapXml(config, publicDir);
      return sendXml(res, 200, xml, {
        "Cache-Control": "public, max-age=600, s-maxage=3600",
        "X-Rendered-By": "openlib-node-ssr"
      });
    }

    if (pathname.startsWith("/badge/")) {
      const rawId = pathname.slice("/badge/".length);
      const svg = await seoService.getBadgeSvg(config, rawId, reqUrl.searchParams);
      return sendSvg(res, 200, svg, {
        "Cache-Control": "public, max-age=3600, s-maxage=86400",
        "Access-Control-Allow-Origin": "*",
        "X-Rendered-By": "openlib-node-badge"
      });
    }

    // 2. Canonical redirects
    const redirectTarget = canonicalRedirectPath(pathname);
    if (redirectTarget) {
      const qs = reqUrl.search || "";
      return sendRedirect(res, 301, `${redirectTarget}${qs}`, { "X-Rendered-By": "openlib-node-ssr" });
    }

    // 3. SSR Application & SEO Routes
    if (pathname === "/" || pathname === "") {
      const { apps } = await seoService.getPublicApps(config);
      const params = parseDiscoveryParams(reqUrl.searchParams);
      return sendPageModel(res, renderHomePage({ apps, params, siteUrl, config }));
    }

    const appSubMatch = pathname.match(/^\/app\/([^/]+)\/(reviews|edit-requests|versions)$/);
    if (appSubMatch) {
      const appId = decodeURIComponent(appSubMatch[1]);
      const subView = appSubMatch[2];
      const { app, status } = await seoService.getPublicAppById(config, appId);
      if (status === "not_found") {
        return sendPageModel(res, renderNotFoundPage({ urlPath: pathname, siteUrl }));
      }
      if (!app) {
        return sendPageModel(res, renderAppShellViewPage({
          activeViewId: "detail-view",
          title: `${appId} | OpenLib`,
          description: "Explore open-source software details on OpenLib.",
          urlPath: `/app/${encodeURIComponent(appId)}`,
          siteUrl
        }));
      }
      const { apps } = await seoService.getPublicApps(config);
      return sendPageModel(res, renderAppPage({ app, appId, subView, apps, siteUrl }));
    }

    const appMatch = pathname.match(/^\/app\/([^/]+)$/);
    if (appMatch) {
      const appId = decodeURIComponent(appMatch[1]);
      const { app, status } = await seoService.getPublicAppById(config, appId);
      if (status === "not_found") {
        return sendPageModel(res, renderNotFoundPage({
          urlPath: pathname,
          siteUrl,
          title: "App Not Found | OpenLib",
          description: "This OpenLib app listing could not be found."
        }));
      }
      if (!app) {
        return sendPageModel(res, renderAppShellViewPage({
          activeViewId: "detail-view",
          title: `${appId} | OpenLib`,
          description: "Explore open-source software details on OpenLib.",
          urlPath: pathname,
          siteUrl
        }));
      }
      const { apps } = await seoService.getPublicApps(config);
      return sendPageModel(res, renderAppPage({ app, appId, apps, siteUrl }));
    }

    if (pathname.startsWith("/category/")) {
      const slug = slugify(decodeURIComponent(pathname.slice("/category/".length)));
      const { apps } = await seoService.getPublicApps(config);
      return sendPageModel(res, renderCollectionPage({ kind: "category", slug, apps, siteUrl, config }));
    }

    if (pathname.startsWith("/tag/")) {
      const slug = slugify(decodeURIComponent(pathname.slice("/tag/".length)));
      const { apps } = await seoService.getPublicApps(config);
      return sendPageModel(res, renderCollectionPage({ kind: "tag", slug, apps, siteUrl, config }));
    }

    if (pathname.startsWith("/alternatives/")) {
      const slug = slugify(decodeURIComponent(pathname.slice("/alternatives/".length)));
      const { apps } = await seoService.getPublicApps(config);
      return sendPageModel(res, renderCollectionPage({ kind: "alternative", slug, apps, siteUrl, config }));
    }

    if (pathname.startsWith("/compare/")) {
      const compareSlug = decodeURIComponent(pathname.slice("/compare/".length));
      const { apps } = await seoService.getPublicApps(config);
      return sendPageModel(res, renderComparePage({ compareSlug, apps, siteUrl }));
    }

    const topicSlug = pathname.slice(1);
    if (SEO_TOPIC_BY_SLUG.has(topicSlug)) {
      const { apps } = await seoService.getPublicApps(config);
      return sendPageModel(res, renderCollectionPage({ kind: "topic", slug: topicSlug, apps, siteUrl, config }));
    }

    if (pathname === "/rankings") {
      const { apps } = await seoService.getPublicApps(config);
      return sendPageModel(res, renderRankingsPage({ apps, siteUrl }));
    }

    if (pathname === "/trending") {
      const { apps } = await seoService.getPublicApps(config);
      const period = reqUrl.searchParams.get("period") || "week";
      return sendPageModel(res, renderTrendingPage({ apps, period, siteUrl }));
    }

    if (pathname === "/roles") {
      const { apps } = await seoService.getPublicApps(config);
      return sendPageModel(res, renderRolesPage({ apps, siteUrl }));
    }

    if (pathname === "/team") {
      return sendPageModel(res, renderTeamPage({ siteUrl }));
    }

    if (pathname === "/privacy" || pathname === "/terms") {
      const kind = pathname === "/privacy" ? "privacy" : "terms";
      const policyText = seoService.readPolicyText(publicDir, kind);
      return sendPageModel(res, renderPolicyPage({ kind, policyText, siteUrl }));
    }

    if (pathname === "/profile" || pathname.startsWith("/profile/")) {
      return sendPageModel(res, renderAppShellViewPage({
        activeViewId: "profile-view",
        title: "User Profile | OpenLib",
        description: "View community contributor profile, saved apps, and submissions on OpenLib.",
        urlPath: pathname,
        siteUrl
      }));
    }

    if (pathname.startsWith("/org/")) {
      return sendPageModel(res, renderAppShellViewPage({
        activeViewId: "org-view",
        title: "Organization | OpenLib",
        description: "View organization profile, members, and open-source apps on OpenLib.",
        urlPath: pathname,
        siteUrl
      }));
    }

    if (pathname === "/admin") {
      return sendPageModel(res, renderAppShellViewPage({
        activeViewId: "admin-view",
        title: "Admin Dashboard | OpenLib",
        description: "OpenLib moderation and administrative workspace.",
        urlPath: "/admin",
        noindex: true,
        siteUrl
      }));
    }

    if (pathname === "/verify") {
      return sendPageModel(res, renderAppShellViewPage({
        activeViewId: "verify-view",
        title: "Verify Submissions | OpenLib",
        description: "Review submitted open-source applications.",
        urlPath: "/verify",
        noindex: true,
        siteUrl
      }));
    }

    if (pathname === "/team/manage") {
      return sendPageModel(res, renderAppShellViewPage({
        activeViewId: "team-manage-view",
        title: "Manage Team | OpenLib",
        description: "OpenLib team permissions and administration.",
        urlPath: "/team/manage",
        noindex: true,
        siteUrl
      }));
    }

    if (pathname === "/auth/callback") {
      return sendPageModel(res, renderAppShellViewPage({
        activeViewId: "home-view",
        title: "Signing in… | OpenLib",
        description: "Completing OpenLib authentication.",
        urlPath: "/auth/callback",
        noindex: true,
        siteUrl
      }));
    }

    // 4. Static Files (assets, docs, js, css, manifest, policy txt) — NO SPA fallback for unknown paths
    const resolved = resolvePublicFile(publicDir, pathname, { spaFallback: false });
    if (resolved.status === 200) {
      const resolvedExt = path.extname(resolved.filePath).toLowerCase();
      return serveFile(req, res, resolved.filePath, resolveStaticCacheControl(pathname, reqUrl.searchParams, resolvedExt));
    }

    if (resolved.status === 403 || resolved.status === 400 || path.extname(pathname)) {
      return sendJson(res, resolved.status, {
        error: resolved.status === 403 ? "Forbidden" : resolved.status === 400 ? "Bad Request" : "Not Found"
      });
    }

    return sendPageModel(res, renderNotFoundPage({ urlPath: pathname, siteUrl }));
  };
}

module.exports = {
  createPagesRouter
};
