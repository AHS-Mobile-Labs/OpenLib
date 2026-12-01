const { GENERAL_SUBCATEGORY, slugify, splitAlternativeTargets } = require("./seo");

const ALLOWED_PLATFORMS = ["Linux", "Windows", "macOS", "Android", "iOS", "Web"];
const ALLOWED_SORTS = ["popular", "rating", "views", "newest", "name"];
const DEFAULT_PAGE_SIZE = 24;

function parseDiscoveryParams(searchParams) {
  const q = String(searchParams?.get("q") || "").trim().slice(0, 120);
  const category = String(searchParams?.get("category") || "").trim() || "All";
  const subcategory = String(searchParams?.get("subcategory") || "").trim() || "All";
  const platformRaw = String(searchParams?.get("platform") || "").trim();
  const platform = ALLOWED_PLATFORMS.find((p) => p.toLowerCase() === platformRaw.toLowerCase()) || "All";
  const verified = searchParams?.get("verified") === "true" || searchParams?.get("featured") === "true";
  const sortRaw = String(searchParams?.get("sort") || "popular").trim().toLowerCase();
  const sort = ALLOWED_SORTS.includes(sortRaw) ? sortRaw : "popular";
  const page = Math.max(1, parseInt(searchParams?.get("page") || "1", 10) || 1);
  const rawLimit = parseInt(searchParams?.get("limit") || String(DEFAULT_PAGE_SIZE), 10);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(1000, rawLimit) : DEFAULT_PAGE_SIZE;
  const tag = String(searchParams?.get("tag") || "").trim().toLowerCase();
  const alternative = String(searchParams?.get("alternative") || "").trim().toLowerCase();

  return { q, category, subcategory, platform, verified, sort, page, limit, tag, alternative };
}

function appSubcategory(app) {
  return String(app?.subcategory || "").trim() || GENERAL_SUBCATEGORY;
}

function calcRankScore(app) {
  const likes = Number(app?.likes || 0);
  const dislikes = Number(app?.dislikes || 0);
  const views = Number(app?.views || 0);
  return (likes * 2) - dislikes + (views * 0.05);
}

function computeRankMap(apps = []) {
  const ranked = [...apps].sort((a, b) => calcRankScore(b) - calcRankScore(a));
  const map = new Map();
  ranked.forEach((app, idx) => {
    map.set(app.id, idx + 1);
  });
  return map;
}

function matchesSearchQuery(app, qLower) {
  if (!qLower) return true;
  const terms = qLower.split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const haystack = [
    app.name || "",
    app.description || "",
    app.category || "",
    appSubcategory(app),
    app.alternative || "",
    app.developer || "",
    app.license || "",
    ...(Array.isArray(app.tags) ? app.tags : []),
    ...(Array.isArray(app.platforms) ? app.platforms : [])
  ].join("\0").toLowerCase();

  return terms.every((term) => haystack.includes(term));
}

function searchRelevanceScore(app, qLower) {
  if (!qLower) return 0;
  const name = String(app.name || "").toLowerCase();
  const alt = String(app.alternative || "").toLowerCase();
  const cat = String(app.category || "").toLowerCase();
  if (name === qLower) return 100;
  if (name.startsWith(qLower)) return 80;
  if (alt.includes(qLower)) return 55;
  if (name.includes(qLower)) return 45;
  if (cat.includes(qLower)) return 25;
  return 10;
}

function filterApps(apps = [], params = {}) {
  const qLower = String(params.q || "").trim().toLowerCase();
  const category = params.category && params.category !== "All" ? params.category : "";
  const subcategory = params.subcategory && params.subcategory !== "All" ? params.subcategory : "";
  const platform = params.platform && params.platform !== "All" ? params.platform : "";
  const verified = Boolean(params.verified);
  const tag = String(params.tag || "").trim().toLowerCase();
  const alternative = String(params.alternative || "").trim().toLowerCase();

  return apps.filter((app) => {
    if (category && app.category !== category) return false;
    if (subcategory && appSubcategory(app) !== subcategory) return false;
    if (platform && !(Array.isArray(app.platforms) && app.platforms.includes(platform))) return false;
    if (verified && !app.openSourceVerified) return false;
    if (tag && !(Array.isArray(app.tags) && app.tags.some((t) => String(t).toLowerCase() === tag))) return false;
    if (alternative && !String(app.alternative || "").toLowerCase().includes(alternative)) return false;
    if (qLower && !matchesSearchQuery(app, qLower)) return false;
    return true;
  });
}

function sortApps(apps = [], sort = "popular", q = "") {
  const qLower = String(q || "").trim().toLowerCase();
  const list = [...apps];

  list.sort((a, b) => {
    if (sort === "name") {
      return String(a.name || "").localeCompare(String(b.name || ""), "en", { sensitivity: "base" });
    }
    if (sort === "newest") {
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    }
    if (sort === "rating") {
      const rDiff = Number(b.avgRating || 0) - Number(a.avgRating || 0);
      if (rDiff !== 0) return rDiff;
      const cDiff = Number(b.reviewCount || 0) - Number(a.reviewCount || 0);
      if (cDiff !== 0) return cDiff;
      return Number(b.likes || 0) - Number(a.likes || 0);
    }
    if (sort === "views") {
      const vDiff = Number(b.views || 0) - Number(a.views || 0);
      if (vDiff !== 0) return vDiff;
      return Number(b.likes || 0) - Number(a.likes || 0);
    }

    // Default "popular": relevance boost when query is present, otherwise likes + views
    if (qLower) {
      const relDiff = searchRelevanceScore(b, qLower) - searchRelevanceScore(a, qLower);
      if (relDiff !== 0) return relDiff;
    }
    const likesDiff = Number(b.likes || 0) - Number(a.likes || 0);
    if (likesDiff !== 0) return likesDiff;
    return Number(b.views || 0) - Number(a.views || 0);
  });

  return list;
}

function computeFacets(baseApps = [], params = {}) {
  const qLower = String(params.q || "").trim().toLowerCase();
  const queryPool = qLower ? baseApps.filter((a) => matchesSearchQuery(a, qLower)) : baseApps;

  const categoryCounts = new Map();
  const platformCounts = new Map(ALLOWED_PLATFORMS.map((p) => [p, 0]));
  let verifiedCount = 0;

  for (const app of queryPool) {
    if (app.category) {
      categoryCounts.set(app.category, (categoryCounts.get(app.category) || 0) + 1);
    }
    if (app.openSourceVerified) verifiedCount += 1;
    for (const p of Array.isArray(app.platforms) ? app.platforms : []) {
      if (platformCounts.has(p)) {
        platformCounts.set(p, platformCounts.get(p) + 1);
      }
    }
  }

  const selectedCategory = params.category && params.category !== "All" ? params.category : "";
  const subcategoryCounts = new Map();
  if (selectedCategory) {
    for (const app of queryPool) {
      if (app.category !== selectedCategory) continue;
      const sub = appSubcategory(app);
      subcategoryCounts.set(sub, (subcategoryCounts.get(sub) || 0) + 1);
    }
  }

  return {
    totalAll: baseApps.length,
    totalQueryPool: queryPool.length,
    verifiedCount,
    categories: [...categoryCounts.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, count]) => ({ name, slug: slugify(name), count })),
    subcategories: [...subcategoryCounts.entries()]
      .sort((a, b) => (a[0] === GENERAL_SUBCATEGORY ? -1 : b[0] === GENERAL_SUBCATEGORY ? 1 : a[0].localeCompare(b[0])))
      .map(([name, count]) => ({ name, count })),
    platforms: ALLOWED_PLATFORMS.map((name) => ({ name, count: platformCounts.get(name) || 0 }))
  };
}

function buildSuggestions(apps = [], rawQuery = "", maxItems = 8) {
  const q = String(rawQuery || "").trim().toLowerCase();
  if (!q) {
    return {
      query: "",
      apps: [],
      categories: [],
      alternatives: []
    };
  }

  const matchingApps = sortApps(
    apps.filter((a) => matchesSearchQuery(a, q)),
    "popular",
    q
  ).slice(0, Math.min(6, maxItems)).map((a) => ({
    id: a.id,
    name: a.name,
    category: a.category,
    alternative: a.alternative || "",
    logo: a.logo || "",
    openSourceVerified: Boolean(a.openSourceVerified)
  }));

  const catCounts = new Map();
  const altCounts = new Map();
  for (const app of apps) {
    if (app.category && app.category.toLowerCase().includes(q)) {
      catCounts.set(app.category, (catCounts.get(app.category) || 0) + 1);
    }
    for (const target of splitAlternativeTargets(app.alternative)) {
      if (target.toLowerCase().includes(q)) {
        altCounts.set(target, (altCounts.get(target) || 0) + 1);
      }
    }
  }

  const categories = [...catCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, count]) => ({ name, slug: slugify(name), count }));

  const alternatives = [...altCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, count]) => ({ name, slug: slugify(name), count }));

  return {
    query: rawQuery.trim(),
    apps: matchingApps,
    categories,
    alternatives
  };
}

module.exports = {
  ALLOWED_PLATFORMS,
  ALLOWED_SORTS,
  DEFAULT_PAGE_SIZE,
  parseDiscoveryParams,
  appSubcategory,
  calcRankScore,
  computeRankMap,
  matchesSearchQuery,
  filterApps,
  sortApps,
  computeFacets,
  buildSuggestions
};
