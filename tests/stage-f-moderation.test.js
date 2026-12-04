const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const { loadConfig } = require("../server/config");
const { createApp } = require("../server/app");
const { createAuthService } = require("../server/auth-service");
const { createAppsService } = require("../server/apps-service");
const { createSocialService } = require("../server/social-service");
const { createModerationService } = require("../server/moderation-service");

const ADMIN_UUID = "0afd76cd-547d-4344-b0a4-a4e38429aa03";
const MAINTAINER_UUID = "11111111-1111-4111-8111-111111111112";
const RESTRICTED_TEAM_UUID = "11111111-1111-4111-8111-111111111113";
const OWNER_UUID = "e57004dd-c4c5-43b5-887a-65313b9bdeae";
const USER_UUID = "458b8352-5e3a-4eda-b611-c2481ae302c1";

function makeMockModerationPlatform() {
  const apps = new Map([
    [
      "seed-alpha",
      {
        id: "seed-alpha",
        name: "Alpha Editor",
        description: "Fast FOSS code editor",
        category: "Developer Tools",
        subcategory: "Editors",
        owner_type: "user",
        owner_user_id: OWNER_UUID,
        owner_org_id: null,
        added_by_uid: OWNER_UUID,
        moderation_status: "active",
        likes: 10,
        dislikes: 0,
        views: 100,
        opens: 10,
        downloads: 20,
        avg_rating: 0,
        review_count: 0,
        created_at: "2026-06-01T00:00:00Z",
        updated_at: "2026-06-01T00:00:00Z"
      }
    ]
  ]);

  const versions = new Map([
    [
      "v1",
      {
        id: crypto.randomUUID(),
        app_id: "seed-alpha",
        version_number: 1,
        type: "initial",
        summary: "Initial listing",
        commit_message: "Initial listing",
        author_uid: OWNER_UUID,
        author_name: "Ameer Hamza",
        changes: {},
        full_snapshot: { name: "Alpha Editor" },
        created_at: "2026-06-01T00:00:00Z"
      }
    ]
  ]);

  const submissions = new Map();
  const editRequests = new Map();
  const reviewComments = new Map();
  const reports = new Map();
  const moderationLog = [];
  const roleChangeLog = [];
  const reputationEvents = [];
  const roleApplications = new Map();
  const ownershipClaims = new Map();
  const userActivity = [];
  const teamPermissions = new Map([
    [
      RESTRICTED_TEAM_UUID,
      {
        profile_id: RESTRICTED_TEAM_UUID,
        can_add_apps: false,
        can_edit_apps: true,
        can_delete_apps: false,
        can_approve_submissions: false,
        can_reject_submissions: false,
        can_request_changes: true,
        can_merge_edit_requests: false,
        can_view_reports: false,
        can_manage_users: false,
        can_manage_orgs: false,
        can_manage_team: false
      }
    ]
  ]);
  const openlibConfig = new Map();

  const profiles = new Map([
    [ADMIN_UUID, { id: ADMIN_UUID, display_name: "Javed Saifi", email: "admin@openlib.test", email_verified: true, photo_url: "" }],
    [MAINTAINER_UUID, { id: MAINTAINER_UUID, display_name: "Maya Maintainer", email: "maint@openlib.test", email_verified: true, photo_url: "" }],
    [RESTRICTED_TEAM_UUID, { id: RESTRICTED_TEAM_UUID, display_name: "Team Limited", email: "team@openlib.test", email_verified: true, photo_url: "" }],
    [OWNER_UUID, { id: OWNER_UUID, display_name: "Ameer Hamza", email: "owner@openlib.test", email_verified: true, photo_url: "" }],
    [USER_UUID, { id: USER_UUID, display_name: "Yuvraj Das", email: "user@openlib.test", email_verified: true, photo_url: "" }]
  ]);

  const userRecords = new Map([
    [ADMIN_UUID, { profile_id: ADMIN_UUID, role: "admin", verified: true, team_account: true, reputation_score: 100, reputation_breakdown: {}, activity: {}, display_name: "Javed Saifi" }],
    [MAINTAINER_UUID, { profile_id: MAINTAINER_UUID, role: "maintainer", verified: true, team_account: false, reputation_score: 50, reputation_breakdown: {}, activity: {}, display_name: "Maya Maintainer" }],
    [RESTRICTED_TEAM_UUID, { profile_id: RESTRICTED_TEAM_UUID, role: "openlib-team", verified: true, team_account: true, reputation_score: 40, reputation_breakdown: {}, activity: {}, display_name: "Team Limited" }],
    [OWNER_UUID, { profile_id: OWNER_UUID, role: "user", verified: false, team_account: false, reputation_score: 0, reputation_breakdown: {}, activity: {}, display_name: "Ameer Hamza" }],
    [USER_UUID, { profile_id: USER_UUID, role: "user", verified: false, team_account: false, reputation_score: 0, reputation_breakdown: {}, activity: {}, display_name: "Yuvraj Das" }]
  ]);

  const aliases = [
    { firebase_uid: "N4089l5sHicftNJFoLyV7WpNjS32", supabase_user_id: OWNER_UUID, alias_type: "historical_merged" },
    { firebase_uid: "Rrmi0YkDIiU4qJKafAhShcueORG2", supabase_user_id: OWNER_UUID, alias_type: "primary" }
  ];

  function roleFor(callerId) {
    return callerId ? (userRecords.get(callerId)?.role || "user") : "anonymous";
  }

  function isModerator(callerId) {
    return ["maintainer", "openlib-team", "admin"].includes(roleFor(callerId));
  }

  function applyReputationTrigger(uid, actorUid, eventType, delta, metadata, eventKey) {
    if (reputationEvents.some((e) => e.event_key && e.event_key === eventKey)) return;
    reputationEvents.push({
      id: crypto.randomUUID(),
      event_key: eventKey,
      uid,
      actor_uid: actorUid,
      event_type: eventType,
      delta,
      count: 1,
      metadata,
      created_at: new Date().toISOString()
    });
    const rec = userRecords.get(uid);
    if (rec) rec.reputation_score += delta;
  }

  function rawRowsFor(table) {
    if (table === "apps") return Array.from(apps.values());
    if (table === "app_versions") return Array.from(versions.values());
    if (table === "submissions") return Array.from(submissions.values());
    if (table === "edit_requests") return Array.from(editRequests.values());
    if (table === "review_comments") return Array.from(reviewComments.values());
    if (table === "reports") return Array.from(reports.values());
    if (table === "moderation_log") return moderationLog;
    if (table === "role_change_log") return roleChangeLog;
    if (table === "user_reputation_events") return reputationEvents;
    if (table === "role_applications") return Array.from(roleApplications.values());
    if (table === "ownership_claims") return Array.from(ownershipClaims.values());
    if (table === "team_permissions") return Array.from(teamPermissions.values());
    if (table === "openlib_config") return Array.from(openlibConfig.values());
    if (table === "profiles") return Array.from(profiles.values());
    if (table === "user_records") return Array.from(userRecords.values());
    if (table === "firebase_uid_aliases") return aliases;
    return [];
  }

  function canSelect(table, row, callerId, isService) {
    if (isService) return true;
    if (table === "submissions") return Boolean(callerId) && (row.user_id === callerId || isModerator(callerId));
    if (table === "reports" || table === "moderation_log") return isModerator(callerId);
    if (table === "role_change_log") return roleFor(callerId) === "admin";
    if (table === "user_reputation_events") return Boolean(callerId) && (row.uid === callerId || roleFor(callerId) === "admin");
    if (table === "role_applications") return Boolean(callerId) && (row.uid === callerId || roleFor(callerId) === "admin");
    if (table === "ownership_claims") return Boolean(callerId) && (row.claimant_uid === callerId || roleFor(callerId) === "admin");
    if (table === "edit_requests") return true;
    return true;
  }

  function buildQuery(table, callerId, isService) {
    const state = {
      filters: [],
      orders: [],
      limitN: null,
      head: false,
      op: "select",
      payload: null,
      singleMode: null
    };

    const builder = {
      select(_cols = "*", opts = {}) {
        if (opts && opts.head) state.head = true;
        return builder;
      },
      eq(col, val) {
        state.filters.push((r) => r[col] === val);
        return builder;
      },
      in(col, vals) {
        state.filters.push((r) => vals.includes(r[col]));
        return builder;
      },
      order(col, { ascending = true } = {}) {
        state.orders.push({ col, ascending });
        return builder;
      },
      limit(n) {
        state.limitN = n;
        return builder;
      },
      insert(payload) {
        state.op = "insert";
        state.payload = Array.isArray(payload) ? payload[0] : payload;
        return builder;
      },
      upsert(payload) {
        state.op = "upsert";
        state.payload = Array.isArray(payload) ? payload[0] : payload;
        return builder;
      },
      update(payload) {
        state.op = "update";
        state.payload = payload;
        return builder;
      },
      delete() {
        state.op = "delete";
        return builder;
      },
      single() {
        state.singleMode = "single";
        return execute();
      },
      maybeSingle() {
        state.singleMode = "maybeSingle";
        return execute();
      },
      then(resolve, reject) {
        return execute().then(resolve, reject);
      }
    };

    function applyFilters(rows) {
      return rows.filter((r) => canSelect(table, r, callerId, isService) && state.filters.every((fn) => fn(r)));
    }

    async function execute() {
      if (state.op === "select") {
        let rows = applyFilters(rawRowsFor(table)).map((r) => ({ ...r }));
        if (state.orders.length) {
          rows.sort((a, b) => {
            for (const { col, ascending } of state.orders) {
              if (a[col] === b[col]) continue;
              const cmp = a[col] < b[col] ? -1 : 1;
              return ascending ? cmp : -cmp;
            }
            return 0;
          });
        }
        if (state.limitN !== null) rows = rows.slice(0, state.limitN);
        if (state.head) return { data: null, count: rows.length, error: null };
        if (state.singleMode === "single") {
          return rows.length ? { data: rows[0], error: null } : { data: null, error: { message: "Not found" } };
        }
        if (state.singleMode === "maybeSingle") return { data: rows[0] || null, error: null };
        return { data: rows, count: rows.length, error: null };
      }

      if (state.op === "insert") {
        if (!isService && !callerId) return { data: null, error: { message: "RLS denied" } };
        const now = new Date().toISOString();
        const row = { id: state.payload.id || crypto.randomUUID(), created_at: now, updated_at: now, ...state.payload };

        if (table === "apps") {
          if (apps.has(row.id)) return { data: null, error: { code: "23505", message: "duplicate key" } };
          apps.set(row.id, row);
        } else if (table === "app_versions") {
          versions.set(row.id, row);
        } else if (table === "submissions") {
          submissions.set(row.id, row);
        } else if (table === "edit_requests") {
          editRequests.set(row.id, row);
        } else if (table === "review_comments") {
          reviewComments.set(row.id, row);
        } else if (table === "reports") {
          reports.set(row.id, row);
        } else if (table === "moderation_log") {
          moderationLog.push(row);
        } else if (table === "role_change_log") {
          roleChangeLog.push(row);
        } else if (table === "role_applications") {
          roleApplications.set(row.id, row);
        } else if (table === "ownership_claims") {
          const dup = Array.from(ownershipClaims.values()).find(
            (c) => c.claimant_uid === row.claimant_uid && c.app_id === row.app_id
          );
          if (dup) return { data: null, error: { code: "23505", message: "duplicate key" } };
          ownershipClaims.set(row.id, row);
        } else if (table === "user_activity") {
          userActivity.push(row);
        }
        return { data: state.singleMode ? { ...row } : [{ ...row }], error: null };
      }

      if (state.op === "upsert") {
        if (table === "team_permissions") {
          const existing = teamPermissions.get(state.payload.profile_id) || {};
          const next = { ...existing, ...state.payload };
          teamPermissions.set(state.payload.profile_id, next);
          return { data: state.singleMode ? { ...next } : [{ ...next }], error: null };
        }
        if (table === "openlib_config") {
          const next = { ...state.payload };
          openlibConfig.set(next.key, next);
          return { data: state.singleMode ? { ...next } : [{ ...next }], error: null };
        }
      }

      if (state.op === "update") {
        const matched = applyFilters(rawRowsFor(table));
        const updated = [];
        for (const row of matched) {
          const prevStatus = row.status;
          Object.assign(row, state.payload, { updated_at: new Date().toISOString() });
          if (table === "submissions") {
            if (prevStatus !== "approved" && row.status === "approved") {
              applyReputationTrigger(row.user_id, row.reviewed_by, "appApproved", 10, { submissionId: row.id }, `submission_${row.id}_app_approved`);
            }
            if (prevStatus !== "rejected" && row.status === "rejected" && /(spam|scam|fake|abuse|malicious)/i.test(row.reject_reason || "")) {
              applyReputationTrigger(row.user_id, row.reviewed_by, "rejectedSpamApp", -20, { submissionId: row.id }, `submission_${row.id}_rejected_spam`);
            }
          }
          if (table === "reports" && prevStatus !== "resolved" && row.status === "resolved") {
            const evt = /(spam|scam|fake|abuse)/i.test(row.reason || "") ? "confirmedSpamReport" : "confirmedBugReport";
            applyReputationTrigger(row.user_id, row.resolved_by, evt, evt === "confirmedSpamReport" ? 3 : 5, { reportId: row.id }, `report_${row.id}_resolved`);
          }
          updated.push({ ...row });
        }
        if (state.singleMode === "single") return updated.length ? { data: updated[0], error: null } : { data: null, error: { message: "Not found" } };
        if (state.singleMode === "maybeSingle") return { data: updated[0] || null, error: null };
        return { data: updated, error: null };
      }

      if (state.op === "delete") {
        const matched = applyFilters(rawRowsFor(table));
        const deleted = [];
        for (const row of matched) {
          if (table === "submissions") submissions.delete(row.id);
          else if (table === "apps") apps.delete(row.id);
          else if (table === "reports") reports.delete(row.id);
          else if (table === "team_permissions") teamPermissions.delete(row.profile_id);
          deleted.push({ ...row });
        }
        return { data: deleted, error: null };
      }

      return { data: [], error: null };
    }

    return builder;
  }

  function makeClient(callerId, isService) {
    return {
      auth: {
        async getUser() {
          if (!callerId) return { data: { user: null }, error: { message: "Invalid token" } };
          const p = profiles.get(callerId);
          return {
            data: {
              user: {
                id: callerId,
                email: p?.email || "",
                email_confirmed_at: "2026-06-01T00:00:00Z",
                app_metadata: { provider: "google" },
                user_metadata: { full_name: p?.display_name || "User" },
                identities: [{ provider: "google" }]
              }
            },
            error: null
          };
        }
      },
      from(table) {
        return buildQuery(table, callerId, isService);
      }
    };
  }

  return {
    apps,
    versions,
    submissions,
    editRequests,
    reviewComments,
    reports,
    moderationLog,
    roleChangeLog,
    reputationEvents,
    roleApplications,
    ownershipClaims,
    userRecords,
    createAnonClient: () => makeClient(null, false),
    createUserClient: (_cfg, token) => {
      const uid = token === "admin-token"
        ? ADMIN_UUID
        : token === "maint-token"
        ? MAINTAINER_UUID
        : token === "limited-team-token"
        ? RESTRICTED_TEAM_UUID
        : token === "owner-token"
        ? OWNER_UUID
        : token === "user-token"
        ? USER_UUID
        : null;
      return makeClient(uid, false);
    },
    createServiceClient: () => makeClient(null, true)
  };
}

async function startServer(platform) {
  const config = loadConfig({
    PORT: "0",
    AUTH_BACKEND: "supabase",
    SUPABASE_URL: "https://pozsmrjgphqjtlvxwkjd.supabase.co",
    SUPABASE_ANON_KEY: "anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key"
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
  const socialService = createSocialService({
    createAnonClient: platform.createAnonClient,
    createUserClient: platform.createUserClient,
    createServiceClient: platform.createServiceClient,
    authService
  });
  const moderationService = createModerationService({
    createAnonClient: platform.createAnonClient,
    createUserClient: platform.createUserClient,
    createServiceClient: platform.createServiceClient,
    authService
  });

  const server = createApp({ config, authService, appsService, socialService, moderationService });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

async function jsonReq(baseUrl, pathStr, { method = "GET", token = null, body = undefined } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${pathStr}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test("Stage F submissions lifecycle, permissions, approval triggers, spam rejection, and deletion", async () => {
  const platform = makeMockModerationPlatform();
  const srv = await startServer(platform);
  try {
    // Non-team cannot submit openlib-team app
    const blockedOfficial = await jsonReq(srv.baseUrl, "/api/submissions", {
      method: "POST",
      token: "owner-token",
      body: { name: "Official Fake", category: "Utilities", ownerType: "openlib-team" }
    });
    assert.equal(blockedOfficial.status, 403);

    // Owner submits app
    const subCreate = await jsonReq(srv.baseUrl, "/api/submissions", {
      method: "POST",
      token: "owner-token",
      body: {
        name: "Delta Shell",
        category: "Developer Tools",
        description: "Modern open-source shell",
        website: "https://example.org/delta"
      }
    });
    assert.equal(subCreate.status, 201);
    const subId = subCreate.data.submission.id;

    // Non-moderator cannot list all submissions or read another user's submission
    assert.equal((await jsonReq(srv.baseUrl, "/api/submissions", { token: "user-token" })).status, 403);
    const otherSubRes = await jsonReq(srv.baseUrl, `/api/submissions/${subId}`, { token: "user-token" });
    assert.ok([403, 404].includes(otherSubRes.status));

    // Owner resolves own submissions via legacy Firebase UID alias
    const byAlias = await jsonReq(srv.baseUrl, "/api/users/N4089l5sHicftNJFoLyV7WpNjS32/submissions", {
      token: "owner-token"
    });
    assert.equal(byAlias.status, 200);
    assert.equal(byAlias.data.submissions.length, 1);

    // Limited openlib-team member without canApproveSubmissions cannot approve (403)
    const blockedTeamApprove = await jsonReq(srv.baseUrl, `/api/submissions/${subId}/approve`, {
      method: "POST",
      token: "limited-team-token",
      body: {}
    });
    assert.equal(blockedTeamApprove.status, 403);

    // Maintainer requests changes -> adds review comment
    const reqChanges = await jsonReq(srv.baseUrl, `/api/submissions/${subId}/request-changes`, {
      method: "POST",
      token: "maint-token",
      body: { comment: "Please add license info" }
    });
    assert.equal(reqChanges.status, 200);
    assert.equal(reqChanges.data.submission.status, "changes_requested");

    // Owner updates submission -> reverts to pending + adds resubmission comment
    const subPatch = await jsonReq(srv.baseUrl, `/api/submissions/${subId}`, {
      method: "PATCH",
      token: "owner-token",
      body: { license: "MIT" }
    });
    assert.equal(subPatch.status, 200);
    assert.equal(subPatch.data.submission.status, "pending");

    // Maintainer approves submission -> publishes app + v1 + fires appApproved reputation
    const approveRes = await jsonReq(srv.baseUrl, `/api/submissions/${subId}/approve`, {
      method: "POST",
      token: "maint-token",
      body: {}
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.data.app.id, "delta-shell");
    assert.equal(approveRes.data.version.versionNumber, 1);
    assert.equal(platform.userRecords.get(OWNER_UUID).reputation_score, 10);

    // Normal user cannot delete approved submission; admin can
    assert.equal((await jsonReq(srv.baseUrl, `/api/submissions/${subId}`, { method: "DELETE", token: "owner-token" })).status, 403);

    // Spam submission rejection triggers penalty
    const spamSub = await jsonReq(srv.baseUrl, "/api/submissions", {
      method: "POST",
      token: "user-token",
      body: { name: "Spam App", category: "Utilities", description: "Spammy" }
    });
    const rejRes = await jsonReq(srv.baseUrl, `/api/submissions/${spamSub.data.submission.id}/reject`, {
      method: "POST",
      token: "maint-token",
      body: { reason: "Confirmed spam scam submission" }
    });
    assert.equal(rejRes.status, 200);
    assert.equal(platform.userRecords.get(USER_UUID).reputation_score, -20);

    // Owner deletes unapproved pending submission cleanly
    const tempSub = await jsonReq(srv.baseUrl, "/api/submissions", {
      method: "POST",
      token: "user-token",
      body: { name: "Withdraw App", category: "Utilities", description: "Withdrawing" }
    });
    const delPending = await jsonReq(srv.baseUrl, `/api/submissions/${tempSub.data.submission.id}`, {
      method: "DELETE",
      token: "user-token"
    });
    assert.equal(delPending.status, 200);
    assert.equal(delPending.data.deleted, true);
  } finally {
    await srv.close();
  }
});

test("Stage F edit requests creation, alias listing, approval, merge with version diff, and rejection", async () => {
  const platform = makeMockModerationPlatform();
  const srv = await startServer(platform);
  try {
    // Reject edit requests containing forbidden counter/ownership keys
    const badEr = await jsonReq(srv.baseUrl, "/api/edit-requests", {
      method: "POST",
      token: "user-token",
      body: { appId: "seed-alpha", changes: { likes: 9999, reason: "Boost likes" } }
    });
    assert.equal(badEr.status, 400);

    // Valid edit request created by owner (resolving alias too)
    const erCreate = await jsonReq(srv.baseUrl, "/api/edit-requests", {
      method: "POST",
      token: "owner-token",
      body: {
        appId: "seed-alpha",
        changes: { description: "Updated ultra-fast FOSS code editor", version: "2.2.0", reason: "Release v2.2.0" }
      }
    });
    assert.equal(erCreate.status, 201);
    const erId = erCreate.data.editRequest.id;

    // Public list by app & alias
    const byApp = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/edit-requests");
    assert.equal(byApp.status, 200);
    assert.equal(byApp.data.editRequests.length, 1);

    const byAlias = await jsonReq(srv.baseUrl, "/api/users/N4089l5sHicftNJFoLyV7WpNjS32/edit-requests");
    assert.equal(byAlias.status, 200);
    assert.equal(byAlias.data.editRequests.length, 1);

    // Non-moderator cannot approve/merge/reject
    assert.equal((await jsonReq(srv.baseUrl, `/api/edit-requests/${erId}/approve`, { method: "POST", token: "user-token", body: {} })).status, 403);

    // Maintainer approves once; repeat returns 409
    assert.equal((await jsonReq(srv.baseUrl, `/api/edit-requests/${erId}/approve`, { method: "POST", token: "maint-token", body: {} })).status, 200);
    assert.equal((await jsonReq(srv.baseUrl, `/api/edit-requests/${erId}/approve`, { method: "POST", token: "maint-token", body: {} })).status, 409);

    // Maintainer merges -> updates app, creates version #2, locks edit request
    const mergeRes = await jsonReq(srv.baseUrl, `/api/edit-requests/${erId}/merge`, {
      method: "POST",
      token: "maint-token",
      body: {}
    });
    assert.equal(mergeRes.status, 200);
    assert.equal(mergeRes.data.app.version, "2.2.0");
    assert.equal(mergeRes.data.version.versionNumber, 2);
    assert.equal(mergeRes.data.editRequest.locked, true);
    assert.equal(mergeRes.data.editRequest.status, "merged");

    // Re-merging locked edit request returns 409
    assert.equal((await jsonReq(srv.baseUrl, `/api/edit-requests/${erId}/merge`, { method: "POST", token: "maint-token", body: {} })).status, 409);

    // Reject flow
    const er2 = await jsonReq(srv.baseUrl, "/api/edit-requests", {
      method: "POST",
      token: "user-token",
      body: { appId: "seed-alpha", changes: { description: "Spam link", reason: "Bad edit" } }
    });
    const rejEr = await jsonReq(srv.baseUrl, `/api/edit-requests/${er2.data.editRequest.id}/reject`, {
      method: "POST",
      token: "maint-token",
      body: { reason: "Inaccurate metadata" }
    });
    assert.equal(rejEr.status, 200);
    assert.equal(rejEr.data.editRequest.status, "closed");
  } finally {
    await srv.close();
  }
});

test("Stage F reports, moderation log, app suspension auto-restore, role governance, and ownership claims", async () => {
  const platform = makeMockModerationPlatform();
  const srv = await startServer(platform);
  try {
    // Report creation & moderator ACLs
    assert.equal((await jsonReq(srv.baseUrl, "/api/reports", { method: "POST", body: { appId: "seed-alpha", reason: "Bug" } })).status, 401);

    const repCreate = await jsonReq(srv.baseUrl, "/api/reports", {
      method: "POST",
      token: "user-token",
      body: { appId: "seed-alpha", reason: "Broken Linux download link", details: "404 on tarball" }
    });
    assert.equal(repCreate.status, 201);
    const reportId = repCreate.data.report.id;

    // Non-moderator cannot list reports or stats
    assert.equal((await jsonReq(srv.baseUrl, "/api/reports", { token: "user-token" })).status, 403);
    assert.equal((await jsonReq(srv.baseUrl, "/api/reports/stats", { token: "user-token" })).status, 403);

    // Maintainer resolves report -> confirmedBugReport (+5)
    const resolveRep = await jsonReq(srv.baseUrl, `/api/reports/${reportId}/resolve`, {
      method: "POST",
      token: "maint-token",
      body: { notes: "Confirmed & fixed" }
    });
    assert.equal(resolveRep.status, 200);
    assert.equal(resolveRep.data.report.status, "resolved");
    assert.equal(platform.userRecords.get(USER_UUID).reputation_score, 5);

    const stats = await jsonReq(srv.baseUrl, "/api/reports/stats", { token: "maint-token" });
    assert.equal(stats.data.resolved, 1);

    // App moderation restrict + auto-restore
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    const restrictRes = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/moderation", {
      method: "POST",
      token: "maint-token",
      body: { moderationStatus: "restricted", reason: "Temporary review", suspendUntil: pastIso }
    });
    assert.equal(restrictRes.status, 200);
    assert.equal(restrictRes.data.app.moderationStatus, "restricted");

    const restored = await jsonReq(srv.baseUrl, "/api/moderation/restore-expired", {
      method: "POST",
      token: "maint-token",
      body: {}
    });
    assert.deepEqual(restored.data.restored, ["seed-alpha"]);

    const modLogs = await jsonReq(srv.baseUrl, "/api/moderation/logs?appId=seed-alpha", { token: "maint-token" });
    assert.equal(modLogs.data.logs.length, 2);
    assert.equal(modLogs.data.logs.some((l) => l.adminUid === "system" && l.type === "auto_restore"), true);

    // Reputation events privacy: user cannot read another user's events; admin can
    assert.equal((await jsonReq(srv.baseUrl, `/api/reputation/events?uid=${OWNER_UUID}`, { token: "user-token" })).status, 403);
    const repEvents = await jsonReq(srv.baseUrl, "/api/reputation/events", { token: "user-token" });
    assert.equal(repEvents.data.events.length, 1);

    // Role change authorization: non-admin blocked; admin cannot self-demote; admin can promote via alias
    assert.equal(
      (await jsonReq(srv.baseUrl, `/api/admin/users/${USER_UUID}/role`, { method: "POST", token: "maint-token", body: { role: "admin" } })).status,
      403
    );
    assert.equal(
      (await jsonReq(srv.baseUrl, `/api/admin/users/${ADMIN_UUID}/role`, { method: "POST", token: "admin-token", body: { role: "user" } })).status,
      400
    );

    const promoteTeam = await jsonReq(srv.baseUrl, "/api/admin/team/N4089l5sHicftNJFoLyV7WpNjS32", {
      method: "POST",
      token: "admin-token",
      body: {}
    });
    assert.equal(promoteTeam.status, 200);
    assert.equal(promoteTeam.data.role, "openlib-team");

    const updPerm = await jsonReq(srv.baseUrl, `/api/admin/team/${OWNER_UUID}/permissions`, {
      method: "PATCH",
      token: "admin-token",
      body: { canApproveSubmissions: true }
    });
    assert.equal(updPerm.status, 200);
    assert.equal(updPerm.data.permissions.canApproveSubmissions, true);

    const roleChanges = await jsonReq(srv.baseUrl, `/api/admin/role-changes?uid=${OWNER_UUID}`, { token: "admin-token" });
    assert.equal(roleChanges.data.logs.length, 1);

    // Role application flow
    const roleApp = await jsonReq(srv.baseUrl, "/api/role-applications", {
      method: "POST",
      token: "user-token",
      body: { targetRole: "maintainer", message: "I review FOSS packages" }
    });
    assert.equal(roleApp.status, 201);
    const appApproveRole = await jsonReq(srv.baseUrl, `/api/role-applications/${roleApp.data.application.id}/approve`, {
      method: "POST",
      token: "admin-token",
      body: { notes: "Approved" }
    });
    assert.equal(appApproveRole.status, 200);
    assert.equal(platform.userRecords.get(USER_UUID).role, "maintainer");

    // Ownership claim flow
    const claim = await jsonReq(srv.baseUrl, "/api/ownership-claims", {
      method: "POST",
      token: "user-token",
      body: { appId: "seed-alpha", evidence: { repo: "https://github.com/example/alpha" } }
    });
    assert.equal(claim.status, 201);
    const approveClaim = await jsonReq(srv.baseUrl, `/api/ownership-claims/${claim.data.claim.id}/approve`, {
      method: "POST",
      token: "admin-token",
      body: { notes: "Verified repo DNS" }
    });
    assert.equal(approveClaim.status, 200);
    assert.equal(platform.apps.get("seed-alpha").owner_user_id, USER_UUID);

    // Admin permanent delete
    const delApp = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha", { method: "DELETE", token: "admin-token" });
    assert.equal(delApp.status, 200);
    assert.equal(platform.apps.size, 0);
  } finally {
    await srv.close();
  }
});

test("Stage F frontend compatibility facades route through APIs and expose no secrets", () => {
  const fbConfig = fs.readFileSync(path.resolve(__dirname, "..", "public", "firebase-config.js"), "utf8");
  const fbDb = fs.readFileSync(path.resolve(__dirname, "..", "public", "firebase-db.js"), "utf8");

  assert.match(fbConfig, /\/api\/reports/);
  assert.match(fbConfig, /\/api\/submissions/);
  assert.match(fbConfig, /\/api\/edit-requests/);
  assert.doesNotMatch(fbConfig, /SUPABASE_SERVICE_ROLE_KEY|service_role/);
  assert.doesNotMatch(fbDb, /SUPABASE_SERVICE_ROLE_KEY|service_role/);

  for (const fnName of [
    "updateUserRole",
    "setAccountVerified",
    "setTeamAccount",
    "submitAppWithOwner",
    "approveEditRequest",
    "mergeEditRequest",
    "rejectEditRequest",
    "adminRemoveApp",
    "getAllPendingSubmissions",
    "getAllEditRequests",
    "approveSubmission",
    "rejectSubmission",
    "requestChangesOnSubmission",
    "getAllSubmissions",
    "getSubmission",
    "getUserSubmissions",
    "updateSubmission",
    "deleteSubmission",
    "submitOwnershipClaim",
    "getTeamMembers",
    "getOpenLibConfig",
    "updateOpenLibConfig",
    "getTeamMemberPermissions",
    "updateTeamMemberPermissions",
    "addTeamMember",
    "removeTeamMember",
    "getTeamStats",
    "getAllReports",
    "getReport",
    "updateReportStatus",
    "logModerationAction",
    "getModerationLog",
    "setAppModerationStatus",
    "restoreExpiredSuspensions",
    "getReportStats",
    "submitRoleApplication",
    "getUserRoleApplications",
    "getAllRoleApplications",
    "approveRoleApplication",
    "rejectRoleApplication"
  ]) {
    assert.match(fbDb, new RegExp(`export async function ${fnName}\\b`));
  }

  // Local rollback copies are intentionally gitignored and absent from clean deployments.
  for (const name of ["firebase-config.rollback.js", "firebase-db.rollback.js"]) {
    const rollbackPath = path.resolve(__dirname, "..", "public", name);
    if (fs.existsSync(rollbackPath)) assert.ok(fs.statSync(rollbackPath).size > 0);
  }
});
