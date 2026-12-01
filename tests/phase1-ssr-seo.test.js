const test = require("node:test");
const assert = require("node:assert/strict");

const { loadConfig } = require("../server/config");
const { createApp } = require("../server/app");
const { createAuthService } = require("../server/auth-service");
const { createAppsService } = require("../server/apps-service");

function makeSsrMockAppsService() {
  const sampleApps = [
    {
      id: "gimp",
      name: "GIMP",
      description: "Free and open-source image editor and raster graphics suite.",
      fullDescription: "GNU Image Manipulation Program for retouching, composition, and authoring.",
      uses: "Photo editing, retouching, and digital painting",
      alternative: "Adobe Photoshop",
      category: "Graphics & Design",
      subcategory: "Image Editors",
      platforms: ["Linux", "Windows", "macOS"],
      tags: ["graphics", "photo", "privacy"],
      features: ["Layers and masks", "Plugin ecosystem"],
      installMethods: [{ label: "Flatpak", command: "flatpak install flathub org.gimp.GIMP" }],
      license: "GPL-3.0",
      version: "2.10.38",
      developer: "The GIMP Team",
      maintainer: "organization",
      download: "https://www.gimp.org/downloads/",
      source: "https://gitlab.gnome.org/GNOME/gimp",
      website: "https://www.gimp.org",
      openSourceVerified: true,
      moderationStatus: "active",
      likes: 42,
      dislikes: 2,
      views: 300,
      avgRating: 4.7,
      reviewCount: 15,
      createdAt: "2026-05-01T00:00:00Z",
      updatedAt: "2026-06-15T00:00:00Z"
    },
    {
      id: "bitwarden",
      name: "Bitwarden",
      description: "Open-source password manager with end-to-end encryption.",
      uses: "Cross-device password management and 2FA",
      alternative: "1Password, LastPass",
      category: "Privacy",
      subcategory: "Password Managers",
      platforms: ["Linux", "Windows", "macOS", "Android", "iOS", "Web"],
      tags: ["privacy", "security", "password"],
      license: "GPL-3.0",
      download: "https://bitwarden.com/download/",
      source: "https://github.com/bitwarden/clients",
      openSourceVerified: true,
      moderationStatus: "active",
      likes: 65,
      dislikes: 1,
      views: 500,
      avgRating: 4.9,
      reviewCount: 28,
      createdAt: "2026-04-01T00:00:00Z",
      updatedAt: "2026-06-20T00:00:00Z"
    }
  ];

  return {
    async listApps(_req, _config, queryParams) {
      const status = queryParams?.get("status");
      const filtered = status
        ? sampleApps.filter((a) => (a.moderationStatus || "active") === status)
        : sampleApps;
      return { apps: filtered, total: filtered.length, page: 1, limit: 1000, hasMore: false };
    },
    async getAppById(_req, _config, appId) {
      const found = sampleApps.find((a) => a.id === appId);
      if (!found) {
        const err = new Error("App not found");
        err.status = 404;
        throw err;
      }
      return { app: found };
    }
  };
}

async function startSsrTestServer() {
  const config = loadConfig({
    OPENLIB_BACKEND_PORT: "0",
    OPENLIB_AUTH_BACKEND: "supabase",
    OPENLIB_SITE_URL: "https://www.openlib.online",
    SUPABASE_URL: "https://pozsmrjgphqjtlvxwkjd.supabase.co",
    SUPABASE_ANON_KEY: "test-anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key"
  }, { allowProjectRefFallback: false });

  const authService = createAuthService();
  const appsService = makeSsrMockAppsService();
  const server = createApp({ config, authService, appsService });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test("Phase 1 Node.js SSR renders full SEO HTML, JSON-LD, badges, sitemap, and redirects", async () => {
  const srv = await startSsrTestServer();
  try {
    // 1. Homepage SSR contains rendered apps, categories, JSON-LD, clean CSP, and zero ad markup
    const homeRes = await fetch(`${srv.baseUrl}/`);
    assert.equal(homeRes.status, 200);
    assert.equal(homeRes.headers.get("x-rendered-by"), "openlib-node-ssr");
    const csp = homeRes.headers.get("content-security-policy") || "";
    assert.doesNotMatch(csp, /firebaseapp\.com|firebaseio\.com|gstatic\.com/);
    const homeHtml = await homeRes.text();
    assert.match(homeHtml, /GIMP/);
    assert.match(homeHtml, /Bitwarden/);
    assert.match(homeHtml, /Supabase PostgreSQL/);
    assert.doesNotMatch(homeHtml, /All data is stored in Firestore/);
    assert.doesNotMatch(homeHtml, /openlib-ad-slot/);

    // 2. App Detail SSR returns 200 with SoftwareApplication JSON-LD & content
    const appRes = await fetch(`${srv.baseUrl}/app/gimp`);
    assert.equal(appRes.status, 200);
    const appHtml = await appRes.text();
    assert.match(appHtml, /<h1[^>]*>GIMP<\/h1>/);
    assert.match(appHtml, /flatpak install flathub org\.gimp\.GIMP/);
    assert.match(appHtml, /"SoftwareApplication"/);
    assert.match(appHtml, /<link rel="canonical" id="canonical-url" href="https:\/\/www\.openlib\.online\/app\/gimp">/);
    assert.match(appHtml, /id="detail-view"/);
    assert.doesNotMatch(appHtml, /id="app-grid"/);

    // 3. Unknown app returns 404 with noindex (no soft-404)
    const missingAppRes = await fetch(`${srv.baseUrl}/app/does-not-exist-xyz`);
    assert.equal(missingAppRes.status, 404);
    assert.equal(missingAppRes.headers.get("x-robots-tag"), "noindex, nofollow");

    // 4. Category, Alternative, Topic, Compare, Rankings, Trending, Roles, Team, Policy SSR
    for (const route of [
      "/category/privacy",
      "/alternatives/adobe-photoshop",
      "/privacy-focused-software",
      "/compare/gimp-vs-adobe-photoshop",
      "/rankings",
      "/trending",
      "/roles",
      "/team",
      "/privacy",
      "/terms"
    ]) {
      const r = await fetch(`${srv.baseUrl}${route}`);
      assert.equal(r.status, 200, `Expected 200 for ${route}, got ${r.status}`);
      const txt = await r.text();
      assert.match(txt, /<h1[\s>]/, `Missing <h1> on ${route}`);
    }

    // 5. Canonical redirects (301)
    const altRedir = await fetch(`${srv.baseUrl}/alternative-to/Adobe%20Photoshop`, { redirect: "manual" });
    assert.equal(altRedir.status, 301);
    assert.equal(altRedir.headers.get("location"), "/alternatives/adobe-photoshop");

    const slashRedir = await fetch(`${srv.baseUrl}/rankings/`, { redirect: "manual" });
    assert.equal(slashRedir.status, 301);
    assert.equal(slashRedir.headers.get("location"), "/rankings");

    // 6. Private admin routes carry noindex headers and meta
    for (const privRoute of ["/admin", "/verify", "/team/manage"]) {
      const r = await fetch(`${srv.baseUrl}${privRoute}`);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
      const txt = await r.text();
      assert.match(txt, /content="noindex, nofollow"/);
    }

    // 7. Dynamic SVG Badges
    const badgeRes = await fetch(`${srv.baseUrl}/badge/bitwarden.svg?metric=rank`);
    assert.equal(badgeRes.status, 200);
    assert.match(badgeRes.headers.get("content-type"), /image\/svg\+xml/);
    const badgeSvg = await badgeRes.text();
    assert.match(badgeSvg, /openlib/);
    assert.match(badgeSvg, /#1/);

    // 8. Dynamic XML Sitemap generated from Supabase apps
    const sitemapRes = await fetch(`${srv.baseUrl}/sitemap.xml`);
    assert.equal(sitemapRes.status, 200);
    const sitemap = await sitemapRes.text();
    assert.match(sitemap, /https:\/\/www\.openlib\.online\/app\/gimp/);
    assert.match(sitemap, /https:\/\/www\.openlib\.online\/app\/bitwarden/);
    assert.match(sitemap, /https:\/\/www\.openlib\.online\/compare\/gimp-vs-adobe-photoshop/);
    assert.match(sitemap, /https:\/\/www\.openlib\.online\/category\/privacy/);
  } finally {
    await srv.close();
  }
});
