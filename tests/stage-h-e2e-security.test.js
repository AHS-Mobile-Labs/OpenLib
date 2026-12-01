const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const { loadConfig } = require("../server/config");
const { createApp } = require("../server/app");
const { createAuthService } = require("../server/auth-service");
const { createAppsService } = require("../server/apps-service");
const { createOrgsService } = require("../server/orgs-service");

const ADMIN_UUID = "0afd76cd-547d-4344-b0a4-a4e38429aa03";
const OWNER_UUID = "e57004dd-c4c5-43b5-887a-65313b9bdeae";
const OTHER_UUID = "458b8352-5e3a-4eda-b611-c2481ae302c1";

function makeStageHMockPlatform() {
  const apps = new Map([
    [
      "alpha-editor",
      {
        id: "alpha-editor",
        name: "Alpha Editor",
        description: "Fast FOSS code editor",
        category: "Developer Tools",
        owner_type: "user",
        owner_user_id: OWNER_UUID,
        moderation_status: "active",
        views: 10,
        downloads: 5,
        opens: 2,
        likes: 12,
        dislikes: 0,
        created_at: "2026-06-01T00:00:00Z",
        updated_at: "2026-06-01T00:00:00Z"
      }
    ]
  ]);
  const appViews = [];
  const appDownloads = [];
  const appOpens = [];
  const userActivity = [];
  const configTable = new Map();
  const organizations = new Map();
  const orgMembers = [];

  const profiles = new Map([
    [ADMIN_UUID, { id: ADMIN_UUID, display_name: "Javed Saifi", email: "admin@openlib.test" }],
    [OWNER_UUID, { id: OWNER_UUID, display_name: "Ameer Hamza", email: "owner@openlib.test" }],
    [OTHER_UUID, { id: OTHER_UUID, display_name: "Yuvraj Das", email: "member@openlib.test" }]
  ]);
  const userRecords = new Map([
    [ADMIN_UUID, { profile_id: ADMIN_UUID, role: "admin", activity: {} }],
    [OWNER_UUID, { profile_id: OWNER_UUID, role: "user", activity: {} }],
    [OTHER_UUID, { profile_id: OTHER_UUID, role: "user", activity: {} }]
  ]);
  const aliases = [
    { firebase_uid: "N4089l5sHicftNJFoLyV7WpNjS32", supabase_user_id: OWNER_UUID, alias_type: "historical_merged" }
  ];

  function rowsFor(table) {
    if (table === "apps") return Array.from(apps.values());
    if (table === "app_views") return appViews;
    if (table === "app_downloads") return appDownloads;
    if (table === "app_opens") return appOpens;
    if (table === "user_activity") return userActivity;
    if (table === "config") return Array.from(configTable.values());
    if (table === "organizations") return Array.from(organizations.values());
    if (table === "organization_members") return orgMembers;
    if (table === "profiles") return Array.from(profiles.values());
    if (table === "user_records") return Array.from(userRecords.values());
    if (table === "firebase_uid_aliases") return aliases;
    return [];
  }

  function buildQuery(table) {
    const st = { filters: [], head: false, limitN: null, op: "select", payload: null, singleMode: null };
    const b = {
      select(_c = "*", opts = {}) { if (opts?.head) st.head = true; return b; },
      eq(col, val) { st.filters.push((r) => r[col] === val); return b; },
      in(col, vals) { st.filters.push((r) => vals.includes(r[col])); return b; },
      gte(col, val) { st.filters.push((r) => String(r[col] || "") >= val); return b; },
      order() { return b; },
      limit(n) { st.limitN = n; return b; },
      insert(payload) { st.op = "insert"; st.payload = Array.isArray(payload) ? payload[0] : payload; return b; },
      upsert(payload) { st.op = "upsert"; st.payload = payload; return b; },
      update(payload) { st.op = "update"; st.payload = payload; return b; },
      delete() { st.op = "delete"; return b; },
      single() { st.singleMode = "single"; return exec(); },
      maybeSingle() { st.singleMode = "maybeSingle"; return exec(); },
      then(res, rej) { return exec().then(res, rej); }
    };

    async function exec() {
      if (st.op === "select") {
        let rows = rowsFor(table).filter((r) => st.filters.every((f) => f(r))).map((r) => ({ ...r }));
        if (st.limitN !== null) rows = rows.slice(0, st.limitN);
        if (st.head) return { data: null, count: rows.length, error: null };
        if (st.singleMode === "single") return rows.length ? { data: rows[0], error: null } : { data: null, error: { message: "Not found" } };
        if (st.singleMode === "maybeSingle") return { data: rows[0] || null, error: null };
        return { data: rows, error: null };
      }

      if (st.op === "insert") {
        const now = new Date().toISOString();
        const row = { id: st.payload.id || crypto.randomUUID(), created_at: now, updated_at: now, joined_at: now, ...st.payload };
        if (table === "app_views") appViews.push(row);
        else if (table === "app_downloads") appDownloads.push(row);
        else if (table === "app_opens") appOpens.push(row);
        else if (table === "user_activity") userActivity.push(row);
        else if (table === "organizations") organizations.set(row.id, row);
        else if (table === "organization_members") orgMembers.push(row);
        return { data: st.singleMode ? { ...row } : [{ ...row }], error: null };
      }

      if (st.op === "upsert") {
        if (table === "config") {
          configTable.set(st.payload.key, { ...st.payload });
          return { data: { ...st.payload }, error: null };
        }
        if (table === "organization_members") {
          const existing = orgMembers.find(
            (m) => m.organization_id === st.payload.organization_id && m.profile_id === st.payload.profile_id
          );
          if (existing) Object.assign(existing, st.payload);
          else orgMembers.push({ ...st.payload });
          return { data: { ...st.payload }, error: null };
        }
      }

      if (st.op === "update") {
        const matched = rowsFor(table).filter((r) => st.filters.every((f) => f(r)));
        for (const r of matched) Object.assign(r, st.payload);
        return { data: matched, error: null };
      }

      if (st.op === "delete") {
        if (table === "organization_members") {
          for (let i = orgMembers.length - 1; i >= 0; i--) {
            if (st.filters.every((f) => f(orgMembers[i]))) orgMembers.splice(i, 1);
          }
        }
        return { data: [], error: null };
      }

      return { data: [], error: null };
    }
    return b;
  }

  function makeClient(callerId) {
    return {
      auth: {
        async getUser() {
          if (!callerId) return { data: { user: null }, error: { message: "Invalid" } };
          return { data: { user: { id: callerId, email: profiles.get(callerId)?.email || "" } }, error: null };
        }
      },
      from(table) { return buildQuery(table); }
    };
  }

  return {
    apps,
    createAnonClient: () => makeClient(null),
    createUserClient: (_c, t) => makeClient(t === "admin-token" ? ADMIN_UUID : t === "owner-token" ? OWNER_UUID : t === "other-token" ? OTHER_UUID : null),
    createServiceClient: () => makeClient(null)
  };
}

async function startServer(platform) {
  const config = loadConfig({
    PORT: "0",
    AUTH_BACKEND: "supabase",
    SUPABASE_URL: "https://pozsmrjgphqjtlvxwkjd.supabase.co",
    SUPABASE_ANON_KEY: "anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
    R2_SECRET_ACCESS_KEY: "r2-super-secret-value"
  });
  const authService = createAuthService({
    createUserClient: platform.createUserClient,
    createServiceClient: platform.createServiceClient
  });
  const appsService = createAppsService({
    createAnonClient: platform.createAnonClient,
    createUserClient: platform.createUserClient,
    createServiceClient: platform.createServiceClient,
    authService
  });
  const orgsService = createOrgsService({
    createAnonClient: platform.createAnonClient,
    createUserClient: platform.createUserClient,
    createServiceClient: platform.createServiceClient,
    authService
  });
  const server = createApp({ config, authService, appsService, orgsService });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((r) => server.close(r))
  };
}

test("Stage H telemetry, taxonomy, and organization lifecycle with alias support", async () => {
  const platform = makeStageHMockPlatform();
  const srv = await startServer(platform);
  try {
    // 1. Telemetry: views & opens deduplicated per hour for authenticated caller; downloads increment + weekly count
    const v1 = await fetch(`${srv.baseUrl}/api/apps/alpha-editor/views`, {
      method: "POST",
      headers: { Authorization: "Bearer owner-token" }
    });
    assert.deepEqual(await v1.json(), { incremented: true, views: 11 });

    const v2 = await fetch(`${srv.baseUrl}/api/apps/alpha-editor/views`, {
      method: "POST",
      headers: { Authorization: "Bearer owner-token" }
    });
    assert.deepEqual(await v2.json(), { incremented: false, views: 11 });

    const dlAnon = await fetch(`${srv.baseUrl}/api/apps/alpha-editor/downloads`, { method: "POST" });
    assert.deepEqual(await dlAnon.json(), { downloads: 6 });

    const wk = await fetch(`${srv.baseUrl}/api/apps/alpha-editor/downloads/weekly`);
    assert.deepEqual(await wk.json(), { count: 1 });

    const op1 = await fetch(`${srv.baseUrl}/api/apps/alpha-editor/opens`, {
      method: "POST",
      headers: { Authorization: "Bearer owner-token" }
    });
    assert.deepEqual(await op1.json(), { incremented: true, opens: 3 });

    // 2. Taxonomy: non-admin denied (403); admin succeeds
    const nonAdminTax = await fetch(`${srv.baseUrl}/api/taxonomy`, {
      method: "PATCH",
      headers: { Authorization: "Bearer owner-token", "Content-Type": "application/json" },
      body: JSON.stringify({ categories: [{ name: "Developer Tools", subcategories: ["Editors"] }] })
    });
    assert.equal(nonAdminTax.status, 403);

    const adminTax = await fetch(`${srv.baseUrl}/api/taxonomy`, {
      method: "PATCH",
      headers: { Authorization: "Bearer admin-token", "Content-Type": "application/json" },
      body: JSON.stringify({ categories: [{ name: "Developer Tools", subcategories: ["Editors", "CLI"] }] })
    });
    assert.equal(adminTax.status, 200);
    const getTax = await fetch(`${srv.baseUrl}/api/taxonomy`);
    assert.equal((await getTax.json()).taxonomy.categories[0].subcategories.length, 2);

    // 3. Organizations: create -> alias lookup -> add/remove member -> transfer ownership & corporate transfer
    const orgCreate = await fetch(`${srv.baseUrl}/api/organizations`, {
      method: "POST",
      headers: { Authorization: "Bearer owner-token", "Content-Type": "application/json" },
      body: JSON.stringify({ name: "LibreLabs", description: "Open source studio", website: "https://librelabs.example.org" })
    });
    assert.equal(orgCreate.status, 201);
    const org = (await orgCreate.json()).organization;
    assert.equal(org.slug, "librelabs");

    const userOrgsAlias = await fetch(`${srv.baseUrl}/api/organizations?userId=N4089l5sHicftNJFoLyV7WpNjS32`);
    assert.equal((await userOrgsAlias.json()).organizations.length, 1);

    const addMem = await fetch(`${srv.baseUrl}/api/organizations/${org.id}/members`, {
      method: "POST",
      headers: { Authorization: "Bearer owner-token", "Content-Type": "application/json" },
      body: JSON.stringify({ email: "member@openlib.test", role: "maintainer" })
    });
    assert.equal(addMem.status, 201);
    assert.equal((await addMem.json()).organization.members.length, 2);

    // Non-owner cannot remove members or transfer ownership (403)
    const forbTrans = await fetch(`${srv.baseUrl}/api/organizations/${org.id}/transfer`, {
      method: "POST",
      headers: { Authorization: "Bearer other-token", "Content-Type": "application/json" },
      body: JSON.stringify({ newOwnerUid: OTHER_UUID })
    });
    assert.equal(forbTrans.status, 403);

    const xfer = await fetch(`${srv.baseUrl}/api/organizations/${org.id}/transfer`, {
      method: "POST",
      headers: { Authorization: "Bearer owner-token", "Content-Type": "application/json" },
      body: JSON.stringify({ newOwnerUid: OTHER_UUID })
    });
    assert.equal(xfer.status, 200);
    assert.equal((await xfer.json()).organization.ownerId, OTHER_UUID);

    const rmMem = await fetch(`${srv.baseUrl}/api/organizations/${org.id}/members/N4089l5sHicftNJFoLyV7WpNjS32`, {
      method: "DELETE",
      headers: { Authorization: "Bearer other-token" }
    });
    assert.equal(rmMem.status, 200);
    assert.equal((await rmMem.json()).organization.members.length, 1);
  } finally {
    await srv.close();
  }
});

test("Stage H SEO metadata, structured data, sitemap, robots.txt, public pages, and security hygiene", async () => {
  const platform = makeStageHMockPlatform();
  const srv = await startServer(platform);
  try {
    // Public pages & SEO routes
    const homeRes = await fetch(`${srv.baseUrl}/`);
    assert.equal(homeRes.status, 200);
    const html = await homeRes.text();
    assert.match(html, /<link rel="canonical" id="canonical-url" href="https:\/\/www\.openlib\.online\/">/);
    assert.match(html, /<meta property="og:title"/);
    assert.match(html, /<meta name="twitter:card" content="summary_large_image"/);
    assert.doesNotMatch(html, /firestore\.googleapis\.com/);

    const ldMatch = html.match(/<script id="jsonld" type="application\/ld\+json">([\s\S]*?)<\/script>/);
    assert.ok(ldMatch, "Missing JSON-LD block in index.html");
    const jsonld = JSON.parse(ldMatch[1]);
    assert.ok(Array.isArray(jsonld["@graph"]) && jsonld["@graph"].length >= 3);

    const robotsRes = await fetch(`${srv.baseUrl}/robots.txt`);
    assert.equal(robotsRes.status, 200);
    const robots = await robotsRes.text();
    assert.match(robots, /Disallow: \/admin/);
    assert.match(robots, /Sitemap: https:\/\/www\.openlib\.online\/sitemap\.xml/);

    const sitemapRes = await fetch(`${srv.baseUrl}/sitemap.xml`);
    assert.equal(sitemapRes.status, 200);
    const sitemap = await sitemapRes.text();
    assert.match(sitemap, /<urlset[\s>]/);
    assert.match(sitemap, /https:\/\/www\.openlib\.online\//);

    for (const staticPath of ["/docs/", "/docs/getting-started", "/privacy.txt", "/terms.txt", "/manifest.webmanifest", "/version.json", "/vendor/supabase.js", "/app/alpha-editor"]) {
      const r = await fetch(`${srv.baseUrl}${staticPath}`);
      assert.equal(r.status, 200, `Expected 200 for ${staticPath}, got ${r.status}`);
      assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    }

    // Security checks: block dotfiles, path traversal, source leaks, and zero Firebase CDN runtime refs
    for (const badPath of ["/.env", "/.gitignore", "/../../package.json", "/package.json", "/server/config.js"]) {
      const r = await fetch(`${srv.baseUrl}${badPath}`);
      assert.ok([400, 403, 404].includes(r.status), `Expected blocked status for ${badPath}, got ${r.status}`);
    }

    const publicDir = path.resolve(__dirname, "..", "public");
    for (const fileName of ["index.html", "script.js", "firebase-config.js", "firebase-db.js", "version-check.js", "supabase-client.js"]) {
      const txt = fs.readFileSync(path.join(publicDir, fileName), "utf8");
      assert.doesNotMatch(txt, /gstatic\.com\/firebasejs/, `${fileName} must not import gstatic Firebase CDN`);
      assert.doesNotMatch(txt, /SERVICE_ROLE_KEY|R2_SECRET_ACCESS_KEY|R2_ACCESS_KEY_ID|cfat_/);
    }

    // Latency & Cache-Control sanity check
    const latencies = [];
    for (let i = 0; i < 10; i++) {
      const t0 = performance.now();
      const r = await fetch(`${srv.baseUrl}/api/apps`);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("cache-control"), "no-store");
      latencies.push(performance.now() - t0);
    }
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.floor(latencies.length * 0.95)];
    assert.ok(p95 < 250, `Expected local mock p95 < 250ms, got ${p95.toFixed(2)}ms`);
  } finally {
    await srv.close();
  }
});
