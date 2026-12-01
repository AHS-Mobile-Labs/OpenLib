const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const { loadConfig } = require("../server/config");
const { createApp } = require("../server/app");
const { createAuthService } = require("../server/auth-service");
const { createAppsService } = require("../server/apps-service");

const ADMIN_UUID = "0afd76cd-547d-4344-b0a4-a4e38429aa03";
const OWNER_UUID = "e57004dd-c4c5-43b5-887a-65313b9bdeae";
const OTHER_USER_UUID = "458b8352-5e3a-4eda-b611-c2481ae302c1";

function makeMockPlatform() {
  const apps = new Map([
    ["seed-alpha", {
      id: "seed-alpha", name: "Alpha Editor", description: "Fast FOSS code editor", full_description: "",
      uses: "Coding", alternative: "VS Code", category: "Developer Tools", subcategory: "Editors",
      logo: "/assets/pwa-icon.svg", screenshots: [], platforms: ["Linux", "macOS"], tags: ["editor", "ide"],
      features: ["Syntax highlight"], install_methods: [], comparison_data: null, system_requirements: "",
      file_size: "12 MB", version: "2.1.0", license: "MIT", developer: "Alpha Org", developer_url: "",
      maintainer: "Alpha", website: "https://example.org/alpha", docs: "", download: "", source: "https://github.com/example/alpha",
      youtube: "", owner_type: "user", owner_user_id: OWNER_UUID, owner_org_id: null, added_by_uid: OWNER_UUID,
      added_by_meta: { type: "user", uid: OWNER_UUID }, submitted_by_uid: OWNER_UUID, submitted_by_name: "Ameer",
      open_source_verified: true, is_verified_legacy: null, moderation_status: "active",
      moderated_by: null, moderated_at: null, moderation_reason: null, suspend_until: null,
      likes: 40, dislikes: 1, views: 500, opens: 50, downloads: 120, avg_rating: 4.8, review_count: 10,
      created_at: "2026-06-01T00:00:00Z", updated_at: "2026-06-01T00:00:00Z"
    }],
    ["seed-beta", {
      id: "seed-beta", name: "Beta Notes", description: "Private markdown notes", full_description: "",
      uses: "Notes", alternative: "Notion", category: "Productivity", subcategory: "Notes",
      logo: "", screenshots: [], platforms: ["Linux", "Windows"], tags: ["notes"],
      features: [], install_methods: [], comparison_data: null, system_requirements: "",
      file_size: "5 MB", version: "1.0.0", license: "GPL-3.0", developer: "Beta", developer_url: "",
      maintainer: "Beta", website: "https://example.org/beta", docs: "", download: "", source: "",
      youtube: "", owner_type: "openlib-team", owner_user_id: ADMIN_UUID, owner_org_id: null, added_by_uid: ADMIN_UUID,
      added_by_meta: { type: "openlib-team", uid: ADMIN_UUID }, submitted_by_uid: ADMIN_UUID, submitted_by_name: "Javed",
      open_source_verified: false, is_verified_legacy: null, moderation_status: "active",
      moderated_by: null, moderated_at: null, moderation_reason: null, suspend_until: null,
      likes: 15, dislikes: 0, views: 200, opens: 10, downloads: 30, avg_rating: 4.2, review_count: 3,
      created_at: "2026-06-10T00:00:00Z", updated_at: "2026-06-10T00:00:00Z"
    }],
    ["seed-restricted", {
      id: "seed-restricted", name: "Restricted App", description: "Hidden from public", full_description: "",
      uses: "", alternative: "", category: "Utilities", subcategory: "General",
      logo: "", screenshots: [], platforms: ["Linux"], tags: [], features: [], install_methods: [],
      comparison_data: null, system_requirements: "", file_size: "", version: "0.1.0", license: "MIT",
      developer: "", developer_url: "", maintainer: "", website: "", docs: "", download: "", source: "", youtube: "",
      owner_type: "user", owner_user_id: OWNER_UUID, owner_org_id: null, added_by_uid: OWNER_UUID,
      added_by_meta: null, submitted_by_uid: OWNER_UUID, submitted_by_name: "Ameer",
      open_source_verified: false, is_verified_legacy: null, moderation_status: "restricted",
      moderated_by: ADMIN_UUID, moderated_at: "2026-06-11T00:00:00Z", moderation_reason: "Review", suspend_until: null,
      likes: 0, dislikes: 0, views: 0, opens: 0, downloads: 0, avg_rating: 0, review_count: 0,
      created_at: "2026-06-11T00:00:00Z", updated_at: "2026-06-11T00:00:00Z"
    }]
  ]);

  const versions = new Map([
    ["seed-alpha-v1", {
      id: "11111111-1111-4111-8111-111111111111", legacy_doc_id: null, app_id: "seed-alpha",
      version_number: 1, type: "initial", summary: "Initial app listing", commit_message: "Initial app listing",
      edit_request_id: null, author_uid: OWNER_UUID, author_name: "Ameer", author_photo: "",
      changes: {}, full_snapshot: { name: "Alpha Editor", version: "2.1.0", category: "Developer Tools", description: "Fast FOSS code editor" },
      created_at: "2026-06-01T00:00:00Z"
    }]
  ]);

  const profiles = new Map([
    [ADMIN_UUID, { id: ADMIN_UUID, display_name: "Javed Saifi", photo_url: "" }],
    [OWNER_UUID, { id: OWNER_UUID, display_name: "Ameer Hamza Saifi", photo_url: "" }],
    [OTHER_USER_UUID, { id: OTHER_USER_UUID, display_name: "Yuvraj Das", photo_url: "" }]
  ]);

  const userRecords = new Map([
    [ADMIN_UUID, { profile_id: ADMIN_UUID, role: "admin", display_name: "Javed Saifi", photo_url: "" }],
    [OWNER_UUID, { profile_id: OWNER_UUID, role: "user", display_name: "Ameer Hamza Saifi", photo_url: "" }],
    [OTHER_USER_UUID, { profile_id: OTHER_USER_UUID, role: "user", display_name: "Yuvraj Das", photo_url: "" }]
  ]);

  const aliases = [
    { firebase_uid: "N4089l5sHicftNJFoLyV7WpNjS32", supabase_user_id: OWNER_UUID, alias_type: "historical_merged" },
    { firebase_uid: "Rrmi0YkDIiU4qJKafAhShcueORG2", supabase_user_id: OWNER_UUID, alias_type: "primary" }
  ];

  function roleForCaller(callerId) {
    return callerId ? (userRecords.get(callerId)?.role || "user") : "anonymous";
  }

  function queryTable(table, callerId, isService) {
    let rows = [];
    if (table === "apps") {
      rows = [...apps.values()].map((r) => ({ ...r }));
      if (!isService && !["admin", "openlib-team", "maintainer"].includes(roleForCaller(callerId))) {
        rows = rows.filter((r) => r.moderation_status === "active");
      }
    } else if (table === "app_versions") {
      rows = [...versions.values()].map((r) => ({ ...r }));
    } else if (table === "profiles") {
      rows = [...profiles.values()].map((r) => ({ ...r }));
    } else if (table === "user_records") {
      rows = [...userRecords.values()].map((r) => ({ ...r }));
    } else if (table === "firebase_uid_aliases") {
      rows = aliases.map((r) => ({ ...r }));
    }

    const filters = [];
    const orders = [];
    let limitN = null;
    let insertObj = null;
    let updateObj = null;

    const applyFilters = () => rows.filter((r) => filters.every((fn) => fn(r)));

    const chain = {
      select() { return chain; },
      eq(col, val) { filters.push((r) => r[col] === val); return chain; },
      contains(col, arr) { filters.push((r) => Array.isArray(r[col]) && arr.every((v) => r[col].includes(v))); return chain; },
      or(expr) {
        // Handle `owner_user_id.eq.X,added_by_uid.eq.X`
        const parts = expr.split(",").map((p) => p.split(".eq."));
        filters.push((r) => parts.some(([col, val]) => r[col] === val));
        return chain;
      },
      order(col, { ascending = true } = {}) { orders.push({ col, ascending }); return chain; },
      limit(n) { limitN = n; return chain; },
      insert(obj) { insertObj = obj; return chain; },
      update(obj) { updateObj = obj; return chain; },
      async maybeSingle() {
        const res = await chain.then((x) => x);
        return { data: res.data?.[0] || null, error: res.error };
      },
      async single() {
        if (insertObj) {
          if (table === "apps") {
            if (apps.has(insertObj.id)) return { data: null, error: { code: "23505", message: "duplicate key" } };
            const full = {
              likes: 0, dislikes: 0, views: 0, opens: 0, downloads: 0, avg_rating: 0, review_count: 0,
              description: "", full_description: "", uses: "", alternative: "", subcategory: "General",
              logo: "", screenshots: [], platforms: [], tags: [], features: [], install_methods: [],
              comparison_data: null, system_requirements: "", file_size: "", version: "", license: "",
              developer: "", developer_url: "", maintainer: "", website: "", docs: "", download: "",
              source: "", youtube: "", ...insertObj
            };
            apps.set(full.id, full);
            return { data: { ...full }, error: null };
          }
          if (table === "app_versions") {
            const dup = [...versions.values()].some((v) => v.app_id === insertObj.app_id && v.version_number === insertObj.version_number);
            if (dup) return { data: null, error: { code: "23505", message: "duplicate version" } };
            const id = crypto.randomUUID();
            const full = { id, ...insertObj };
            versions.set(id, full);
            return { data: { ...full }, error: null };
          }
        }
        if (updateObj) {
          const matched = applyFilters();
          if (!matched.length) return { data: null, error: { message: "Not found" } };
          const target = matched[0];
          const updated = { ...target, ...updateObj };
          if (table === "apps") apps.set(target.id, updated);
          if (table === "app_versions") versions.set(target.id, updated);
          return { data: { ...updated }, error: null };
        }
        const res = await chain.then((x) => x);
        return { data: res.data?.[0] || null, error: res.error };
      },
      then(resolve) {
        let out = applyFilters();
        for (const { col, ascending } of orders.reverse()) {
          out.sort((a, b) => {
            if (a[col] === b[col]) return 0;
            return (a[col] > b[col] ? 1 : -1) * (ascending ? 1 : -1);
          });
        }
        if (limitN !== null) out = out.slice(0, limitN);
        return resolve({ data: out, error: null });
      }
    };
    return chain;
  }

  const tokenToUser = {
    "admin-jwt": { id: ADMIN_UUID },
    "owner-jwt": { id: OWNER_UUID },
    "other-jwt": { id: OTHER_USER_UUID }
  };

  return {
    createAnonClient: () => ({ from: (t) => queryTable(t, null, false) }),
    createUserClient: (_cfg, token) => ({
      auth: {
        async getUser() {
          const u = tokenToUser[token];
          return u ? { data: { user: u }, error: null } : { data: { user: null }, error: { message: "Invalid JWT" } };
        }
      },
      from: (t) => queryTable(t, tokenToUser[token]?.id || null, false)
    }),
    createServiceClient: () => ({ from: (t) => queryTable(t, null, true) })
  };
}

test("Stage D apps & versions API supports search, filtering, pagination, ownership, version history, and security", async () => {
  const cfg = loadConfig({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "anon",
    SUPABASE_SERVICE_ROLE_KEY: "service"
  }, { allowProjectRefFallback: false });

  const clients = makeMockPlatform();
  const authService = createAuthService(clients);
  const appsService = createAppsService({ ...clients, authService });
  const server = createApp({ config: cfg, authService, appsService });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Anonymous listing excludes restricted app; supports search, category, featured, sort, pagination
    const anonList = await (await fetch(`${base}/api/apps`)).json();
    assert.equal(anonList.total, 2);
    assert.ok(anonList.apps.every((a) => a.moderationStatus === "active"));

    const searchRes = await (await fetch(`${base}/api/apps?q=code`)).json();
    assert.equal(searchRes.total, 1);
    assert.equal(searchRes.apps[0].id, "seed-alpha");

    const pagedRes = await (await fetch(`${base}/api/apps?sort=name&page=2&limit=1`)).json();
    assert.equal(pagedRes.total, 2);
    assert.equal(pagedRes.apps[0].id, "seed-beta");
    assert.equal(pagedRes.hasMore, false);

    const featuredRes = await (await fetch(`${base}/api/apps?featured=true`)).json();
    assert.equal(featuredRes.total, 1);
    assert.equal(featuredRes.apps[0].id, "seed-alpha");

    // 2. Owner filter resolves historical Firebase UID alias
    const ownerAliasApps = await (await fetch(`${base}/api/apps?owner=N4089l5sHicftNJFoLyV7WpNjS32`)).json();
    assert.equal(ownerAliasApps.total, 1);
    assert.equal(ownerAliasApps.apps[0].id, "seed-alpha");

    // 3. Anonymous cannot view restricted app, admin can
    assert.equal((await fetch(`${base}/api/apps/seed-restricted`)).status, 404);
    assert.equal((await fetch(`${base}/api/apps/seed-restricted`, { headers: { Authorization: "Bearer admin-jwt" } })).status, 200);

    // 4. App detail + versions retrieval
    const detail = await (await fetch(`${base}/api/apps/seed-alpha?includeVersions=true`)).json();
    assert.equal(detail.app.name, "Alpha Editor");
    assert.equal(detail.latestVersion.versionNumber, 1);

    // 5. Normal user cannot create official app; admin can, with duplicate & input validation
    const userCreate = await fetch(`${base}/api/apps`, {
      method: "POST",
      headers: { Authorization: "Bearer owner-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Unauthorized App", category: "Tools" })
    });
    assert.equal(userCreate.status, 403);

    const badUrlCreate = await fetch(`${base}/api/apps`, {
      method: "POST",
      headers: { Authorization: "Bearer admin-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Bad App", category: "Tools", website: "javascript:alert(1)" })
    });
    assert.equal(badUrlCreate.status, 400);

    const adminCreate = await fetch(`${base}/api/apps`, {
      method: "POST",
      headers: { Authorization: "Bearer admin-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "gamma-sync", name: "Gamma Sync", category: "Cloud", version: "1.0.0",
        website: "https://example.org/gamma", _addedByType: "openlib", _verified: "true"
      })
    });
    assert.equal(adminCreate.status, 201);
    const createdBody = await adminCreate.json();
    assert.equal(createdBody.app.id, "gamma-sync");
    assert.equal(createdBody.app.openSourceVerified, true);
    assert.equal(createdBody.version.versionNumber, 1);

    // Duplicate app ID blocked (409)
    const dupCreate = await fetch(`${base}/api/apps`, {
      method: "POST",
      headers: { Authorization: "Bearer admin-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ id: "gamma-sync", name: "Gamma Sync Dup", category: "Cloud" })
    });
    assert.equal(dupCreate.status, 409);

    // 6. Ownership enforcement & protected counter tampering blocked on PATCH
    const otherEdit = await fetch(`${base}/api/apps/seed-alpha`, {
      method: "PATCH",
      headers: { Authorization: "Bearer other-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ description: "Hijacked" })
    });
    assert.equal(otherEdit.status, 403);

    const counterTamper = await fetch(`${base}/api/apps/seed-alpha`, {
      method: "PATCH",
      headers: { Authorization: "Bearer owner-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ likes: 99999 })
    });
    assert.equal(counterTamper.status, 403);

    // Owner edit creates version #2
    const ownerEdit = await fetch(`${base}/api/apps/seed-alpha`, {
      method: "PATCH",
      headers: { Authorization: "Bearer owner-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ version: "2.2.0", commitMessage: "Release 2.2.0" })
    });
    assert.equal(ownerEdit.status, 200);
    const editedBody = await ownerEdit.json();
    assert.equal(editedBody.app.version, "2.2.0");
    assert.equal(editedBody.version.versionNumber, 2);

    // 7. Version compatibility conflict check (expectedLatestVersion mismatch -> 409)
    const staleVersion = await fetch(`${base}/api/apps/seed-alpha/versions`, {
      method: "POST",
      headers: { Authorization: "Bearer owner-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ commitMessage: "Stale edit", expectedLatestVersion: 1 })
    });
    assert.equal(staleVersion.status, 409);

    // 8. Version metadata update allowed for owner, blocked for unrelated user
    const verId = editedBody.version.id;
    const otherMetaPatch = await fetch(`${base}/api/apps/seed-alpha/versions/${verId}`, {
      method: "PATCH",
      headers: { Authorization: "Bearer other-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ commitMessage: "Tamper" })
    });
    assert.equal(otherMetaPatch.status, 403);

    const ownerMetaPatch = await fetch(`${base}/api/apps/seed-alpha/versions/${verId}`, {
      method: "PATCH",
      headers: { Authorization: "Bearer owner-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ commitMessage: "Release 2.2.0 (hotfix notes)" })
    });
    assert.equal(ownerMetaPatch.status, 200);
    assert.equal((await ownerMetaPatch.json()).version.commitMessage, "Release 2.2.0 (hotfix notes)");

    // 9. Version restore blocked for non-admin, allowed for admin (creates version #3 type='restore')
    const ownerRestore = await fetch(`${base}/api/apps/seed-alpha/versions/11111111-1111-4111-8111-111111111111/restore`, {
      method: "POST",
      headers: { Authorization: "Bearer owner-jwt" }
    });
    assert.equal(ownerRestore.status, 403);

    const adminRestore = await fetch(`${base}/api/apps/seed-alpha/versions/11111111-1111-4111-8111-111111111111/restore`, {
      method: "POST",
      headers: { Authorization: "Bearer admin-jwt" }
    });
    assert.equal(adminRestore.status, 200);
    const restoredBody = await adminRestore.json();
    assert.equal(restoredBody.app.version, "2.1.0");
    assert.equal(restoredBody.version.type, "restore");
    assert.equal(restoredBody.version.versionNumber, 3);

    // 10. Ownership transfer blocked for non-owner, allowed for owner
    const badTransfer = await fetch(`${base}/api/apps/seed-alpha/transfer-ownership`, {
      method: "POST",
      headers: { Authorization: "Bearer other-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ newOwnerType: "user", newOwnerId: OTHER_USER_UUID })
    });
    assert.equal(badTransfer.status, 403);

    const okTransfer = await fetch(`${base}/api/apps/seed-alpha/transfer-ownership`, {
      method: "POST",
      headers: { Authorization: "Bearer owner-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ newOwnerType: "user", newOwnerId: OTHER_USER_UUID })
    });
    assert.equal(okTransfer.status, 200);
    assert.equal((await okTransfer.json()).app.ownerUserId, OTHER_USER_UUID);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
