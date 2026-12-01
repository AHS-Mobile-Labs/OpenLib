const fs = require("fs");
const path = require("path");
const {
  BASE_URL,
  buildSitemapXmlFromApps,
  generateBadgeSvg,
  slugify
} = require("../shared/seo");

const APPS_CACHE_TTL_MS = 5 * 60 * 1000;
const SITEMAP_CACHE_TTL_MS = 60 * 60 * 1000;
const SSR_QUERY_TIMEOUT_MS = 2500;

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error("SSR query timeout")), ms);
      if (typeof timer.unref === "function") timer.unref();
    })
  ]);
}

function isSyntheticTestConfig(config) {
  const url = String(config?.supabaseUrl || "");
  const key = String(config?.supabaseAnonKey || "");
  return (
    !url
    || !key
    || url.includes("example.supabase.co")
    || key.startsWith("sb_anon_synthetic")
  );
}

function createSeoService({ appsService = null } = {}) {
  let cachedApps = null;
  let cachedAppsAt = 0;
  let cachedSitemap = null;
  let cachedSitemapAt = 0;

  function invalidateCache() {
    cachedApps = null;
    cachedAppsAt = 0;
    cachedSitemap = null;
    cachedSitemapAt = 0;
  }

  async function getPublicApps(config, { force = false } = {}) {
    if (!force && cachedApps && Date.now() - cachedAppsAt < APPS_CACHE_TTL_MS) {
      return { apps: cachedApps, source: "cache" };
    }

    if (!appsService || !config?.supabaseUrl || !config?.supabaseAnonKey) {
      return { apps: [], source: "unconfigured" };
    }
    if (isSyntheticTestConfig(config)) {
      return { apps: [], source: "synthetic" };
    }

    try {
      const params = new URLSearchParams({ limit: "1000", status: "active" });
      const res = await withTimeout(
        appsService.listApps({ headers: {} }, config, params),
        SSR_QUERY_TIMEOUT_MS
      );
      const mapped = (Array.isArray(res?.apps) ? res.apps : [])
        .filter((app) => (app.moderationStatus || "active") === "active");

      cachedApps = mapped;
      cachedAppsAt = Date.now();
      return { apps: mapped, source: "supabase" };
    } catch (err) {
      return {
        apps: cachedApps || [],
        source: "fallback",
        error: err?.message || "Apps service unavailable"
      };
    }
  }

  async function getPublicAppById(config, appId) {
    const cleanId = String(appId || "").trim();
    if (!cleanId) return { app: null, status: "invalid" };

    if (!appsService || !config?.supabaseUrl || !config?.supabaseAnonKey) {
      return { app: null, status: "unconfigured" };
    }
    if (isSyntheticTestConfig(config)) {
      return { app: null, status: "synthetic" };
    }

    try {
      const res = await withTimeout(
        appsService.getAppById({ headers: {} }, config, cleanId, { includeVersions: false }),
        SSR_QUERY_TIMEOUT_MS
      );
      const app = res?.app || null;
      if (!app || (app.moderationStatus || "active") !== "active") {
        return { app: null, status: "not_found" };
      }
      return { app, status: "ok" };
    } catch (err) {
      if (err?.status === 404) {
        return { app: null, status: "not_found" };
      }
      const fromList = cachedApps?.find((a) => a.id === cleanId) || null;
      return { app: fromList, status: fromList ? "cache" : "unavailable" };
    }
  }

  async function getBadgeSvg(config, rawId, queryParams) {
    const appId = decodeURIComponent(String(rawId || "").replace(/\.svg$/i, ""));
    const metric = queryParams.get("metric") || (queryParams.get("style") === "verified" ? "verified" : "rank");
    const queryRank = parseInt(queryParams.get("rank") || "", 10);

    const { apps } = await getPublicApps(config);
    const appData = apps.find(
      (a) => a.id === appId || (a.name && a.name.toLowerCase() === appId.toLowerCase()) || slugify(a.name) === slugify(appId)
    ) || null;

    let appRank = (queryRank && queryRank > 0) ? queryRank : 0;
    if (!appRank && (metric === "rank" || !metric) && apps.length) {
      const sorted = [...apps].sort((a, b) => {
        const scoreA = ((a.likes || 0) * 2) - (a.dislikes || 0) + ((a.views || 0) * 0.05);
        const scoreB = ((b.likes || 0) * 2) - (b.dislikes || 0) + ((b.views || 0) * 0.05);
        return scoreB - scoreA;
      });
      const idx = sorted.findIndex((a) => a.id === appId || (a.name && a.name.toLowerCase() === appId.toLowerCase()));
      if (idx >= 0) appRank = idx + 1;
    }

    return generateBadgeSvg({
      name: appData?.name || appId,
      rank: appRank,
      rating: appData?.avgRating || 0,
      verified: appData ? (appData.openSourceVerified || appData.ownerType === "openlib-team" || Boolean(appData.source)) : false,
      metric
    });
  }

  async function getSitemapXml(config, publicDir) {
    if (cachedSitemap && Date.now() - cachedSitemapAt < SITEMAP_CACHE_TTL_MS) {
      return cachedSitemap;
    }
    const { apps, source } = await getPublicApps(config);
    if (!apps.length && source !== "supabase") {
      const staticSitemap = path.join(publicDir, "sitemap.xml");
      if (fs.existsSync(staticSitemap)) {
        return fs.readFileSync(staticSitemap, "utf8");
      }
    }
    const siteUrl = config?.siteUrl || BASE_URL;
    const xml = buildSitemapXmlFromApps(apps, siteUrl);
    if (source === "supabase") {
      cachedSitemap = xml;
      cachedSitemapAt = Date.now();
    }
    return xml;
  }

  function readPolicyText(publicDir, kind) {
    const filename = kind === "privacy" ? "privacy.txt" : "terms.txt";
    const filePath = path.join(publicDir, filename);
    if (!fs.existsSync(filePath)) return "";
    return fs.readFileSync(filePath, "utf8");
  }

  return {
    invalidateCache,
    getPublicApps,
    getPublicAppById,
    getBadgeSvg,
    getSitemapXml,
    readPolicyText
  };
}

module.exports = {
  createSeoService
};
