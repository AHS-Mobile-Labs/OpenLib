const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");
const test = require("node:test");
const { execFileSync } = require("node:child_process");

const { loadConfig } = require("../server/config");
const { createApp } = require("../server/app");

const SAMPLE_APPS = [
  {
    id: "bitwarden",
    name: "Bitwarden",
    description: "End-to-end encrypted open-source password manager.",
    fullDescription: "Bitwarden stores encrypted vaults across desktop, browser, mobile, and self-hosted environments.",
    alternative: "1Password, LastPass",
    category: "Privacy",
    subcategory: "Password Managers",
    license: "GPL-3.0",
    version: "2026.5.0",
    fileSize: "48 MB",
    developer: "Bitwarden Inc.",
    developerUrl: "https://bitwarden.com",
    website: "https://bitwarden.com",
    download: "https://bitwarden.com/download",
    source: "https://github.com/bitwarden/clients",
    docs: "https://bitwarden.com/help",
    youtube: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    platforms: ["Linux", "Windows", "macOS", "Android", "iOS"],
    features: ["Zero-knowledge encryption", "Passkeys and TOTP", "Self-hostable server"],
    installMethods: [{ label: "Flatpak", command: "flatpak install flathub com.bitwarden.desktop" }],
    systemRequirements: "Linux x86_64 or arm64, 512 MB RAM",
    screenshots: ["https://example.org/bw-shot-1.png", "https://example.org/bw-shot-2.png"],
    comparisonData: {
      columns: ["Bitwarden", "1Password"],
      rows: [
        { feature: "Open Source Audits", values: [true, false] },
        { feature: "Free Personal Tier", values: [true, false] }
      ]
    },
    tags: ["password-manager", "security", "encryption"],
    likes: 150,
    dislikes: 2,
    views: 2400,
    downloads: 900,
    weeklyDownloads: 180,
    avgRating: 4.9,
    reviewCount: 18,
    openSourceVerified: true,
    moderationStatus: "active",
    createdAt: new Date().toISOString()
  },
  {
    id: "gimp",
    name: "GIMP",
    description: "GNU Image Manipulation Program for retouching and raster design.",
    alternative: "Adobe Photoshop",
    category: "Graphics & Design",
    subcategory: "Image Editors",
    license: "GPL-3.0",
    version: "2.10.38",
    website: "https://www.gimp.org",
    download: "https://www.gimp.org/downloads/",
    source: "https://gitlab.gnome.org/GNOME/gimp",
    platforms: ["Linux", "Windows", "macOS"],
    installMethods: [{ label: "Flatpak", command: "flatpak install flathub org.gimp.GIMP" }],
    tags: ["graphics", "photo"],
    likes: 110,
    dislikes: 4,
    views: 1500,
    downloads: 600,
    weeklyDownloads: 120,
    avgRating: 4.6,
    reviewCount: 10,
    openSourceVerified: true,
    moderationStatus: "active",
    createdAt: "2026-01-10T00:00:00Z"
  },
  {
    id: "vlc",
    name: "VLC Media Player",
    description: "Cross-platform open-source multimedia player.",
    alternative: "QuickTime",
    category: "Media",
    subcategory: "Video Players",
    license: "GPL-2.0",
    version: "3.0.21",
    download: "https://www.videolan.org/vlc/",
    source: "https://code.videolan.org/videolan/vlc",
    platforms: ["Linux", "Windows", "macOS", "Android", "iOS"],
    tags: ["video", "audio"],
    likes: 95,
    dislikes: 1,
    views: 1200,
    downloads: 540,
    weeklyDownloads: 300,
    avgRating: 4.8,
    reviewCount: 8,
    openSourceVerified: false,
    moderationStatus: "active",
    createdAt: "2026-02-01T00:00:00Z"
  },
  {
    id: "keepassxc",
    name: "KeePassXC",
    description: "Offline cross-platform password manager.",
    alternative: "1Password",
    category: "Privacy",
    subcategory: "Password Managers",
    license: "GPL-3.0",
    version: "2.7.9",
    download: "https://keepassxc.org/download/",
    source: "https://github.com/keepassxreboot/keepassxc",
    platforms: ["Linux", "Windows", "macOS"],
    tags: ["password-manager", "security"],
    likes: 88,
    dislikes: 1,
    views: 950,
    downloads: 420,
    weeklyDownloads: 95,
    avgRating: 4.7,
    reviewCount: 6,
    openSourceVerified: true,
    moderationStatus: "active",
    createdAt: "2026-03-01T00:00:00Z"
  }
];

function startPhase3Server() {
  const config = loadConfig({
    OPENLIB_BACKEND_PORT: "0",
    OPENLIB_AUTH_BACKEND: "supabase",
    OPENLIB_SITE_URL: "https://www.openlib.online",
    OPENLIB_ADS_ENABLED: "false",
    SUPABASE_URL: "https://pozsmrjgphqjtlvxwkjd.supabase.co",
    SUPABASE_ANON_KEY: "test-anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key"
  }, { allowProjectRefFallback: false });

  const state = {
    apps: structuredClone(SAMPLE_APPS),
    votes: new Map(),
    bookmarks: new Set(),
    reviews: [
      {
        id: "rev-1",
        appId: "bitwarden",
        authorUid: "user-1",
        authorName: "Alice",
        rating: 5,
        title: "Rock solid daily driver",
        text: "Works seamlessly on Linux and Android.",
        helpful: 4,
        unhelpful: 0,
        createdAt: "2026-06-01T00:00:00Z"
      }
    ],
    editRequests: [
      {
        id: "er-1",
        appId: "bitwarden",
        status: "open",
        submitter: { uid: "user-2", displayName: "Bob" },
        changes: { version: "2026.5.1", reason: "Bump latest patch version" },
        originalSnapshot: { version: "2026.5.0" },
        approvals: [],
        createdAt: "2026-06-02T00:00:00Z"
      }
    ],
    comments: new Map([["er-1", [{ id: "c-1", authorUid: "user-1", authorName: "Alice", text: "Looks accurate!", createdAt: "2026-06-02T01:00:00Z" }]]]),
    versions: [
      {
        id: "ver-1",
        versionNumber: 1,
        type: "initial",
        commitMessage: "Initial catalog import",
        authorName: "OpenLib Team",
        changes: { version: { old: null, new: "2026.5.0" } },
        fullSnapshot: { version: "2026.5.0", name: "Bitwarden" },
        createdAt: "2026-05-01T00:00:00Z"
      }
    ],
    roleApps: [],
    claims: []
  };

  const appsService = {
    async listApps() { return { apps: state.apps }; },
    async getAppById(_req, _cfg, id) {
      const app = state.apps.find((a) => a.id === id);
      if (!app) {
        const err = new Error("App not found");
        err.status = 404;
        throw err;
      }
      return { app };
    },
    async listAppVersions() { return { versions: state.versions }; },
    async restoreVersion(_req, _cfg, appId, versionId) {
      return { restored: true, appId, versionId };
    },
    async trackAppMetric() { return { ok: true }; }
  };

  const socialService = {
    async listAppReviews() { return { reviews: state.reviews }; },
    async getUserReviewForApp() { return { review: null }; },
    async createAppReview(_req, _cfg, appId, body) {
      const rev = { id: `rev-${state.reviews.length + 1}`, appId, authorUid: "u-test", authorName: "Tester", ...body, helpful: 0, unhelpful: 0, createdAt: new Date().toISOString() };
      state.reviews.push(rev);
      return { review: rev };
    },
    async toggleReviewVote(_req, _cfg, reviewId, body) {
      return { ok: true, reviewId, type: body.type };
    },
    async toggleAppVote(_req, _cfg, appId, body) {
      state.votes.set(appId, body.type);
      return { ok: true, voteType: body.type, likes: 151, dislikes: 2 };
    },
    async getUserAppVote(_req, _cfg, appId) { return { voteType: state.votes.get(appId) || null }; },
    async toggleBookmark(_req, _cfg, appId) {
      const has = state.bookmarks.has(appId);
      if (has) state.bookmarks.delete(appId); else state.bookmarks.add(appId);
      return { bookmarked: !has };
    },
    async getBookmarkStatus(_req, _cfg, appId) { return { bookmarked: state.bookmarks.has(appId) }; },
    async listBookmarks() { return { bookmarks: [...state.bookmarks] }; },
    async listComments(_req, _cfg, { editRequestId }) { return { comments: state.comments.get(editRequestId) || [] }; },
    async addComment(_req, _cfg, { editRequestId, text }) {
      const list = state.comments.get(editRequestId) || [];
      const item = { id: `c-${list.length + 1}`, authorName: "Tester", text, createdAt: new Date().toISOString() };
      list.push(item);
      state.comments.set(editRequestId, list);
      return { comment: item };
    }
  };

  const moderationService = {
    async listEditRequests(_req, _cfg, { appId }) {
      return { editRequests: state.editRequests.filter((e) => !appId || e.appId === appId) };
    },
    async createEditRequest(_req, _cfg, body) {
      const er = { id: `er-${state.editRequests.length + 1}`, ...body, status: "open", createdAt: new Date().toISOString() };
      state.editRequests.push(er);
      return { editRequest: er };
    },
    async mergeEditRequest(_req, _cfg, id) {
      const er = state.editRequests.find((e) => e.id === id);
      if (er) er.status = "merged";
      return { editRequest: er };
    },
    async listRoleApplications() { return { applications: state.roleApps }; },
    async submitRoleApplication(_req, _cfg, body) {
      const item = { id: `ra-${state.roleApps.length + 1}`, ...body, status: "pending", createdAt: new Date().toISOString() };
      state.roleApps.push(item);
      return { application: item };
    },
    async submitOwnershipClaim(_req, _cfg, body) {
      const item = { id: `claim-${state.claims.length + 1}`, ...body, status: "pending" };
      state.claims.push(item);
      return { claim: item };
    }
  };

  const server = createApp({ config, authService: {}, appsService, socialService, moderationService });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((r) => server.close(r))
      });
    });
  });
}

test("Phase 3 SSR pages render Swiss Archival Index layout, JSON-LD, canonicals, and handle 404s", async () => {
  const srv = await startPhase3Server();
  try {
    // 1. /app/bitwarden
    const appRes = await fetch(`${srv.baseUrl}/app/bitwarden`);
    assert.equal(appRes.status, 200);
    const appHtml = await appRes.text();
    assert.match(appHtml, /<h1[^>]*>Bitwarden<\/h1>/);
    assert.match(appHtml, /\/css\/tokens\.css/);
    assert.match(appHtml, /\/js\/pages\/app-detail-entry\.js/);
    assert.match(appHtml, /"SoftwareApplication"/);
    assert.match(appHtml, /id="lightbox-dialog"/);
    assert.match(appHtml, /flatpak install flathub com\.bitwarden\.desktop/);
    assert.match(appHtml, /Embed Live OpenLib Badge/);
    assert.match(appHtml, /Compare vs 1Password/);
    assert.match(appHtml, /Similar Open-Source Apps/);
    assert.doesNotMatch(appHtml, /openlib-ad-slot/);
    assert.doesNotMatch(appHtml, /script\.js\?v=/);

    // 2. App subviews preserve canonical /app/:id & render interactive toolbars
    for (const [sub, pattern] of [
      ["reviews", /id="reviews-sort-select"/],
      ["edit-requests", /data-er-status="merged"/],
      ["versions", /Immutable version snapshots/]
    ]) {
      const res = await fetch(`${srv.baseUrl}/app/bitwarden/${sub}`);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.match(html, /<link rel="canonical" id="canonical-url" href="https:\/\/www\.openlib\.online\/app\/bitwarden">/);
      assert.match(html, pattern);
    }

    // 3. Unknown app & subview return strict 404 + noindex
    for (const miss of ["/app/no-such-app", "/app/no-such-app/reviews", "/compare/invalid", "/compare/unknown-vs-other"]) {
      const r = await fetch(`${srv.baseUrl}${miss}`);
      assert.equal(r.status, 404, `Expected 404 for ${miss}`);
      assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
    }

    // 4. /compare/bitwarden-vs-1password
    const cmpRes = await fetch(`${srv.baseUrl}/compare/bitwarden-vs-1password`);
    assert.equal(cmpRes.status, 200);
    const cmpHtml = await cmpRes.text();
    assert.match(cmpHtml, /Bitwarden vs 1Password/);
    assert.match(cmpHtml, /Feature &amp; Policy Breakdown/);
    assert.match(cmpHtml, /id="compare-switcher-form"/);
    assert.match(cmpHtml, /\/js\/pages\/compare-entry\.js/);

    // 5. /rankings
    const rankRes = await fetch(`${srv.baseUrl}/rankings`);
    assert.equal(rankRes.status, 200);
    const rankHtml = await rankRes.text();
    assert.match(rankHtml, /"ItemList"/);
    assert.match(rankHtml, /id="rankings-table"/);
    assert.match(rankHtml, /Bitwarden/);
    assert.match(rankHtml, /\/js\/pages\/rankings-entry\.js/);

    // 6. /trending & period query
    const trendRes = await fetch(`${srv.baseUrl}/trending?period=today`);
    assert.equal(trendRes.status, 200);
    const trendHtml = await trendRes.text();
    assert.match(trendHtml, /data-period="today"[^>]*aria-selected="true"/);
    assert.match(trendHtml, /class="app-grid" id="trending-grid"/);
    assert.match(trendHtml, /\/js\/pages\/trending-entry\.js/);

    // 7. /roles
    const rolesRes = await fetch(`${srv.baseUrl}/roles`);
    assert.equal(rolesRes.status, 200);
    const rolesHtml = await rolesRes.text();
    for (const tier of ["User", "Contributor", "Maintainer", "OpenLib Team", "Admin"]) {
      assert.ok(rolesHtml.includes(tier), `Missing role tier: ${tier}`);
    }
    assert.match(rolesHtml, /id="roles-account-panel"/);
    assert.match(rolesHtml, /\/js\/pages\/roles-entry\.js/);
  } finally {
    await srv.close();
  }
});

test("Phase 3 API routes preserve social, edit-request, version, claim, and role contracts", async () => {
  const srv = await startPhase3Server();
  try {
    const revList = await fetch(`${srv.baseUrl}/api/apps/bitwarden/reviews`).then((r) => r.json());
    assert.equal(revList.reviews.length, 1);

    const voteRes = await fetch(`${srv.baseUrl}/api/apps/bitwarden/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "like" })
    });
    assert.equal(voteRes.status, 200);
    assert.equal((await voteRes.json()).likes, 151);

    const erRes = await fetch(`${srv.baseUrl}/api/apps/bitwarden/edit-requests`).then((r) => r.json());
    assert.equal(erRes.editRequests[0].status, "open");

    const mergeRes = await fetch(`${srv.baseUrl}/api/edit-requests/er-1/merge`, { method: "POST" });
    assert.equal(mergeRes.status, 200);
    assert.equal((await mergeRes.json()).editRequest.status, "merged");

    const verRes = await fetch(`${srv.baseUrl}/api/apps/bitwarden/versions`).then((r) => r.json());
    assert.equal(verRes.versions[0].versionNumber, 1);

    const roleRes = await fetch(`${srv.baseUrl}/api/role-applications`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetRole: "maintainer", message: "Active OSS contributor" })
    });
    assert.equal(roleRes.status, 201);
  } finally {
    await srv.close();
  }
});

test("Phase 3 client modules parse as ES modules with valid Tabler icons, zero secrets, and zero raw CSS hex outside tokens.css", () => {
  const publicDir = path.resolve(__dirname, "..", "public");
  const jsFiles = [
    "js/core/bootstrap.js",
    "js/core/utils.js",
    "js/features/app-diff.js",
    "js/features/reviews-widget.js",
    "js/features/edit-request-modal.js",
    "js/pages/app-detail-entry.js",
    "js/pages/compare-entry.js",
    "js/pages/rankings-entry.js",
    "js/pages/trending-entry.js",
    "js/pages/roles-entry.js"
  ];

  for (const rel of jsFiles) {
    const src = fs.readFileSync(path.join(publicDir, rel), "utf8");
    execFileSync(process.execPath, ["--input-type=module", "--check"], { input: src, stdio: ["pipe", "pipe", "pipe"] });
    assert.doesNotMatch(src, /firebase-config|firebase-db|gstatic\.com\/firebasejs/i, `${rel} must not depend on Firebase`);
    assert.doesNotMatch(src, /SERVICE_ROLE_KEY|R2_SECRET_ACCESS_KEY|service_role/i, `${rel} must not expose secrets`);

    const matches = src.matchAll(/\/assets\/tabler-icons-3\.44\.0\/icons\/outline\/([a-z0-9-]+)\.svg/g);
    for (const m of matches) {
      assert.ok(fs.existsSync(path.join(publicDir, "assets/tabler-icons-3.44.0/icons/outline", `${m[1]}.svg`)), `Missing Tabler SVG ${m[1]}.svg in ${rel}`);
    }
  }

  for (const cssFile of ["base.css", "components.css", "pages.css"]) {
    const css = fs.readFileSync(path.join(publicDir, "css", cssFile), "utf8");
    assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, `${cssFile} must use CSS variables instead of raw hex colors`);
  }
});
