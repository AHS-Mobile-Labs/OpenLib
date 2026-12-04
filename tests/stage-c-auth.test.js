const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const { loadConfig } = require("../server/config");
const { createApp } = require("../server/app");
const { createAuthService, extractBearerToken } = require("../server/auth-service");

const ADMIN_UUID = "0afd76cd-547d-4344-b0a4-a4e38429aa03";
const NORMAL_UUID = "e57004dd-c4c5-43b5-887a-65313b9bdeae";

function makeMockClients() {
  const profiles = new Map([
    [ADMIN_UUID, { id: ADMIN_UUID, display_name: "Javed Saifi", email: "ja***@gmail.com", email_verified: true, photo_url: "", bio: "", website: "", preferences: { categories: [], platforms: [] }, created_at: "2026-03-30T00:00:00Z" }],
    [NORMAL_UUID, { id: NORMAL_UUID, display_name: "Ameer Hamza Saifi", email: "de***@gmail.com", email_verified: true, photo_url: "", bio: "", website: "", preferences: { categories: [], platforms: [] }, created_at: "2026-06-12T00:00:00Z" }]
  ]);
  const userRecords = new Map([
    [ADMIN_UUID, { profile_id: ADMIN_UUID, legacy_firebase_uid: "p7ku3FYRMIbKjjgF0B9v12V609p1", primary_provider: "google.com", linked_providers: ["google.com"], role: "admin", verified: true, team_account: false, reputation_score: 100, reputation_breakdown: {}, approved_app_submissions: 5, moderation_actions: 0, activity: {}, created_at: "2026-03-30T00:00:00Z" }],
    [NORMAL_UUID, { profile_id: NORMAL_UUID, legacy_firebase_uid: "Rrmi0YkDIiU4qJKafAhShcueORG2", primary_provider: "google.com", linked_providers: ["google.com"], role: "user", verified: false, team_account: false, reputation_score: 0, reputation_breakdown: {}, approved_app_submissions: 0, moderation_actions: 0, activity: {}, created_at: "2026-06-12T00:00:00Z" }]
  ]);
  const aliases = [
    { firebase_uid: "p7ku3FYRMIbKjjgF0B9v12V609p1", supabase_user_id: ADMIN_UUID, alias_type: "primary" },
    { firebase_uid: "Rrmi0YkDIiU4qJKafAhShcueORG2", supabase_user_id: NORMAL_UUID, alias_type: "primary" },
    { firebase_uid: "N4089l5sHicftNJFoLyV7WpNjS32", supabase_user_id: NORMAL_UUID, alias_type: "historical_merged" }
  ];

  function queryTable(tableName, callerId = null) {
    let rows = [];
    if (tableName === "profiles") rows = [...profiles.values()].map((r) => ({ ...r }));
    if (tableName === "user_records") rows = [...userRecords.values()].map((r) => ({ ...r }));
    if (tableName === "firebase_uid_aliases") rows = aliases.map((r) => ({ ...r }));

    const filters = [];
    let updatePayload = null;
    const chain = {
      select() { return chain; },
      eq(col, val) { filters.push((r) => r[col] === val); return chain; },
      order() { return chain; },
      limit(n) { rows = rows.slice(0, n); return chain; },
      update(payload) { updatePayload = payload; return chain; },
      async maybeSingle() {
        const matched = rows.filter((r) => filters.every((fn) => fn(r)));
        return { data: matched[0] || null, error: null };
      },
      async single() {
        if (updatePayload && tableName === "profiles") {
          const target = rows.filter((r) => filters.every((fn) => fn(r)))[0];
          if (!target || (callerId && target.id !== callerId)) {
            return { data: null, error: { message: "RLS denied profile update" } };
          }
          const next = { ...target, ...updatePayload };
          profiles.set(target.id, next);
          return { data: next, error: null };
        }
        const matched = rows.filter((r) => filters.every((fn) => fn(r)));
        return { data: matched[0] || null, error: null };
      },
      then(resolve) {
        if (updatePayload && tableName === "user_records") {
          const matched = rows.filter((r) => filters.every((fn) => fn(r)));
          for (const m of matched) {
            userRecords.set(m.profile_id, { ...m, ...updatePayload });
          }
          return resolve({ data: matched, error: null });
        }
        const matched = rows.filter((r) => filters.every((fn) => fn(r)));
        return resolve({ data: matched, error: null });
      }
    };
    return chain;
  }

  return {
    createUserClient(_cfg, token) {
      return {
        auth: {
          async getUser() {
            if (token === "admin-jwt") {
              return { data: { user: { id: ADMIN_UUID, email: "ja***@gmail.com", email_confirmed_at: "2026-11-29T19:52:24Z", identities: [{ provider: "google" }], user_metadata: { full_name: "Javed Saifi" }, app_metadata: { firebase_uid: "p7ku3FYRMIbKjjgF0B9v12V609p1" } } }, error: null };
            }
            if (token === "normal-spoofed-metadata-jwt") {
              // Spoofed user_metadata.role = "admin" MUST NEVER grant admin privileges
              return { data: { user: { id: NORMAL_UUID, email: "de***@gmail.com", email_confirmed_at: "2026-11-29T19:52:23Z", identities: [{ provider: "google" }], user_metadata: { full_name: "Ameer Hamza Saifi", role: "admin" }, app_metadata: { firebase_uid: "Rrmi0YkDIiU4qJKafAhShcueORG2" } } }, error: null };
            }
            if (token === "unprovisioned-jwt") {
              return { data: { user: { id: "99999999-9999-4999-8999-999999999999", email: "un***@example.com", email_confirmed_at: "2026-11-29T19:52:23Z", identities: [{ provider: "github" }] } }, error: null };
            }
            return { data: { user: null }, error: { message: "Invalid JWT" } };
          }
        },
        from(tbl) {
          const callerId = token === "admin-jwt" ? ADMIN_UUID : token === "normal-spoofed-metadata-jwt" ? NORMAL_UUID : null;
          return queryTable(tbl, callerId);
        }
      };
    },
    createServiceClient() {
      return {
        from(tbl) {
          return queryTable(tbl, null);
        }
      };
    }
  };
}

test("extractBearerToken rejects missing or malformed Authorization headers", () => {
  assert.equal(extractBearerToken({ headers: {} }), null);
  assert.equal(extractBearerToken({ headers: { authorization: "Basic abc" } }), null);
  assert.equal(extractBearerToken({ headers: { authorization: "Bearer my.jwt.token" } }), "my.jwt.token");
});

test("Stage C auth endpoints enforce server-side roles, alias resolution, profile privacy, and fail closed", async () => {
  const cfg = loadConfig({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "service-secret"
  }, { allowProjectRefFallback: false });

  const authService = createAuthService(makeMockClients());
  const server = createApp({ config: cfg, authService });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Unauthenticated /api/auth/session -> 401
    const unauthSession = await fetch(`${baseUrl}/api/auth/session`);
    assert.equal(unauthSession.status, 401);

    // 2. Expired / invalid JWT -> 401
    const invalidSession = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Authorization: "Bearer expired-or-revoked" }
    });
    assert.equal(invalidSession.status, 401);

    // 3. Unprovisioned user -> 403 (does not auto-create fake profile)
    const unprovSession = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Authorization: "Bearer unprovisioned-jwt" }
    });
    assert.equal(unprovSession.status, 403);

    // 4. Admin Google login -> 200 with admin role & permissions
    const adminSessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Authorization: "Bearer admin-jwt" }
    });
    assert.equal(adminSessionRes.status, 200);
    const adminSession = await adminSessionRes.json();
    assert.equal(adminSession.user.id, ADMIN_UUID);
    assert.equal(adminSession.userRecord.role, "admin");
    assert.equal(adminSession.authFlags.isSiteAdmin, true);
    assert.equal(adminSession.permissions.canManageUsers, true);

    // 5. Normal user with spoofed user_metadata.role="admin" -> role stays "user" & admin check returns 403
    const normalSessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Authorization: "Bearer normal-spoofed-metadata-jwt" }
    });
    assert.equal(normalSessionRes.status, 200);
    const normalSession = await normalSessionRes.json();
    assert.equal(normalSession.userRecord.role, "user");
    assert.equal(normalSession.authFlags.isAdmin, false);
    assert.equal(normalSession.aliases.length, 2);

    const normalAdminCheck = await fetch(`${baseUrl}/api/auth/admin/check`, {
      headers: { Authorization: "Bearer normal-spoofed-metadata-jwt" }
    });
    assert.equal(normalAdminCheck.status, 403);

    const normalAdminUsers = await fetch(`${baseUrl}/api/auth/admin/users`, {
      headers: { Authorization: "Bearer normal-spoofed-metadata-jwt" }
    });
    assert.equal(normalAdminUsers.status, 403);

    // 6. Admin check & user list succeed for real admin
    const adminCheck = await fetch(`${baseUrl}/api/auth/admin/check?scope=site`, {
      headers: { Authorization: "Bearer admin-jwt" }
    });
    assert.equal(adminCheck.status, 200);
    assert.equal((await adminCheck.json()).authorized, true);

    const adminUsersRes = await fetch(`${baseUrl}/api/auth/admin/users`, {
      headers: { Authorization: "Bearer admin-jwt" }
    });
    assert.equal(adminUsersRes.status, 200);
    assert.equal((await adminUsersRes.json()).users.length, 2);

    // 7. Historical merged Firebase UID resolves to NORMAL_UUID without exposing email to anon
    const anonAliasRes = await fetch(`${baseUrl}/api/auth/resolve-uid?uid=N4089l5sHicftNJFoLyV7WpNjS32`);
    assert.equal(anonAliasRes.status, 200);
    const anonAlias = await anonAliasRes.json();
    assert.equal(anonAlias.resolvedUuid, NORMAL_UUID);
    assert.equal(anonAlias.resolvedViaAlias, true);
    assert.equal(anonAlias.userRecord.email, "");
    assert.equal(anonAlias.userRecord.role, "user");

    // 8. Owner resolves own merged UID and receives own private email + both aliases
    const ownerAliasRes = await fetch(`${baseUrl}/api/auth/resolve-uid?uid=N4089l5sHicftNJFoLyV7WpNjS32`, {
      headers: { Authorization: "Bearer normal-spoofed-metadata-jwt" }
    });
    assert.equal(ownerAliasRes.status, 200);
    const ownerAlias = await ownerAliasRes.json();
    assert.equal(ownerAlias.userRecord.email, "de***@gmail.com");
    assert.equal(ownerAlias.userRecord.aliases.length, 2);

    // 9. Self profile update via /api/auth/profile succeeds and validates URLs
    const badWebsite = await fetch(`${baseUrl}/api/auth/profile`, {
      method: "POST",
      headers: { Authorization: "Bearer normal-spoofed-metadata-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ website: "javascript:alert(1)" })
    });
    assert.equal(badWebsite.status, 400);

    const okProfile = await fetch(`${baseUrl}/api/auth/profile`, {
      method: "POST",
      headers: { Authorization: "Bearer normal-spoofed-metadata-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ bio: "Updated bio", website: "https://openlib.online" })
    });
    assert.equal(okProfile.status, 200);
    assert.equal((await okProfile.json()).profile.bio, "Updated bio");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Frontend auth facade disables GitHub OAuth UI and drops firebase/auth import", () => {
  const root = path.resolve(__dirname, "..");
  const cfgText = fs.readFileSync(path.join(root, "public", "firebase-config.js"), "utf8");
  const rollbackPath = path.join(root, "public", "firebase-config.rollback.js");
  const indexHtml = fs.readFileSync(path.join(root, "public", "index.html"), "utf8");
  const scriptText = fs.readFileSync(path.join(root, "public", "script.js"), "utf8");

  assert.ok(!cfgText.includes("firebase-auth.js"), "firebase-config.js should no longer import firebase-auth.js");
  assert.ok(cfgText.includes("initSupabaseClient"), "firebase-config.js must use Supabase client");
  assert.ok(cfgText.includes("GITHUB_OAUTH_UI_ENABLED = false"), "GitHub OAuth must stay disabled in UI");
  if (fs.existsSync(rollbackPath)) {
    const rollbackCfg = fs.readFileSync(rollbackPath, "utf8");
    assert.ok(rollbackCfg.includes("firebase-auth.js"), "Local rollback copy must preserve original Firebase Auth");
  }
  assert.match(indexHtml, /id="github-signin-btn"[^>]*hidden[^>]*disabled/);
  assert.ok(scriptText.includes("verifyAdminAccessServerSide"));
});
