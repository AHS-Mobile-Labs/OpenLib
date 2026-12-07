const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createApp } = require("../server/app");
const { createAuthService } = require("../server/auth-service");
const { createModerationService } = require("../server/moderation-service");

const ADMIN_UUID = "11111111-1111-4111-8111-111111111111";
const OWNER_UUID = "22222222-2222-4222-8222-222222222222";
const OTHER_UUID = "33333333-3333-4333-8333-333333333333";

function buildMockStore() {
  const profiles = new Map([
    [ADMIN_UUID, { id: ADMIN_UUID, display_name: "Site Admin", email: "admin@openlib.online", email_verified: true, photo_url: "", bio: "Admin bio", website: "https://openlib.online", preferences: { categories: ["Security"], platforms: ["Linux"] }, created_at: "2026-01-01T00:00:00Z" }],
    [OWNER_UUID, { id: OWNER_UUID, display_name: "Owner User", email: "owner@example.com", email_verified: true, photo_url: "", bio: "Owner bio", website: "https://example.com", preferences: { categories: ["Privacy"], platforms: ["Web"] }, created_at: "2026-01-02T00:00:00Z" }],
    [OTHER_UUID, { id: OTHER_UUID, display_name: "Other User", email: "other@example.com", email_verified: true, photo_url: "", bio: "", website: "", preferences: { categories: [], platforms: [] }, created_at: "2026-01-03T00:00:00Z" }]
  ]);
  const userRecords = new Map([
    [ADMIN_UUID, { profile_id: ADMIN_UUID, display_name: "Site Admin", photo_url: "", bio: "Admin bio", website: "https://openlib.online", legacy_firebase_uid: "fb-admin-1", primary_provider: "google.com", linked_providers: ["google.com"], role: "admin", verified: true, team_account: true, reputation_score: 500, reputation_breakdown: { moderationActions: 12 }, approved_app_submissions: 5, moderation_actions: 12, activity: { appsSubmitted: 5, editsProposed: 2, reviewsDone: 3, ratingsGiven: 1, appsAdded: 5 }, last_login_at: "2026-12-01T00:00:00Z", last_role_change_at: "2026-06-01T00:00:00Z", created_at: "2026-01-01T00:00:00Z" }],
    [OWNER_UUID, { profile_id: OWNER_UUID, display_name: "Owner User", photo_url: "", bio: "Owner bio", website: "https://example.com", legacy_firebase_uid: "fb-owner-1", primary_provider: "google.com", linked_providers: ["google.com", "github.com"], role: "user", verified: false, team_account: false, reputation_score: 42, reputation_breakdown: { appApproved: 1, rejectedSpamApps: 0, accountSuspensions: 0 }, approved_app_submissions: 1, moderation_actions: 0, activity: { appsSubmitted: 1, editsProposed: 4, reviewsDone: 2, ratingsGiven: 8, appsAdded: 1 }, last_login_at: "2026-12-07T00:00:00Z", last_role_change_at: "2026-05-01T00:00:00Z", created_at: "2026-01-02T00:00:00Z" }],
    [OTHER_UUID, { profile_id: OTHER_UUID, display_name: "Other User", photo_url: "", bio: "", website: "", legacy_firebase_uid: "fb-other-1", primary_provider: "google.com", linked_providers: ["google.com"], role: "user", verified: false, team_account: false, reputation_score: 0, approved_app_submissions: 0, moderation_actions: 0, activity: { appsSubmitted: 0 }, last_login_at: "2026-12-05T00:00:00Z", created_at: "2026-01-03T00:00:00Z" }]
  ]);
  const aliases = [
    { firebase_uid: "fb-owner-1", supabase_user_id: OWNER_UUID, alias_type: "primary" }
  ];
  return { profiles, userRecords, aliases };
}

function makeFakeClients(store) {
  let anonUserRecordsQueried = false;

  function makeQuery(table, isAnon) {
    const filters = [];
    let headOnly = false;
    const api = {
      select(_cols, opts) {
        if (isAnon && table === "user_records") anonUserRecordsQueried = true;
        if (opts?.head) headOnly = true;
        return api;
      },
      eq(col, val) { filters.push((r) => r[col] === val); return api; },
      in(col, vals) { filters.push((r) => vals.includes(r[col])); return api; },
      order() { return api; },
      limit() { return api; },
      async maybeSingle() {
        const rows = execute();
        return { data: rows[0] || null, error: null };
      },
      then(resolve, reject) {
        return Promise.resolve(executeResult()).then(resolve, reject);
      }
    };

    function execute() {
      let rows = [];
      if (table === "profiles") rows = [...store.profiles.values()];
      else if (table === "user_records") rows = [...store.userRecords.values()];
      else if (table === "firebase_uid_aliases") rows = [...store.aliases];
      else if (table === "apps") {
        rows = [
          { id: "app-1", owner_type: "openlib-team", status: "active" },
          { id: "app-2", owner_type: "community", status: "active" },
          { id: "app-3", owner_type: "openlib-team", status: "suspended" },
          { id: "app-4", owner_type: "community", status: "hidden" }
        ];
        if (isAnon) rows = rows.filter((r) => r.status === "active");
      }
      return rows.filter((r) => filters.every((fn) => fn(r)));
    }

    function executeResult() {
      if (isAnon && table === "user_records") {
        return { data: null, error: { message: "permission denied for table user_records" }, count: 0 };
      }
      const rows = execute();
      return headOnly ? { data: null, error: null, count: rows.length } : { data: rows, error: null, count: rows.length };
    }

    return api;
  }

  const serviceClient = { from: (t) => makeQuery(t, false) };
  const anonClient = { from: (t) => makeQuery(t, true) };
  const userClientFor = (token) => ({
    auth: {
      async getUser() {
        if (token === "admin-jwt") return { data: { user: { id: ADMIN_UUID, email: "admin@openlib.online" } }, error: null };
        if (token === "owner-jwt") return { data: { user: { id: OWNER_UUID, email: "owner@example.com" } }, error: null };
        if (token === "other-jwt") return { data: { user: { id: OTHER_UUID, email: "other@example.com" } }, error: null };
        return { data: { user: null }, error: { message: "invalid token" } };
      }
    },
    from: (t) => makeQuery(t, false)
  });

  return {
    createAnonClient: () => anonClient,
    createUserClient: (_cfg, token) => userClientFor(token),
    createServiceClient: () => serviceClient,
    wasAnonUserRecordsQueried: () => anonUserRecordsQueried
  };
}

test("Migration 0015 revokes user_records from anon/authenticated and hardens public_profiles", () => {
  const sql = fs.readFileSync(
    path.resolve(__dirname, "..", "supabase", "migrations", "0015_user_records_access_hardening.sql"),
    "utf8"
  );
  assert.match(sql, /REVOKE ALL ON TABLE public\.user_records FROM PUBLIC, anon, authenticated;/);
  assert.match(sql, /GRANT ALL PRIVILEGES ON TABLE public\.user_records TO service_role;/);
  assert.match(sql, /DROP POLICY IF EXISTS user_records_select_public ON public\.user_records;/);
  assert.match(sql, /CREATE POLICY user_records_select_own_or_admin ON public\.user_records/);
  assert.match(sql, /WITH \(security_invoker = false\) AS/);
  assert.match(sql, /GRANT SELECT ON public\.public_profiles TO anon, authenticated, service_role;/);
  for (const sensitiveCol of [
    "legacy_firebase_uid",
    "linked_providers",
    "reputation_breakdown",
    "moderation_actions",
    "last_login_at",
    "last_role_change_at"
  ]) {
    assert.doesNotMatch(sql, new RegExp(sensitiveCol));
  }
});

test("Public UID resolution, public team APIs, and admin team authorization enforce least privilege", async () => {
  const store = buildMockStore();
  const clients = makeFakeClients(store);
  const authService = createAuthService(clients);
  const moderationService = createModerationService({ ...clients, authService });
  const server = createApp({
    config: {
      port: 0,
      authBackend: "supabase",
      siteUrl: "https://www.openlib.online",
      allowedOrigins: ["https://www.openlib.online"],
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon",
      serviceRoleKey: "service",
      r2: { accountId: "a", accessKeyId: "k", secretAccessKey: "s", bucket: "b", publicBaseUrl: "" }
    },
    authService,
    moderationService
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const EXPECTED_PUBLIC_KEYS = [
      "approvedAppSubmissions",
      "bio",
      "createdAt",
      "displayName",
      "followersCount",
      "followingCount",
      "id",
      "photoURL",
      "reputation",
      "role",
      "teamAccount",
      "uid",
      "verified",
      "website"
    ];

    // 1. Anonymous & non-owner UID resolution strips all private/internal fields (exact allowlist)
    for (const headers of [{}, { Authorization: "Bearer other-jwt" }]) {
      const res = await fetch(`${baseUrl}/api/auth/resolve-uid?uid=fb-owner-1`, { headers });
      assert.equal(res.status, 200);
      const body = await res.json();
      const rec = body.userRecord;
      assert.deepEqual(Object.keys(rec).sort(), EXPECTED_PUBLIC_KEYS);
      assert.deepEqual(Object.keys(rec.reputation).sort(), ["score"]);
      assert.equal(rec.uid, OWNER_UUID);
      assert.equal(rec.displayName, "Owner User");
      assert.equal(rec.reputation.score, 42);
    }

    // 2. Account owner & admin retain private profile fields
    for (const token of ["owner-jwt", "admin-jwt"]) {
      const res = await fetch(`${baseUrl}/api/auth/resolve-uid?uid=fb-owner-1`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      const rec = body.userRecord;
      assert.equal(rec.email, "owner@example.com");
      assert.equal(rec.emailVerified, true);
      assert.equal(rec.legacyFirebaseUid, "fb-owner-1");
      assert.equal(rec.provider, "google.com");
      assert.deepEqual(rec.linkedProviders, ["google.com", "github.com"]);
      assert.equal(rec.moderationActions, 0);
      assert.equal(rec.lastLoginAt, "2026-12-07T00:00:00Z");
      assert.equal(rec.lastRoleChangeAt, "2026-05-01T00:00:00Z");
      assert.equal(rec.aliases.length, 1);
      assert.equal(rec.activity.editsProposed, 4);
      assert.deepEqual(Object.keys(rec.reputation).sort(), [
        "accountSuspensions",
        "appApproved",
        "confirmedBugReports",
        "confirmedSpamReports",
        "helpfulReviewUpvotes",
        "rejectedSpamApps",
        "removedReviews",
        "score"
      ]);
      assert.equal(rec.reputation.appApproved, 1);
    }

    // 3. Public /api/team and /api/team/stats work without anon user_records access and return allowlisted fields only
    const pubTeamRes = await fetch(`${baseUrl}/api/team`);
    assert.equal(pubTeamRes.status, 200);
    const pubTeam = await pubTeamRes.json();
    assert.equal(pubTeam.members.length, 1);
    assert.deepEqual(Object.keys(pubTeam.members[0]).sort(), EXPECTED_PUBLIC_KEYS);
    assert.deepEqual(Object.keys(pubTeam.members[0].reputation).sort(), ["score"]);
    assert.equal(pubTeam.members[0].displayName, "Site Admin");

    const pubStatsRes = await fetch(`${baseUrl}/api/team/stats`);
    assert.equal(pubStatsRes.status, 200);
    const pubStats = await pubStatsRes.json();
    assert.equal(pubStats.adminCount, 1);
    assert.equal(pubStats.appsCurated, 1);
    assert.equal(pubStats.totalApps, 2);
    assert.equal(clients.wasAnonUserRecordsQueried(), false, "anonClient must never query user_records");

    // 4. /api/admin/team and /api/admin/team/stats require site admin authorization
    assert.equal((await fetch(`${baseUrl}/api/admin/team`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/admin/team/stats`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/admin/team`, { headers: { Authorization: "Bearer owner-jwt" } })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/admin/team/stats`, { headers: { Authorization: "Bearer owner-jwt" } })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/admin/team`, { headers: { Authorization: "Bearer admin-jwt" } })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/admin/team/stats`, { headers: { Authorization: "Bearer admin-jwt" } })).status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
