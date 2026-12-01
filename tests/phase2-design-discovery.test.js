const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { loadConfig } = require("../server/config");
const { createApp } = require("../server/app");
const { createAuthService } = require("../server/auth-service");
const { createAppsService } = require("../server/apps-service");

function makePhase2MockAppsService() {
  const sampleApps = [
    {
      id: "gimp",
      name: "GIMP",
      description: "Free and open-source raster graphics editor.",
      uses: "Photo retouching and image authoring",
      alternative: "Adobe Photoshop",
      category: "Graphics & Design",
      subcategory: "Image Editors",
      platforms: ["Linux", "Windows", "macOS"],
      tags: ["graphics", "photo"],
      license: "GPL-3.0",
      version: "2.10.38",
      developer: "The GIMP Team",
      download: "https://www.gimp.org/downloads/",
      source: "https://gitlab.gnome.org/GNOME/gimp",
      openSourceVerified: true,
      moderationStatus: "active",
      likes: 42,
      dislikes: 2,
      views: 300,
      downloads: 120,
      avgRating: 4.5,
      reviewCount: 12,
      createdAt: "2026-05-01T00:00:00Z",
      updatedAt: "2026-06-15T00:00:00Z"
    },
    {
      id: "bitwarden",
      name: "Bitwarden",
      description: "Open-source password manager with end-to-end encryption.",
      uses: "Cross-device password management",
      alternative: "1Password, LastPass",
      category: "Privacy",
      subcategory: "Password Managers",
      platforms: ["Linux", "Windows", "macOS", "Android", "iOS", "Web"],
      tags: ["privacy", "password"],
      license: "GPL-3.0",
      version: "2026.5.0",
      download: "https://bitwarden.com/download/",
      source: "https://github.com/bitwarden/clients",
      openSourceVerified: true,
      moderationStatus: "active",
      likes: 65,
      dislikes: 1,
      views: 500,
      downloads: 240,
      avgRating: 4.9,
      reviewCount: 28,
      createdAt: "2026-04-01T00:00:00Z",
      updatedAt: "2026-06-20T00:00:00Z"
    },
    {
      id: "alpha-notes",
      name: "Alpha Notes",
      description: "Lightweight local-first markdown notes.",
      uses: "Note-taking",
      alternative: "Notion",
      category: "Productivity",
      subcategory: "General",
      platforms: ["Linux", "Web"],
      tags: ["notes"],
      license: "MIT",
      download: "https://example.org/alpha-notes",
      source: "https://github.com/example/alpha-notes",
      openSourceVerified: false,
      moderationStatus: "active",
      likes: 10,
      dislikes: 0,
      views: 900,
      downloads: 40,
      avgRating: 4.2,
      reviewCount: 5,
      createdAt: "2026-06-25T00:00:00Z",
      updatedAt: "2026-06-25T00:00:00Z"
    }
  ];

  const { filterApps, sortApps, computeFacets, buildSuggestions } = require("../server/shared/discovery");

  return {
    async listApps(_req, _config, queryParams) {
      const q = String(queryParams?.get("q") || "").trim().toLowerCase();
      const category = String(queryParams?.get("category") || "All").trim();
      const subcategory = String(queryParams?.get("subcategory") || "All").trim();
      const platform = String(queryParams?.get("platform") || "All").trim();
      const verified = queryParams?.get("verified") === "true" || queryParams?.get("featured") === "true";
      const sort = String(queryParams?.get("sort") || "popular").trim();
      const page = Math.max(1, parseInt(queryParams?.get("page") || "1", 10) || 1);
      const limit = Math.min(1000, Math.max(1, parseInt(queryParams?.get("limit") || "1000", 10) || 1000));
      const includeFacets = queryParams?.get("includeFacets") === "true";

      const filtered = filterApps(sampleApps, { q, category, subcategory, platform, verified });
      const sorted = sortApps(filtered, sort, q);
      const offset = (page - 1) * limit;
      const paged = sorted.slice(offset, offset + limit);

      const res = {
        apps: paged,
        total: sorted.length,
        page,
        limit,
        hasMore: offset + paged.length < sorted.length
      };
      if (includeFacets) {
        res.facets = computeFacets(sampleApps, { q, category, subcategory, platform, verified });
      }
      return res;
    },
    async suggestApps(_req, _config, queryParams) {
      return buildSuggestions(sampleApps, queryParams?.get("q") || "", 8);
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

async function startPhase2Server() {
  const config = loadConfig({
    OPENLIB_BACKEND_PORT: "0",
    OPENLIB_AUTH_BACKEND: "supabase",
    OPENLIB_SITE_URL: "https://www.openlib.online",
    SUPABASE_URL: "https://pozsmrjgphqjtlvxwkjd.supabase.co",
    SUPABASE_ANON_KEY: "test-anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key"
  }, { allowProjectRefFallback: false });

  const server = createApp({
    config,
    authService: createAuthService(),
    appsService: makePhase2MockAppsService()
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test("Phase 2 CSS design system, modular JS, and assets serve cleanly without legacy bloat", async () => {
  const srv = await startPhase2Server();
  try {
    for (const cssPath of ["/css/tokens.css", "/css/base.css", "/css/components.css", "/css/pages.css"]) {
      const res = await fetch(`${srv.baseUrl}${cssPath}`);
      assert.equal(res.status, 200, `Expected 200 for ${cssPath}`);
      assert.match(res.headers.get("content-type"), /text\/css/);
    }

    for (const jsPath of [
      "/js/pages/discovery-entry.js",
      "/js/pages/collection-entry.js",
      "/js/core/utils.js",
      "/js/core/theme.js",
      "/js/core/nav.js",
      "/js/core/auth.js",
      "/js/core/supabase-facade.js",
      "/js/features/card-renderer.js",
      "/js/features/discovery.js",
      "/js/features/report-modal.js",
      "/js/features/submit-modal.js"
    ]) {
      const res = await fetch(`${srv.baseUrl}${jsPath}`);
      assert.equal(res.status, 200, `Expected 200 for ${jsPath}`);
      assert.match(res.headers.get("content-type"), /javascript/);
    }

    const homeRes = await fetch(`${srv.baseUrl}/`);
    const homeHtml = await homeRes.text();
    assert.match(homeHtml, /\/css\/tokens\.css/);
    assert.match(homeHtml, /\/css\/base\.css/);
    assert.match(homeHtml, /\/css\/components\.css/);
    assert.match(homeHtml, /\/css\/pages\.css/);
    assert.match(homeHtml, /\/js\/pages\/discovery-entry\.js/);
    assert.doesNotMatch(homeHtml, /styles\.css/);
    assert.doesNotMatch(homeHtml, /script\.js\?v=/);
    assert.doesNotMatch(homeHtml, /openlib-ad-slot/);
  } finally {
    await srv.close();
  }
});

test("Phase 2 responsive navigation, discovery SSR filtering, and search API work end-to-end", async () => {
  const srv = await startPhase2Server();
  try {
    // 1. Desktop & Mobile Navigation Drawer markup on /
    const homeRes = await fetch(`${srv.baseUrl}/`);
    assert.equal(homeRes.status, 200);
    const html = await homeRes.text();
    for (const navText of ["Explore", "Rankings", "Trending", "Roles", "Docs", "Account", "Submit App"]) {
      assert.ok(html.includes(navText), `Missing nav item: ${navText}`);
    }
    assert.match(html, /<dialog id="mobile-nav-drawer" class="mobile-drawer"/);
    assert.match(html, /role="combobox"/);
    assert.match(html, /aria-controls="search-suggestions"/);

    // 2. URL-synced SSR filtered query
    const filteredRes = await fetch(`${srv.baseUrl}/?q=password&platform=Android&verified=true&sort=rating`);
    assert.equal(filteredRes.status, 200);
    const filteredHtml = await filteredRes.text();
    assert.match(filteredHtml, /Bitwarden/);
    assert.doesNotMatch(filteredHtml, /Alpha Notes/);
    assert.match(filteredHtml, /content="noindex, follow"/);
    assert.match(filteredHtml, /href="https:\/\/www\.openlib\.online\/"/);

    // 3. Collection page uses new card grid & Phase 2 shell
    const catRes = await fetch(`${srv.baseUrl}/category/privacy`);
    assert.equal(catRes.status, 200);
    const catHtml = await catRes.text();
    assert.match(catHtml, /class="app-grid"/);
    assert.match(catHtml, /Bitwarden/);
    assert.match(catHtml, /\/js\/pages\/collection-entry\.js/);

    // 4. Search API with facets & sorting
    const apiRes = await fetch(`${srv.baseUrl}/api/apps?q=gimp&platform=Linux&verified=true&includeFacets=true`);
    assert.equal(apiRes.status, 200);
    const apiJson = await apiRes.json();
    assert.equal(apiJson.total, 1);
    assert.equal(apiJson.apps[0].id, "gimp");
    assert.equal(apiJson.facets.totalAll, 3);
    assert.equal(apiJson.facets.verifiedCount, 1);

    const sortViewsRes = await fetch(`${srv.baseUrl}/api/apps?sort=views`);
    const sortViewsJson = await sortViewsRes.json();
    assert.equal(sortViewsJson.apps[0].id, "alpha-notes");

    const sortNameRes = await fetch(`${srv.baseUrl}/api/apps?sort=name`);
    const sortNameJson = await sortNameRes.json();
    assert.equal(sortNameJson.apps[0].id, "alpha-notes");

    // 5. Autocomplete Suggestions API
    const sugRes = await fetch(`${srv.baseUrl}/api/apps/suggest?q=bit`);
    assert.equal(sugRes.status, 200);
    const sugJson = await sugRes.json();
    assert.equal(sugJson.apps.length, 1);
    assert.equal(sugJson.apps[0].id, "bitwarden");
  } finally {
    await srv.close();
  }
});

test("Phase 2 client modules have zero secrets, zero Firebase imports, and valid icon asset references", () => {
  const publicDir = path.resolve(__dirname, "..", "public");
  const jsFiles = [
    "js/core/utils.js",
    "js/core/theme.js",
    "js/core/nav.js",
    "js/core/auth.js",
    "js/core/supabase-facade.js",
    "js/features/card-renderer.js",
    "js/features/discovery.js",
    "js/features/report-modal.js",
    "js/features/submit-modal.js",
    "js/pages/discovery-entry.js",
    "js/pages/collection-entry.js"
  ];

  for (const rel of jsFiles) {
    const content = fs.readFileSync(path.join(publicDir, rel), "utf8");
    assert.doesNotMatch(content, /firebase-config|firebase-db|gstatic\.com\/firebasejs/i, `${rel} must not depend on Firebase files`);
    assert.doesNotMatch(content, /SERVICE_ROLE_KEY|R2_SECRET_ACCESS_KEY|service_role/i, `${rel} must not expose secrets`);
  }

  // Verify every Tabler outline icon referenced in Phase 2 views/JS exists in public/
  const filesToCheck = [
    ...jsFiles.map((f) => path.join(publicDir, f)),
    path.resolve(__dirname, "..", "server/views/components/shell.js"),
    path.resolve(__dirname, "..", "server/views/components/app-card.js")
  ];
  for (const fullPath of filesToCheck) {
    const txt = fs.readFileSync(fullPath, "utf8");
    const matches = txt.matchAll(/\/assets\/tabler-icons-3\.44\.0\/icons\/outline\/([a-z0-9-]+)\.svg/g);
    for (const m of matches) {
      const iconPath = path.join(publicDir, "assets/tabler-icons-3.44.0/icons/outline", `${m[1]}.svg`);
      assert.ok(fs.existsSync(iconPath), `Missing Tabler SVG icon referenced in ${path.basename(fullPath)}: ${m[1]}.svg`);
    }
  }
});
