const fs = require("fs");
const path = require("path");
const {
  BASE_URL,
  OG_IMAGE,
  escHtml,
  escAttr,
  escUrl,
  safeJsonLdString,
  withSiteJsonLd
} = require("../shared/seo");

const ALL_VIEW_IDS = [
  "home-view",
  "detail-view",
  "seo-view",
  "rankings-view",
  "trending-view",
  "profile-view",
  "org-view",
  "admin-view",
  "verify-view",
  "team-view",
  "team-manage-view",
  "roles-view"
];

let cachedTemplateHtml = null;
let cachedTemplateMtime = 0;

function readBaseHtmlTemplate(publicDir) {
  const indexPath = path.join(publicDir, "index.html");
  const stat = fs.statSync(indexPath);
  if (cachedTemplateHtml && stat.mtimeMs === cachedTemplateMtime) {
    return cachedTemplateHtml;
  }
  cachedTemplateHtml = fs.readFileSync(indexPath, "utf8");
  cachedTemplateMtime = stat.mtimeMs;
  return cachedTemplateHtml;
}

/**
 * Extension hook for future OpenLib Ads placements (Phases 6A–6G).
 * Always returns empty string while OPENLIB_ADS_ENABLED is false.
 */
function renderPlacementSlot(slotName, { config } = {}) {
  if (!config?.adsEnabled) return "";
  return `<!-- openlib-ad-slot:${escAttr(slotName)} -->`;
}

function buildHeadMetadataHtml(meta, config) {
  const siteUrl = config?.siteUrl || BASE_URL;
  const title = meta.title || "OpenLib — Open Source App Library";
  const description = meta.description || "Discover free, open-source alternatives to popular apps.";
  const keywords = Array.isArray(meta.keywords)
    ? meta.keywords.filter(Boolean).join(", ")
    : (meta.keywords || "open source, free software, FOSS, app library, software alternatives");
  const url = meta.url || `${siteUrl}/`;
  const robots = meta.robots || "index, follow, max-snippet:-1, max-image-preview:large";
  const type = meta.type || "website";
  const image = meta.image || OG_IMAGE;
  const imageAlt = meta.imageAlt || title;
  const jsonLdObj = withSiteJsonLd(meta.jsonLd, siteUrl);

  const pubCfg = {
    supabaseUrl: config?.supabaseUrl || "",
    supabaseAnonKey: config?.supabaseAnonKey || "",
    authBackend: config?.authBackend || "supabase",
    siteUrl
  };

  const configScript = (config?.supabaseUrl && config?.supabaseAnonKey)
    ? `\n  <script>window.__OPENLIB_PUBLIC_CONFIG__=${safeJsonLdString(pubCfg)};</script>`
    : "";

  return `
  <meta name="description" id="meta-description" content="${escAttr(description)}">
  <meta name="robots" id="meta-robots" content="${escAttr(robots)}">
  <meta name="keywords" id="meta-keywords" content="${escAttr(keywords)}">
  <title>${escHtml(title)}</title>
  <link rel="canonical" id="canonical-url" href="${escUrl(url)}">
  <meta property="og:locale" content="en_US">
  <meta property="og:url" content="${escUrl(url)}" id="og-url">
  <meta property="og:type" content="${escAttr(type)}" id="og-type">
  <meta property="og:title" content="${escAttr(title)}" id="og-title">
  <meta property="og:description" content="${escAttr(description)}" id="og-description">
  <meta property="og:image" content="${escUrl(image)}" id="og-image">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${escAttr(imageAlt)}" id="og-image-alt">
  <meta property="og:logo" content="${escUrl(`${siteUrl}/favicon.png`)}">
  <meta property="og:site_name" content="OpenLib" id="og-site-name">
  <meta name="twitter:card" content="summary_large_image" id="tw-card">
  <meta name="twitter:title" content="${escAttr(title)}" id="tw-title">
  <meta name="twitter:description" content="${escAttr(description)}" id="tw-description">
  <meta name="twitter:url" content="${escUrl(url)}" id="tw-url">
  <meta name="twitter:image" content="${escUrl(image)}" id="tw-image">
  <script id="jsonld" type="application/ld+json">${safeJsonLdString(jsonLdObj)}</script>${configScript}`;
}

function renderSsrPage(publicDir, pageModel, config = {}) {
  let html = readBaseHtmlTemplate(publicDir);

  // 1. Replace static <title>, meta, canonical, OG, Twitter, and JSON-LD in <head>
  html = html
    .replace(/<meta name="description" id="meta-description"[\s\S]*?<script id="jsonld" type="application\/ld\+json">[\s\S]*?<\/script>/, () => buildHeadMetadataHtml(pageModel.meta || {}, config).trim());

  // 2. Replace legacy Firestore footer copy in SSR output
  html = html.replace(
    /All data is stored in Firestore\./g,
    "All data is stored in Supabase PostgreSQL."
  );

  // 3. Activate requested view container and populate SSR content
  const activeViewId = pageModel.activeViewId || "home-view";

  if (activeViewId === "home-view") {
    if (pageModel.homeGridHtml) {
      html = html.replace(
        /<div id="app-grid" role="list">[\s\S]*?<\/div>\s*<\/section>/,
        () => `<div id="app-grid" role="list">${pageModel.homeGridHtml}</div>\n    </section>`
      );
    }
    if (pageModel.homeCategoryHtml) {
      html = html.replace(
        /<div class="seo-links-inner">/,
        () => `<div class="seo-links-inner">\n        ${pageModel.homeCategoryHtml}`
      );
    }
    const homeSlot = renderPlacementSlot("home-banner", { config });
    if (homeSlot) {
      html = html.replace(/<section class="seo-links-section"/, () => `${homeSlot}\n    <section class="seo-links-section"`);
    }
  } else {
    html = html.replace(
      /<main id="home-view">/,
      '<main id="home-view" class="initially-hidden" style="display:none">'
    );
    const targetRe = new RegExp(`<div id="${activeViewId}" class="view-section initially-hidden"></div>`);
    html = html.replace(
      targetRe,
      () => `<div id="${activeViewId}" class="view-section" style="display:block">${pageModel.viewHtml || ""}</div>`
    );
  }

  return html;
}

module.exports = {
  ALL_VIEW_IDS,
  renderPlacementSlot,
  renderSsrPage
};
