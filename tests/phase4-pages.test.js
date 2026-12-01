const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");
const test = require("node:test");
const { execFileSync } = require("node:child_process");

const { loadConfig } = require("../server/config");
const { createApp } = require("../server/app");

function startPhase4TestServer() {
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
    orgs: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Privacy Tools Collective",
        description: "Community-run open privacy projects.",
        website: "https://privacy.example.org",
        ownerId: "user-admin",
        verified: true,
        members: [{ uid: "user-admin", displayName: "Alice Admin", role: "owner" }],
        createdAt: "2026-01-01T00:00:00Z"
      }
    ],
    submissions: [
      {
        id: "sub-1",
        name: "Signal Desktop",
        category: "Communication",
        description: "Encrypted desktop messenger.",
        license: "AGPL-3.0",
        platforms: ["Linux", "Windows", "macOS"],
        status: "pending",
        createdAt: "2026-06-01T00:00:00Z"
      }
    ],
    teamConfig: {
      displayName: "OpenLib",
      bio: "Curated open-source software discovery index.",
      website: "https://www.openlib.online",
      github: "https://github.com/openlib",
      established: "2025"
    }
  };

  const appsService = {
    async listApps() {
      return {
        apps: [
          {
            id: "bitwarden",
            name: "Bitwarden",
            category: "Privacy",
            license: "GPL-3.0",
            ownerType: "openlib-team",
            moderationStatus: "active",
            platforms: ["Linux"],
            likes: 10,
            views: 100
          }
        ]
      };
    },
    async getAppById() { return { app: null }; }
  };

  const orgsService = {
    async listOrganizations() { return { organizations: state.orgs }; },
    async getOrganization(_req, _cfg, id) {
      const organization = state.orgs.find((o) => o.id === id) || null;
      return { organization };
    },
    async createOrganization(_req, _cfg, body) {
      const organization = { id: "22222222-2222-4222-8222-222222222222", ...body, members: [], createdAt: new Date().toISOString() };
      state.orgs.push(organization);
      return { organization };
    },
    async getTaxonomy() { return { taxonomy: { categories: [{ name: "Privacy", subcategories: ["Password Managers"] }] } }; }
  };

  const moderationService = {
    async getOpenLibConfig() { return { profile: state.teamConfig }; },
    async listTeamMembers() {
      return { members: [{ uid: "user-admin", displayName: "Alice Admin", role: "admin", verified: true }] };
    },
    async getTeamStats() { return { memberCount: 1, adminCount: 1, teamCount: 0, appsCurated: 1, totalApps: 1 }; },
    async listSubmissions() { return { submissions: state.submissions }; }
  };

  const authService = {
    async checkAdminAuthorization() {
      return { authorized: true, role: "admin", isAdmin: true, isSiteAdmin: true, canModerateContent: true };
    },
    async resolveUidProfile() {
      return { resolvedUuid: "user-admin", userRecord: { uid: "user-admin", displayName: "Alice Admin", role: "admin" } };
    }
  };

  const server = createApp({ config, authService, appsService, orgsService, moderationService });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((r) => server.close(r))
      });
    });
  });
}

test("Phase 4 remaining 6 routes + /auth/callback render Swiss Archival Index SSR shell and security headers", async () => {
  const srv = await startPhase4TestServer();
  try {
    for (const [route, expectedEntry, expectedNoindex] of [
      ["/profile", "/js/pages/profile-entry.js", true],
      ["/profile/user-admin", "/js/pages/profile-entry.js", false],
      ["/org", "/js/pages/org-entry.js", false],
      ["/org/11111111-1111-4111-8111-111111111111", "/js/pages/org-entry.js", false],
      ["/team", "/js/pages/team-entry.js", false],
      ["/verify", "/js/pages/verify-entry.js", true],
      ["/team/manage", "/js/pages/team-manage-entry.js", true],
      ["/admin", "/js/pages/admin-entry.js", true],
      ["/auth/callback", "/js/pages/auth-callback-entry.js", true]
    ]) {
      const res = await fetch(`${srv.baseUrl}${route}`);
      assert.equal(res.status, 200, `Expected 200 for ${route}`);
      const html = await res.text();
      assert.match(html, /\/css\/tokens\.css/);
      assert.match(html, /\/css\/pages\.css/);
      assert.ok(html.includes(expectedEntry), `Missing ${expectedEntry} on ${route}`);
      assert.doesNotMatch(html, /styles\.css/, `Legacy stylesheet leaked on ${route}`);
      assert.doesNotMatch(html, /script\.js\?v=/, `Legacy bundle leaked on ${route}`);
      assert.doesNotMatch(html, /openlib-ad-slot/, `Ad slot leaked on ${route}`);
      const csp = res.headers.get("content-security-policy") || "";
      assert.match(csp, /youtube-nocookie\.com/);
      assert.match(csp, /frame-ancestors 'self'/);
      if (expectedNoindex) {
        assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow", `Missing noindex header on ${route}`);
        assert.match(html, /content="noindex, nofollow"/);
      } else {
        assert.equal(res.headers.get("x-robots-tag"), null, `Unexpected noindex header on ${route}`);
      }
    }

    // /team renders server-side curated listing preview
    const teamHtml = await fetch(`${srv.baseUrl}/team`).then((r) => r.text());
    assert.match(teamHtml, /Recently Curated Listings/);
    assert.match(teamHtml, /Bitwarden/);
  } finally {
    await srv.close();
  }
});

test("Phase 4 client modules parse cleanly as ES modules with valid Tabler icons and zero secrets", () => {
  const publicDir = path.resolve(__dirname, "..", "public");
  const jsFiles = [
    "js/core/auth.js",
    "js/features/submissions-panel.js",
    "js/pages/profile-entry.js",
    "js/pages/org-entry.js",
    "js/pages/team-entry.js",
    "js/pages/verify-entry.js",
    "js/pages/team-manage-entry.js",
    "js/pages/admin-entry.js",
    "js/pages/auth-callback-entry.js"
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
    assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, `${cssFile} must not contain raw hex literals`);
  }
});
