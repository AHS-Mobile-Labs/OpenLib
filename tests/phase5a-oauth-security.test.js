const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const { loadConfig, getPublicConfig } = require("../server/config");
const { createApp } = require("../server/app");
const { createAuthService } = require("../server/auth-service");

const ADMIN_UUID = "0afd76cd-547d-4344-b0a4-a4e38429aa03";
const NEW_GITHUB_UUID = "11111111-2222-4333-8444-555555555555";
const SAME_EMAIL_GITHUB_UUID = "22222222-3333-4444-8555-666666666666";
const QUARANTINED_LEGACY_GH_UUID = "33333333-4444-4555-8666-777777777777";

function makePhase5MockClients() {
  const profiles = new Map([
    [
      ADMIN_UUID,
      {
        id: ADMIN_UUID,
        display_name: "Javed Saifi",
        email: "shared-admin@example.com",
        email_verified: true,
        photo_url: "",
        bio: "",
        website: "",
        preferences: { categories: [], platforms: [] },
        created_at: "2026-03-30T00:00:00Z"
      }
    ],
    [
      QUARANTINED_LEGACY_GH_UUID,
      {
        id: QUARANTINED_LEGACY_GH_UUID,
        display_name: "Legacy Quarantined GitHub User",
        email: "quarantined@example.com",
        email_verified: false,
        photo_url: "",
        bio: "Do not modify",
        website: "",
        preferences: { categories: [], platforms: [] },
        created_at: "2025-11-01T00:00:00Z"
      }
    ]
  ]);

  const userRecords = new Map([
    [
      ADMIN_UUID,
      {
        profile_id: ADMIN_UUID,
        legacy_firebase_uid: "p7ku3FYRMIbKjjgF0B9v12V609p1",
        primary_provider: "google.com",
        linked_providers: ["google.com"],
        role: "admin",
        verified: true,
        team_account: false,
        reputation_score: 120,
        reputation_breakdown: {},
        approved_app_submissions: 5,
        moderation_actions: 0,
        activity: {},
        created_at: "2026-03-30T00:00:00Z"
      }
    ],
    [
      QUARANTINED_LEGACY_GH_UUID,
      {
        profile_id: QUARANTINED_LEGACY_GH_UUID,
        legacy_firebase_uid: "legacyGhQuarantine1",
        primary_provider: "github.com",
        linked_providers: ["github.com"],
        role: "user",
        verified: false,
        team_account: false,
        reputation_score: 0,
        reputation_breakdown: {},
        approved_app_submissions: 0,
        moderation_actions: 0,
        activity: {},
        created_at: "2025-11-01T00:00:00Z"
      }
    ]
  ]);

  const aliases = [
    { firebase_uid: "p7ku3FYRMIbKjjgF0B9v12V609p1", supabase_user_id: ADMIN_UUID, alias_type: "primary" },
    { firebase_uid: "legacyGhQuarantine1", supabase_user_id: QUARANTINED_LEGACY_GH_UUID, alias_type: "quarantined_legacy" }
  ];
  let failNextUserRecordUpdate = false;
  let failNextUserRecordInsert = false;

  // Controlled token map to simulate various Supabase OAuth states safely
  const tokenUsers = new Map([
    [
      "admin-google-jwt",
      {
        id: ADMIN_UUID,
        email: "shared-admin@example.com",
        email_confirmed_at: "2026-11-29T19:52:24Z",
        identities: [{ provider: "google", id: "goog-1" }],
        user_metadata: { full_name: "Javed Saifi" },
        app_metadata: { provider: "google" }
      }
    ],
    [
      "admin-linked-dual-jwt",
      {
        id: ADMIN_UUID,
        email: "shared-admin@example.com",
        email_confirmed_at: "2026-11-29T19:52:24Z",
        identities: [
          { provider: "google", id: "goog-1" },
          { provider: "github", id: "gh-admin-link-1" }
        ],
        user_metadata: { full_name: "Javed Saifi" },
        app_metadata: { provider: "google", providers: ["google", "github"] }
      }
    ],
    [
      "admin-github-only-jwt",
      {
        id: ADMIN_UUID,
        email: "shared-admin@example.com",
        email_confirmed_at: "2026-11-29T19:52:24Z",
        identities: [{ provider: "github", id: "gh-admin-link-1" }],
        user_metadata: {}, app_metadata: { provider: "github" }
      }
    ],
    [
      "new-github-jwt",
      {
        id: NEW_GITHUB_UUID,
        email: "dev-new@example.com",
        email_confirmed_at: "2026-12-02T01:00:00Z",
        identities: [{ provider: "github", id: "gh-new-1" }],
        user_metadata: { full_name: "New GitHub Dev", user_name: "newghdev" },
        app_metadata: { provider: "github" }
      }
    ],
    [
      "same-email-github-spoof-jwt",
      {
        id: SAME_EMAIL_GITHUB_UUID,
        email: "shared-admin@example.com",
        email_confirmed_at: "2026-12-02T01:05:00Z",
        identities: [{ provider: "github", id: "gh-collision-1" }],
        // Attempt privilege escalation via user_metadata.role
        user_metadata: { full_name: "Matching Email GitHub", role: "admin" },
        app_metadata: { provider: "github" }
      }
    ],
    [
      "unverified-same-email-jwt",
      {
        id: "44444444-5555-4666-8777-888888888888",
        email: "shared-admin@example.com",
        email_confirmed_at: null,
        identities: [{ provider: "github", id: "gh-unverified-1" }],
        user_metadata: { role: "admin" },
        app_metadata: { provider: "github" }
      }
    ]
  ]);

  function queryTable(tableName) {
    let rows = [];
    if (tableName === "profiles") rows = [...profiles.values()].map((r) => ({ ...r }));
    if (tableName === "user_records") rows = [...userRecords.values()].map((r) => ({ ...r }));
    if (tableName === "firebase_uid_aliases") rows = aliases.map((r) => ({ ...r }));

    const filters = [];
    let updatePayload = null;
    let insertPayload = null;

    const chain = {
      select() { return chain; },
      eq(col, val) { filters.push((r) => r[col] === val); return chain; },
      order() { return chain; },
      limit(n) { rows = rows.slice(0, n); return chain; },
      update(payload) { updatePayload = payload; return chain; },
      insert(payload) { insertPayload = payload; return chain; },
      async maybeSingle() {
        const matched = rows.filter((r) => filters.every((fn) => fn(r)));
        return { data: matched[0] || null, error: null };
      },
      async single() {
        const matched = rows.filter((r) => filters.every((fn) => fn(r)));
        return { data: matched[0] || null, error: null };
      },
      then(resolve) {
        if (insertPayload) {
          const items = Array.isArray(insertPayload) ? insertPayload : [insertPayload];
          for (const item of items) {
            if (tableName === "profiles") {
              if (profiles.has(item.id)) return resolve({ data: null, error: { message: "duplicate profile" } });
              profiles.set(item.id, { bio: "", website: "", preferences: { categories: [], platforms: [] }, ...item });
            }
            if (tableName === "user_records") {
              if (failNextUserRecordInsert) {
                failNextUserRecordInsert = false;
                return resolve({ data: null, error: { message: "simulated insert failure" } });
              }
              if (userRecords.has(item.profile_id)) return resolve({ data: null, error: { message: "duplicate user_record" } });
              userRecords.set(item.profile_id, {
                reputation_score: 0,
                reputation_breakdown: {},
                approved_app_submissions: 0,
                moderation_actions: 0,
                activity: {},
                ...item
              });
            }
          }
          return resolve({ data: items, error: null });
        }
        if (updatePayload && tableName === "user_records") {
          if (failNextUserRecordUpdate) {
            failNextUserRecordUpdate = false;
            return resolve({ data: null, error: { message: "simulated write failure" } });
          }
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
    profiles,
    userRecords,
    aliases,
    failNextUserRecordUpdate() { failNextUserRecordUpdate = true; },
    failNextUserRecordInsert() { failNextUserRecordInsert = true; },
    createUserClient(_cfg, token) {
      return {
        auth: {
          async getUser() {
            const user = tokenUsers.get(token);
            if (!user) return { data: { user: null }, error: { message: "Invalid JWT" } };
            return { data: { user: structuredClone(user) }, error: null };
          }
        },
        from(tbl) {
          return queryTable(tbl);
        }
      };
    },
    createServiceClient() {
      return {
        from(tbl) {
          return queryTable(tbl);
        }
      };
    }
  };
}

test("Phase 5A config flag defaults OFF, never leaks secrets, and keeps Stage C rollback guard intact", () => {
  const defaultCfg = loadConfig({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "super-secret-service-key",
    SUPABASE_AUTH_GITHUB_SECRET: "gh-client-secret-never-public"
  }, { allowProjectRefFallback: false });

  assert.equal(defaultCfg.githubOAuthEnabled, false);
  const pubDefault = getPublicConfig(defaultCfg);
  assert.equal(pubDefault.githubOAuthEnabled, false);
  assert.equal("SUPABASE_AUTH_GITHUB_SECRET" in pubDefault, false);
  assert.equal("supabaseServiceRoleKey" in pubDefault, false);

  const enabledCfg = loadConfig({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "anon-key",
    OPENLIB_GITHUB_OAUTH_ENABLED: "true"
  }, { allowProjectRefFallback: false });
  assert.equal(enabledCfg.githubOAuthEnabled, true);
  assert.equal(getPublicConfig(enabledCfg).githubOAuthEnabled, true);

  const legacyCfgSrc = fs.readFileSync(path.join(process.cwd(), "public", "firebase-config.js"), "utf8");
  assert.match(legacyCfgSrc, /GITHUB_OAUTH_UI_ENABLED\s*=\s*false/);
  const pkceSrc = fs.readFileSync(path.join(process.cwd(), "public", "supabase-client.js"), "utf8");
  assert.match(pkceSrc, /flowType:\s*['"]pkce['"]/);
  assert.match(pkceSrc, /persistSession:\s*true/);
  assert.match(pkceSrc, /detectSessionInUrl:\s*false/);
  assert.match(fs.readFileSync(path.join(__dirname, "../public/js/core/supabase-facade.js"), "utf8"), /exchangeCodeForSession/);
});

test("Phase 5A gated OFF hides GitHub UI in SSR and blocks standalone GitHub auth without breaking Google", async () => {
  const cfg = loadConfig({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "service-secret",
    OPENLIB_GITHUB_OAUTH_ENABLED: "false"
  }, { allowProjectRefFallback: false });

  const mock = makePhase5MockClients();
  const server = createApp({ config: cfg, authService: createAuthService(mock) });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const homeHtml = await (await fetch(`${baseUrl}/`)).text();
    assert.match(homeHtml, /id="google-signin-btn"/);
    assert.doesNotMatch(homeHtml, /id="github-signin-btn"/);
    assert.match(homeHtml, /"githubOAuthEnabled":false/);

    // Google login still works
    const googRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Authorization: "Bearer admin-google-jwt" }
    });
    assert.equal(googRes.status, 200);

    // GitHub login & provisioning blocked while disabled
    const ghSess = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Authorization: "Bearer new-github-jwt" }
    });
    assert.equal(ghSess.status, 403);

    const ghProv = await fetch(`${baseUrl}/api/auth/provision`, {
      method: "POST",
      headers: { Authorization: "Bearer new-github-jwt" }
    });
    assert.equal(ghProv.status, 403);

    const linkIntentOff = await fetch(`${baseUrl}/api/auth/identities/link-intent`, {
      method: "POST",
      headers: {
        Authorization: "Bearer admin-google-jwt",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ provider: "github.com", confirmed: true })
    });
    assert.equal(linkIntentOff.status, 403);
    const disabledOnlyMethod = await fetch(`${baseUrl}/api/auth/identities/unlink`, {
      method: "POST",
      headers: { Authorization: "Bearer admin-github-only-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "google.com", confirmed: true })
    });
    assert.equal(disabledOnlyMethod.status, 409);
    assert.deepEqual(mock.userRecords.get(ADMIN_UUID).linked_providers, ["google.com"]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Phase 5A gated ON enforces isolated provisioning, anti-email-merge, explicit linking, unlinking, and quarantine safety", async () => {
  const cfg = loadConfig({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "service-secret",
    OPENLIB_GITHUB_OAUTH_ENABLED: "true"
  }, { allowProjectRefFallback: false });

  const mock = makePhase5MockClients();
  const quarantineSnapshotBefore = structuredClone({
    profile: mock.profiles.get(QUARANTINED_LEGACY_GH_UUID),
    userRecord: mock.userRecords.get(QUARANTINED_LEGACY_GH_UUID),
    aliases: mock.aliases.filter((a) => a.supabase_user_id === QUARANTINED_LEGACY_GH_UUID)
  });

  const server = createApp({ config: cfg, authService: createAuthService(mock) });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. SSR renders both Google & GitHub triggers and public config flag = true
    const homeHtml = await (await fetch(`${baseUrl}/`)).text();
    assert.match(homeHtml, /id="google-signin-btn"/);
    assert.match(homeHtml, /id="github-signin-btn"/);
    assert.match(homeHtml, /id="drawer-github-signin-btn"/);
    assert.match(homeHtml, /"githubOAuthEnabled":true/);

    // 2. Unprovisioned GitHub user gets 403 on GET /api/auth/session before explicit provision
    const unprovSession = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Authorization: "Bearer new-github-jwt" }
    });
    assert.equal(unprovSession.status, 403);

    // A partial profile insert is recoverable without creating another identity or changing its UUID.
    mock.failNextUserRecordInsert();
    const partialProvision = await fetch(`${baseUrl}/api/auth/provision`, {
      method: "POST", headers: { Authorization: "Bearer new-github-jwt" }
    });
    assert.equal(partialProvision.status, 500);
    assert.equal(mock.profiles.has(NEW_GITHUB_UUID), true);
    assert.equal(mock.userRecords.has(NEW_GITHUB_UUID), false);

    // 3. Explicit retry creates the missing user_record for the same UUID.
    const provRes = await fetch(`${baseUrl}/api/auth/provision`, {
      method: "POST",
      headers: { Authorization: "Bearer new-github-jwt" }
    });
    assert.equal(provRes.status, 200);
    const provData = await provRes.json();
    assert.equal(provData.user.id, NEW_GITHUB_UUID);
    assert.equal(provData.userRecord.provider, "github.com");
    assert.deepEqual(provData.userRecord.linkedProviders, ["github.com"]);
    assert.equal(provData.userRecord.role, "user");
    assert.equal(provData.authFlags.isSiteAdmin, false);

    // Subsequent login with existing GitHub user works on GET /api/auth/session
    const existingGhSess = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Authorization: "Bearer new-github-jwt" }
    });
    assert.equal(existingGhSess.status, 200);

    // 4. Anti-email-merge & privilege-escalation protection:
    // Matching email ("shared-admin@example.com") with spoofed user_metadata.role="admin" MUST NOT merge into ADMIN_UUID
    const collisionProvRes = await fetch(`${baseUrl}/api/auth/provision`, {
      method: "POST",
      headers: { Authorization: "Bearer same-email-github-spoof-jwt" }
    });
    assert.equal(collisionProvRes.status, 200);
    const collisionProv = await collisionProvRes.json();
    assert.equal(collisionProv.user.id, SAME_EMAIL_GITHUB_UUID);
    assert.notEqual(collisionProv.user.id, ADMIN_UUID);
    assert.equal(collisionProv.userRecord.role, "user");
    assert.equal(collisionProv.authFlags.isSiteAdmin, false);
    assert.equal(mock.userRecords.get(ADMIN_UUID).primary_provider, "google.com");
    assert.deepEqual(mock.userRecords.get(ADMIN_UUID).linked_providers, ["google.com"]);

    const unverifiedRes = await fetch(`${baseUrl}/api/auth/provision`, {
      method: "POST", headers: { Authorization: "Bearer unverified-same-email-jwt" }
    });
    assert.equal(unverifiedRes.status, 200);
    const unverified = await unverifiedRes.json();
    assert.equal(unverified.user.id, "44444444-5555-4666-8777-888888888888");
    assert.equal(unverified.userRecord.role, "user");
    assert.equal(mock.profiles.get(ADMIN_UUID).email, "shared-admin@example.com");

    // 5. Explicit authenticated linking confirmation requirements
    const linkNoConfirm = await fetch(`${baseUrl}/api/auth/identities/link-intent`, {
      method: "POST",
      headers: {
        Authorization: "Bearer admin-google-jwt",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ provider: "github.com" })
    });
    assert.equal(linkNoConfirm.status, 400);

    const linkAlreadyGoogle = await fetch(`${baseUrl}/api/auth/identities/link-intent`, {
      method: "POST",
      headers: {
        Authorization: "Bearer admin-google-jwt",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ provider: "google.com", confirmed: true })
    });
    assert.equal(linkAlreadyGoogle.status, 409);

    const linkConfirmedOk = await fetch(`${baseUrl}/api/auth/identities/link-intent`, {
      method: "POST",
      headers: {
        Authorization: "Bearer admin-google-jwt",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ provider: "github.com", confirmed: true })
    });
    assert.equal(linkConfirmedOk.status, 200);
    const linkPayload = await linkConfirmedOk.json();
    assert.equal(linkPayload.primaryProviderPreserve, "google.com");
    assert.equal(linkPayload.confirmedForUid, ADMIN_UUID);

    // 6. After Supabase links GitHub onto ADMIN_UUID, session preserves Google primary, admin role, UUID & aliases
    const dualSessRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Authorization: "Bearer admin-linked-dual-jwt" }
    });
    assert.equal(dualSessRes.status, 200);
    const dualSess = await dualSessRes.json();
    assert.equal(dualSess.user.id, ADMIN_UUID);
    assert.equal(dualSess.userRecord.provider, "google.com");
    assert.deepEqual(dualSess.userRecord.linkedProviders, ["google.com", "github.com"]);
    assert.equal(dualSess.userRecord.role, "admin");
    assert.equal(dualSess.aliases[0].firebase_uid, "p7ku3FYRMIbKjjgF0B9v12V609p1");

    // 7. Unlinking protection: sole identity blocked (400), secondary identity allowed
    const soleUnlink = await fetch(`${baseUrl}/api/auth/identities/unlink`, {
      method: "POST",
      headers: {
        Authorization: "Bearer new-github-jwt",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ provider: "github.com", confirmed: true })
    });
    assert.equal(soleUnlink.status, 400);

    const stillLinked = await fetch(`${baseUrl}/api/auth/identities/unlink`, {
      method: "POST",
      headers: { Authorization: "Bearer admin-linked-dual-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "github.com", confirmed: true })
    });
    assert.equal(stillLinked.status, 409);
    assert.deepEqual(mock.userRecords.get(ADMIN_UUID).linked_providers, ["google.com", "github.com"]);

    mock.failNextUserRecordUpdate();
    const failedReconcile = await fetch(`${baseUrl}/api/auth/identities/unlink`, {
      method: "POST",
      headers: { Authorization: "Bearer admin-google-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "github.com", confirmed: true })
    });
    assert.equal(failedReconcile.status, 503);
    assert.deepEqual(mock.userRecords.get(ADMIN_UUID).linked_providers, ["google.com", "github.com"]);

    const secondaryUnlink = await fetch(`${baseUrl}/api/auth/identities/unlink`, {
      method: "POST",
      headers: {
        Authorization: "Bearer admin-google-jwt",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ provider: "github.com", confirmed: true })
    });
    assert.equal(secondaryUnlink.status, 200);
    const unlinkedData = await secondaryUnlink.json();
    assert.deepEqual(unlinkedData.linkedProviders, ["google.com"]);
    assert.equal(unlinkedData.primaryProvider, "google.com");
    assert.equal(mock.userRecords.get(ADMIN_UUID).role, "admin");
    assert.equal(mock.userRecords.get(ADMIN_UUID).legacy_firebase_uid, "p7ku3FYRMIbKjjgF0B9v12V609p1");
    const retryReconcile = await fetch(`${baseUrl}/api/auth/identities/unlink`, {
      method: "POST",
      headers: { Authorization: "Bearer admin-google-jwt", "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "github.com", confirmed: true })
    });
    assert.equal(retryReconcile.status, 200);
    assert.deepEqual(mock.userRecords.get(ADMIN_UUID).linked_providers, ["google.com"]);

    mock.failNextUserRecordUpdate();
    const failedSessionSync = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Authorization: "Bearer admin-google-jwt" }
    });
    assert.equal(failedSessionSync.status, 503);

    // 8. Quarantined legacy Firebase GitHub account & alias are completely untouched
    const quarantineSnapshotAfter = {
      profile: mock.profiles.get(QUARANTINED_LEGACY_GH_UUID),
      userRecord: mock.userRecords.get(QUARANTINED_LEGACY_GH_UUID),
      aliases: mock.aliases.filter((a) => a.supabase_user_id === QUARANTINED_LEGACY_GH_UUID)
    };
    assert.deepEqual(quarantineSnapshotAfter, quarantineSnapshotBefore);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Phase 5A client supabase-facade enforces feature gate, friendly link conflicts, and sole-provider unlink block", async () => {
  const { register } = require("node:module");
  const publicDirUrl = pathToFileURL(path.join(process.cwd(), "public") + path.sep).href;
  const loaderSource = `
    export async function resolve(specifier, context, nextResolve) {
      if (specifier.startsWith("/")) {
        return nextResolve(new URL(specifier.slice(1), ${JSON.stringify(publicDirUrl)}).href, context);
      }
      return nextResolve(specifier, context);
    }
  `;
  register(`data:text/javascript;base64,${Buffer.from(loaderSource).toString("base64")}`);

  const prevWindow = global.window;
  const linkCalls = [];
  const signInCalls = [];
  let mockIdentities = [{ provider: "google", id: "goog-1" }];
  let duplicateNext = false;
  let unlinkCalls = 0;
  let failPostUnlinkVerification = false;

  global.window = {
    location: { origin: "https://openlib.app", href: "https://openlib.app/", pathname: "/" },
    __OPENLIB_PUBLIC_CONFIG__: {
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon-key",
      githubOAuthEnabled: false
    },
    supabase: {
      createClient() {
        return {
          auth: {
            onAuthStateChange() {
              return { data: { subscription: { unsubscribe() {} } } };
            },
            async getSession() {
              return {
                data: {
                  session: {
                    access_token: "tok-1",
                    expires_at: Math.floor(Date.now() / 1000) + 3600,
                    user: {
                      id: ADMIN_UUID,
                      email: "user@example.com",
                      email_confirmed_at: "2026-12-02T00:00:00Z",
                      identities: mockIdentities,
                      user_metadata: { full_name: "Test" },
                      app_metadata: { provider: "google" }
                    }
                  }
                },
                error: null
              };
            },
            async getUser() {
              if (failPostUnlinkVerification && unlinkCalls > 0) {
                return { data: { user: null }, error: { message: "verification unavailable" } };
              }
              return { data: { user: { id: ADMIN_UUID, identities: mockIdentities } }, error: null };
            },
            async signInWithOAuth(opts) {
              signInCalls.push(opts);
              return { data: {}, error: null };
            },
            async linkIdentity(opts) {
              linkCalls.push(opts);
              if (duplicateNext) {
                return { error: { message: "Identity already exists on another user" } };
              }
              return { data: {}, error: null };
            },
            async unlinkIdentity(ident) {
              unlinkCalls += 1;
              mockIdentities = mockIdentities.filter((i) => i.provider !== ident.provider);
              return { error: null };
            }
          }
        };
      }
    }
  };

  try {
    const facadeUrl = pathToFileURL(path.join(process.cwd(), "public", "js", "core", "supabase-facade.js")).href;
    const facade = await import(`${facadeUrl}?t=${Date.now()}`);

    assert.equal(facade.isGitHubAuthEnabled(), false);
    await assert.rejects(() => facade.signInWithGitHub(), /disabled/i);

    mockIdentities = [{ provider: "google", id: "goog-1" }, { provider: "github", id: "gh-1" }];
    await assert.rejects(() => facade.unlinkProviderFromCurrentUser("google.com"), /Keep Google connected/i);
    assert.equal(unlinkCalls, 0);
    mockIdentities = [{ provider: "google", id: "goog-1" }];

    global.window.__OPENLIB_PUBLIC_CONFIG__.githubOAuthEnabled = true;
    assert.equal(facade.isGitHubAuthEnabled(), true);
    await facade.signInWithGitHub();
    assert.equal(signInCalls.length, 1);
    assert.equal(signInCalls[0].provider, "github");

    await assert.rejects(() => facade.unlinkProviderFromCurrentUser("google.com"), /only remaining sign-in method/i);

    mockIdentities = [{ provider: "google", id: "goog-1" }, { provider: "github", id: "gh-1" }];
    failPostUnlinkVerification = true;
    await assert.rejects(() => facade.unlinkProviderFromCurrentUser("github.com"), (err) => err.code === "auth/unlink-needs-reconciliation");
    assert.equal(unlinkCalls, 1);
    assert.deepEqual(mockIdentities.map((i) => i.provider), ["google"]);
    failPostUnlinkVerification = false;

    duplicateNext = true;
    await assert.rejects(
      () => facade.linkProviderToCurrentUser("github.com"),
      /already linked to another OpenLib account/i
    );

    duplicateNext = false;
    await facade.linkProviderToCurrentUser("github.com");
    assert.equal(linkCalls.at(-1).provider, "github");
  } finally {
    if (prevWindow === undefined) delete global.window;
    else global.window = prevWindow;
  }
});
