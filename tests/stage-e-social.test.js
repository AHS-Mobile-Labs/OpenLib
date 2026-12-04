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

const ADMIN_UUID = "0afd76cd-547d-4344-b0a4-a4e38429aa03";
const MAINTAINER_UUID = "11111111-1111-4111-8111-111111111112";
const OWNER_UUID = "e57004dd-c4c5-43b5-887a-65313b9bdeae";
const OTHER_USER_UUID = "458b8352-5e3a-4eda-b611-c2481ae302c1";

const EDIT_REQ_UUID = "22222222-2222-4222-8222-222222222221";
const SUB_UUID = "33333333-3333-4333-8333-333333333331";

function makeMockSocialPlatform() {
  const apps = new Map([
    [
      "seed-alpha",
      {
        id: "seed-alpha",
        name: "Alpha Editor",
        description: "Fast FOSS code editor",
        category: "Developer Tools",
        owner_type: "user",
        owner_user_id: OWNER_UUID,
        moderation_status: "active",
        likes: 0,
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

  const reviews = new Map();
  const reviewVotes = new Map();
  const appVotes = new Map();
  const reviewComments = new Map();
  const bookmarks = new Map();
  const follows = new Map();
  const moderationLog = [];

  const editRequests = new Map([[EDIT_REQ_UUID, { id: EDIT_REQ_UUID, app_id: "seed-alpha", user_id: OWNER_UUID }]]);
  const submissions = new Map([[SUB_UUID, { id: SUB_UUID, user_id: OWNER_UUID, status: "pending" }]]);

  const profiles = new Map([
    [ADMIN_UUID, { id: ADMIN_UUID, display_name: "Javed Saifi", email: "admin@openlib.test", email_verified: true, photo_url: "" }],
    [MAINTAINER_UUID, { id: MAINTAINER_UUID, display_name: "Maya Maintainer", email: "maint@openlib.test", email_verified: true, photo_url: "" }],
    [OWNER_UUID, { id: OWNER_UUID, display_name: "Ameer Hamza", email: "owner@openlib.test", email_verified: true, photo_url: "" }],
    [OTHER_USER_UUID, { id: OTHER_USER_UUID, display_name: "Yuvraj Das", email: "user@openlib.test", email_verified: true, photo_url: "" }]
  ]);

  const userRecords = new Map([
    [ADMIN_UUID, { profile_id: ADMIN_UUID, role: "admin", verified: true, team_account: true, display_name: "Javed Saifi", photo_url: "" }],
    [MAINTAINER_UUID, { profile_id: MAINTAINER_UUID, role: "maintainer", verified: true, team_account: false, display_name: "Maya Maintainer", photo_url: "" }],
    [OWNER_UUID, { profile_id: OWNER_UUID, role: "user", verified: false, team_account: false, display_name: "Ameer Hamza", photo_url: "" }],
    [OTHER_USER_UUID, { profile_id: OTHER_USER_UUID, role: "user", verified: false, team_account: false, display_name: "Yuvraj Das", photo_url: "" }]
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

  function recomputeAppRating(appId) {
    const app = apps.get(appId);
    if (!app) return;
    const active = Array.from(reviews.values()).filter((r) => r.app_id === appId && !r.moderation_removed);
    app.review_count = active.length;
    app.avg_rating = active.length
      ? Math.round((active.reduce((s, r) => s + r.rating, 0) / active.length) * 10) / 10
      : 0;
  }

  function recomputeReviewVotes(reviewId) {
    const rev = reviews.get(reviewId);
    if (!rev) return;
    const all = Array.from(reviewVotes.values()).filter((v) => v.review_id === reviewId);
    rev.helpful = all.filter((v) => v.type === "helpful").length;
    rev.unhelpful = all.filter((v) => v.type === "unhelpful").length;
  }

  function rawRowsFor(table) {
    if (table === "apps") return Array.from(apps.values());
    if (table === "app_reviews") return Array.from(reviews.values());
    if (table === "review_votes") return Array.from(reviewVotes.values());
    if (table === "app_votes") return Array.from(appVotes.values());
    if (table === "review_comments") return Array.from(reviewComments.values());
    if (table === "bookmarks") return Array.from(bookmarks.values());
    if (table === "follows") return Array.from(follows.values());
    if (table === "edit_requests") return Array.from(editRequests.values());
    if (table === "submissions") return Array.from(submissions.values());
    if (table === "profiles") return Array.from(profiles.values());
    if (table === "user_records") return Array.from(userRecords.values());
    if (table === "firebase_uid_aliases") return aliases;
    if (table === "moderation_log") return moderationLog;
    return [];
  }

  function canSelectRow(table, row, callerId, isService) {
    if (isService) return true;
    if (table === "apps") return row.moderation_status === "active" || isModerator(callerId) || row.owner_user_id === callerId;
    if (table === "app_reviews") return !row.moderation_removed || row.author_uid === callerId || isModerator(callerId);
    if (table === "review_votes" || table === "app_votes" || table === "bookmarks") {
      return Boolean(callerId) && row.user_id === callerId;
    }
    if (table === "follows") return true;
    if (table === "review_comments") {
      if (row.edit_request_id) return true;
      if (row.submission_id) {
        const sub = submissions.get(row.submission_id);
        return Boolean(callerId) && (sub?.user_id === callerId || isModerator(callerId));
      }
      return false;
    }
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
        state.filters.push((row) => row[col] === val);
        return builder;
      },
      in(col, vals) {
        state.filters.push((row) => vals.includes(row[col]));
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
      return rows.filter((r) => canSelectRow(table, r, callerId, isService) && state.filters.every((fn) => fn(r)));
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
          if (!rows.length) return { data: null, error: { message: "Not found" } };
          return { data: rows[0], error: null };
        }
        if (state.singleMode === "maybeSingle") return { data: rows[0] || null, error: null };
        return { data: rows, count: rows.length, error: null };
      }

      if (state.op === "insert") {
        if (!isService && !callerId) return { data: null, error: { message: "RLS denied" } };

        if (table === "app_reviews") {
          const dup = Array.from(reviews.values()).find(
            (r) => r.app_id === state.payload.app_id && r.author_uid === state.payload.author_uid
          );
          if (dup) return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
          if (!isService && state.payload.author_uid !== callerId) return { data: null, error: { message: "RLS denied" } };
          const now = new Date().toISOString();
          const row = {
            id: crypto.randomUUID(),
            created_at: now,
            updated_at: now,
            helpful: 0,
            unhelpful: 0,
            moderation_removed: false,
            ...state.payload
          };
          reviews.set(row.id, row);
          recomputeAppRating(row.app_id);
          return { data: state.singleMode ? { ...row } : [{ ...row }], error: null };
        }

        if (table === "review_votes") {
          const dup = Array.from(reviewVotes.values()).find(
            (v) => v.review_id === state.payload.review_id && v.user_id === state.payload.user_id
          );
          if (dup) return { data: null, error: { code: "23505", message: "duplicate key" } };
          if (!isService && state.payload.user_id !== callerId) return { data: null, error: { message: "RLS denied" } };
          const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...state.payload };
          reviewVotes.set(row.id, row);
          // Simulate DB trigger trg_fn_review_vote_sync
          recomputeReviewVotes(row.review_id);
          return { data: state.singleMode ? { ...row } : [{ ...row }], error: null };
        }

        if (table === "app_votes") {
          const dup = Array.from(appVotes.values()).find(
            (v) => v.app_id === state.payload.app_id && v.user_id === state.payload.user_id
          );
          if (dup) return { data: null, error: { code: "23505", message: "duplicate key" } };
          if (!isService && state.payload.user_id !== callerId) return { data: null, error: { message: "RLS denied" } };
          const row = { id: crypto.randomUUID(), timestamp: new Date().toISOString(), ...state.payload };
          appVotes.set(row.id, row);
          return { data: state.singleMode ? { ...row } : [{ ...row }], error: null };
        }

        if (table === "bookmarks") {
          const key = `${state.payload.user_id}:${state.payload.app_id}`;
          if (bookmarks.has(key)) return { data: null, error: { code: "23505", message: "duplicate key" } };
          if (!isService && state.payload.user_id !== callerId) return { data: null, error: { message: "RLS denied" } };
          const row = { created_at: new Date().toISOString(), ...state.payload };
          bookmarks.set(key, row);
          return { data: [{ ...row }], error: null };
        }

        if (table === "follows") {
          if (state.payload.follower_id === state.payload.followee_id) {
            return { data: null, error: { code: "23514", message: "CHECK constraint violation" } };
          }
          const key = `${state.payload.follower_id}:${state.payload.followee_id}`;
          if (follows.has(key)) return { data: null, error: { code: "23505", message: "duplicate key" } };
          if (!isService && state.payload.follower_id !== callerId) return { data: null, error: { message: "RLS denied" } };
          const row = { created_at: new Date().toISOString(), ...state.payload };
          follows.set(key, row);
          return { data: [{ ...row }], error: null };
        }

        if (table === "review_comments") {
          const nonNullParents = (state.payload.edit_request_id ? 1 : 0) + (state.payload.submission_id ? 1 : 0);
          if (nonNullParents !== 1) return { data: null, error: { message: "review_comments_single_parent_chk" } };
          if (!isService && state.payload.author_uid !== callerId) return { data: null, error: { message: "RLS denied" } };
          if (!isService && state.payload.submission_id) {
            const sub = submissions.get(state.payload.submission_id);
            if (!sub || (sub.user_id !== callerId && !isModerator(callerId))) {
              return { data: null, error: { message: "RLS denied" } };
            }
          }
          const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...state.payload };
          reviewComments.set(row.id, row);
          return { data: state.singleMode ? { ...row } : [{ ...row }], error: null };
        }

        if (table === "moderation_log") {
          moderationLog.push({ id: crypto.randomUUID(), ...state.payload });
          return { data: [], error: null };
        }

        return { data: [], error: null };
      }

      if (state.op === "update") {
        if (!isService && !callerId) return { data: null, error: { message: "RLS denied" } };
        const matched = applyFilters(rawRowsFor(table));
        const updatedRows = [];
        for (const row of matched) {
          if (table === "app_reviews") {
            if (!isService && row.author_uid !== callerId && !isModerator(callerId)) {
              return { data: null, error: { message: "RLS denied" } };
            }
            Object.assign(row, state.payload, { updated_at: new Date().toISOString() });
            recomputeAppRating(row.app_id);
            updatedRows.push({ ...row });
          } else if (table === "review_votes") {
            if (!isService && row.user_id !== callerId) return { data: null, error: { message: "RLS denied" } };
            Object.assign(row, state.payload);
            // Simulate DB trigger trg_fn_review_vote_sync
            recomputeReviewVotes(row.review_id);
            updatedRows.push({ ...row });
          } else if (table === "app_votes") {
            if (!isService && row.user_id !== callerId) return { data: null, error: { message: "RLS denied" } };
            Object.assign(row, state.payload);
            updatedRows.push({ ...row });
          } else if (table === "review_comments") {
            if (!isService && !isModerator(callerId)) {
              return { data: null, error: { message: "RLS denied: moderator only" } };
            }
            Object.assign(row, state.payload);
            updatedRows.push({ ...row });
          } else {
            Object.assign(row, state.payload);
            updatedRows.push({ ...row });
          }
        }
        if (state.singleMode === "single") {
          return updatedRows.length ? { data: updatedRows[0], error: null } : { data: null, error: { message: "Not found" } };
        }
        if (state.singleMode === "maybeSingle") return { data: updatedRows[0] || null, error: null };
        return { data: updatedRows, error: null };
      }

      if (state.op === "delete") {
        if (!isService && !callerId) return { data: null, error: { message: "RLS denied" } };
        const matched = applyFilters(rawRowsFor(table));
        const deleted = [];
        for (const row of matched) {
          if (table === "app_reviews") {
            if (!isService && row.author_uid !== callerId && !isModerator(callerId)) continue;
            reviews.delete(row.id);
            recomputeAppRating(row.app_id);
            deleted.push({ ...row });
          } else if (table === "review_votes") {
            if (!isService && row.user_id !== callerId) continue;
            reviewVotes.delete(row.id);
            recomputeReviewVotes(row.review_id);
            deleted.push({ ...row });
          } else if (table === "app_votes") {
            if (!isService && row.user_id !== callerId) continue;
            appVotes.delete(row.id);
            deleted.push({ ...row });
          } else if (table === "bookmarks") {
            if (!isService && row.user_id !== callerId) continue;
            bookmarks.delete(`${row.user_id}:${row.app_id}`);
            deleted.push({ ...row });
          } else if (table === "follows") {
            if (!isService && row.follower_id !== callerId) continue;
            follows.delete(`${row.follower_id}:${row.followee_id}`);
            deleted.push({ ...row });
          } else if (table === "review_comments") {
            if (!isService && !isModerator(callerId)) continue;
            reviewComments.delete(row.id);
            deleted.push({ ...row });
          }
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
                app_metadata: {},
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
    reviews,
    reviewVotes,
    appVotes,
    reviewComments,
    bookmarks,
    follows,
    moderationLog,
    createAnonClient: () => makeClient(null, false),
    createUserClient: (_cfg, token) => {
      const uid = token === "admin-token"
        ? ADMIN_UUID
        : token === "maint-token"
        ? MAINTAINER_UUID
        : token === "owner-token"
        ? OWNER_UUID
        : token === "user-token"
        ? OTHER_USER_UUID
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

  const server = createApp({ config, authService, appsService, socialService });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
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

test("Stage E reviews lifecycle, duplicate prevention, self-edit/delete, and moderator removal", async () => {
  const platform = makeMockSocialPlatform();
  const srv = await startServer(platform);
  try {
    // Anonymous cannot create a review
    const anonRes = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/reviews", {
      method: "POST",
      body: { rating: 5, title: "Great", text: "Works nicely" }
    });
    assert.equal(anonRes.status, 401);

    // Owner posts review
    const createRes = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/reviews", {
      method: "POST",
      token: "owner-token",
      body: { rating: 5, title: "Fast Editor", text: "Best Linux editor!" }
    });
    assert.equal(createRes.status, 201);
    const reviewId = createRes.data.review.id;
    assert.equal(createRes.data.review.authorUid, OWNER_UUID);
    assert.equal(platform.apps.get("seed-alpha").avg_rating, 5);
    assert.equal(platform.apps.get("seed-alpha").review_count, 1);

    // Duplicate review by same user is blocked (409)
    const dupRes = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/reviews", {
      method: "POST",
      token: "owner-token",
      body: { rating: 4, text: "Second review" }
    });
    assert.equal(dupRes.status, 409);

    // Other user cannot edit owner's review (403)
    const forbiddenEdit = await jsonReq(srv.baseUrl, `/api/reviews/${reviewId}`, {
      method: "PATCH",
      token: "user-token",
      body: { rating: 1, text: "Hacked" }
    });
    assert.equal(forbiddenEdit.status, 403);

    // Owner updates own review
    const editRes = await jsonReq(srv.baseUrl, `/api/reviews/${reviewId}`, {
      method: "PATCH",
      token: "owner-token",
      body: { rating: 4, title: "Very Fast Editor", text: "Updated review body" }
    });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.data.review.rating, 4);

    // Other user posts second review -> avg rating recalculates
    const secondRes = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/reviews", {
      method: "POST",
      token: "user-token",
      body: { rating: 2, title: "Okay", text: "A bit sparse" }
    });
    assert.equal(secondRes.status, 201);
    const reviewId2 = secondRes.data.review.id;

    // Public list & average
    const listRes = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/reviews?sortBy=top");
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.reviews.length, 2);
    assert.equal(listRes.data.reviews[0].rating, 4);
    assert.deepEqual(listRes.data.averageRating, { avg: 3, count: 2 });

    // Owner checks /reviews/mine
    const mineRes = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/reviews/mine", {
      token: "owner-token"
    });
    assert.equal(mineRes.status, 200);
    assert.equal(mineRes.data.review.id, reviewId);

    // Non-moderator cannot moderate-remove review (403)
    const userModRes = await jsonReq(srv.baseUrl, `/api/reviews/${reviewId2}/moderate`, {
      method: "POST",
      token: "owner-token",
      body: { reason: "Spam" }
    });
    assert.equal(userModRes.status, 403);

    // Maintainer CAN moderate-remove review + logs moderation_log
    const maintModRes = await jsonReq(srv.baseUrl, `/api/reviews/${reviewId2}/moderate`, {
      method: "POST",
      token: "maint-token",
      body: { reason: "Off-topic abuse" }
    });
    assert.equal(maintModRes.status, 200);
    assert.equal(maintModRes.data.moderated, true);
    assert.equal(platform.moderationLog.length, 1);
    assert.equal(platform.moderationLog[0].type, "remove_review");
    assert.equal(platform.apps.get("seed-alpha").review_count, 1);

    // Owner self-deletes remaining review
    const delRes = await jsonReq(srv.baseUrl, `/api/reviews/${reviewId}`, {
      method: "DELETE",
      token: "owner-token"
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.moderated, false);
    assert.equal(platform.apps.get("seed-alpha").review_count, 0);
  } finally {
    await srv.close();
  }
});

test("Stage E review votes & app votes avoid double counting and reject anonymous callers", async () => {
  const platform = makeMockSocialPlatform();
  const srv = await startServer(platform);
  try {
    const revRes = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/reviews", {
      method: "POST",
      token: "owner-token",
      body: { rating: 5, text: "Great tool" }
    });
    const reviewId = revRes.data.review.id;

    // Anonymous review vote denied
    const anonRevVote = await jsonReq(srv.baseUrl, `/api/reviews/${reviewId}/vote`, {
      method: "POST",
      body: { type: "helpful" }
    });
    assert.equal(anonRevVote.status, 401);

    // Helpful -> 1
    const v1 = await jsonReq(srv.baseUrl, `/api/reviews/${reviewId}/vote`, {
      method: "POST",
      token: "user-token",
      body: { type: "helpful" }
    });
    assert.equal(v1.status, 200);
    assert.deepEqual(v1.data, { action: "added", type: "helpful", helpful: 1, unhelpful: 0 });

    // Switch to unhelpful -> helpful: 0, unhelpful: 1
    const v2 = await jsonReq(srv.baseUrl, `/api/reviews/${reviewId}/vote`, {
      method: "POST",
      token: "user-token",
      body: { type: "unhelpful" }
    });
    assert.deepEqual(v2.data, { action: "switched", type: "unhelpful", helpful: 0, unhelpful: 1 });

    // Current user review vote GET
    const getRevVote = await jsonReq(srv.baseUrl, `/api/reviews/${reviewId}/vote`, { token: "user-token" });
    assert.equal(getRevVote.data.type, "unhelpful");

    // Same vote removes it -> 0/0
    const v3 = await jsonReq(srv.baseUrl, `/api/reviews/${reviewId}/vote`, {
      method: "POST",
      token: "user-token",
      body: { type: "unhelpful" }
    });
    assert.deepEqual(v3.data, { action: "removed", type: null, helpful: 0, unhelpful: 0 });

    // App like / switch / remove
    const av1 = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/vote", {
      method: "POST",
      token: "user-token",
      body: { type: "like" }
    });
    assert.deepEqual(av1.data, { action: "added", type: "like", likes: 1, dislikes: 0 });
    assert.equal(platform.apps.get("seed-alpha").likes, 1);

    const av2 = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/vote", {
      method: "POST",
      token: "user-token",
      body: { type: "dislike" }
    });
    assert.deepEqual(av2.data, { action: "switched", type: "dislike", likes: 0, dislikes: 1 });

    const avGet = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/vote", { token: "user-token" });
    assert.equal(avGet.data.type, "dislike");

    const av3 = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/vote", {
      method: "POST",
      token: "user-token",
      body: { type: "dislike" }
    });
    assert.deepEqual(av3.data, { action: "removed", type: null, likes: 0, dislikes: 0 });
  } finally {
    await srv.close();
  }
});

test("Stage E comments enforce edit-request vs private submission access and moderator moderation", async () => {
  const platform = makeMockSocialPlatform();
  const srv = await startServer(platform);
  try {
    // Authenticated user can comment on edit request; public can read
    const erPost = await jsonReq(srv.baseUrl, `/api/edit-requests/${EDIT_REQ_UUID}/comments`, {
      method: "POST",
      token: "user-token",
      body: { text: "Looks good to me" }
    });
    assert.equal(erPost.status, 201);
    const commentId = erPost.data.comment.id;

    const erGetAnon = await jsonReq(srv.baseUrl, `/api/edit-requests/${EDIT_REQ_UUID}/comments`);
    assert.equal(erGetAnon.status, 200);
    assert.equal(erGetAnon.data.comments.length, 1);

    // Other user cannot read or comment on owner's private submission
    const subGetOther = await jsonReq(srv.baseUrl, `/api/submissions/${SUB_UUID}/comments`, {
      token: "user-token"
    });
    assert.equal(subGetOther.status, 403);

    const subPostOther = await jsonReq(srv.baseUrl, `/api/submissions/${SUB_UUID}/comments`, {
      method: "POST",
      token: "user-token",
      body: { text: "Snooping" }
    });
    assert.equal(subPostOther.status, 403);

    // Submission owner & maintainer can read/post
    const subPostOwner = await jsonReq(srv.baseUrl, `/api/submissions/${SUB_UUID}/comments`, {
      method: "POST",
      token: "owner-token",
      body: { text: "Added Linux checksums" }
    });
    assert.equal(subPostOwner.status, 201);

    const subGetMaint = await jsonReq(srv.baseUrl, `/api/submissions/${SUB_UUID}/comments`, {
      token: "maint-token"
    });
    assert.equal(subGetMaint.status, 200);
    assert.equal(subGetMaint.data.comments.length, 1);

    // Comment author (non-moderator) cannot edit or delete comment under RLS
    const authorEdit = await jsonReq(srv.baseUrl, `/api/comments/${commentId}`, {
      method: "PATCH",
      token: "user-token",
      body: { text: "Edited by author" }
    });
    assert.equal(authorEdit.status, 403);

    const authorDelete = await jsonReq(srv.baseUrl, `/api/comments/${commentId}`, {
      method: "DELETE",
      token: "user-token"
    });
    assert.equal(authorDelete.status, 403);

    // Moderator can edit & delete comment
    const adminEdit = await jsonReq(srv.baseUrl, `/api/comments/${commentId}`, {
      method: "PATCH",
      token: "admin-token",
      body: { text: "Edited by moderator" }
    });
    assert.equal(adminEdit.status, 200);
    assert.equal(adminEdit.data.comment.text, "Edited by moderator");

    const adminDelete = await jsonReq(srv.baseUrl, `/api/comments/${commentId}`, {
      method: "DELETE",
      token: "admin-token"
    });
    assert.equal(adminDelete.status, 200);
    assert.equal(adminDelete.data.deleted, true);
  } finally {
    await srv.close();
  }
});

test("Stage E bookmarks & follows (alias resolution, self-follow rejection, auth profile counts)", async () => {
  const platform = makeMockSocialPlatform();
  const srv = await startServer(platform);
  try {
    // Bookmark toggle + status + list
    const bmOn = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/bookmark", {
      method: "POST",
      token: "user-token"
    });
    assert.equal(bmOn.status, 200);
    assert.equal(bmOn.data.bookmarked, true);

    const bmStatus = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/bookmark", {
      token: "user-token"
    });
    assert.equal(bmStatus.data.bookmarked, true);

    const bmList = await jsonReq(srv.baseUrl, "/api/bookmarks", { token: "user-token" });
    assert.deepEqual(bmList.data.appIds, ["seed-alpha"]);

    const bmOff = await jsonReq(srv.baseUrl, "/api/apps/seed-alpha/bookmark", {
      method: "POST",
      token: "user-token"
    });
    assert.equal(bmOff.data.bookmarked, false);

    // Self-follow rejected (both direct UUID and alias)
    const selfFollow = await jsonReq(srv.baseUrl, `/api/users/${OWNER_UUID}/follow`, {
      method: "POST",
      token: "owner-token"
    });
    assert.equal(selfFollow.status, 400);

    const selfAliasFollow = await jsonReq(srv.baseUrl, "/api/users/N4089l5sHicftNJFoLyV7WpNjS32/follow", {
      method: "POST",
      token: "owner-token"
    });
    assert.equal(selfAliasFollow.status, 400);

    // Follow via legacy Firebase UID alias
    const followRes = await jsonReq(srv.baseUrl, "/api/users/N4089l5sHicftNJFoLyV7WpNjS32/follow", {
      method: "POST",
      token: "user-token"
    });
    assert.equal(followRes.status, 200);
    assert.equal(followRes.data.following, true);
    assert.equal(followRes.data.targetUuid, OWNER_UUID);

    // Repeat follow is idempotent (created: false)
    const repeatFollow = await jsonReq(srv.baseUrl, `/api/users/${OWNER_UUID}/follow`, {
      method: "POST",
      token: "user-token"
    });
    assert.equal(repeatFollow.status, 200);
    assert.equal(repeatFollow.data.created, false);

    // Follow status reflects follower count
    const followGet = await jsonReq(srv.baseUrl, `/api/users/${OWNER_UUID}/follow`, {
      token: "user-token"
    });
    assert.deepEqual(followGet.data, {
      targetUuid: OWNER_UUID,
      followersCount: 1,
      followingCount: 0,
      isFollowing: true
    });

    // resolve-uid profile includes followersCount & followingCount
    const resolvedOwner = await jsonReq(srv.baseUrl, "/api/auth/resolve-uid?uid=N4089l5sHicftNJFoLyV7WpNjS32");
    assert.equal(resolvedOwner.status, 200);
    assert.equal(resolvedOwner.data.userRecord.followersCount, 1);

    // Unfollow removes relationship
    const unfollowRes = await jsonReq(srv.baseUrl, `/api/users/${OWNER_UUID}/follow`, {
      method: "DELETE",
      token: "user-token"
    });
    assert.equal(unfollowRes.status, 200);
    assert.equal(unfollowRes.data.following, false);
    assert.equal(unfollowRes.data.removed, true);
  } finally {
    await srv.close();
  }
});

test("Stage E frontend compatibility facades route through APIs and expose no secrets", () => {
  const fbConfig = fs.readFileSync(path.resolve(__dirname, "..", "public", "firebase-config.js"), "utf8");
  const fbDb = fs.readFileSync(path.resolve(__dirname, "..", "public", "firebase-db.js"), "utf8");

  assert.match(fbConfig, /\/api\/apps\/\$\{encodeURIComponent\(appId\)\}\/vote/);
  assert.doesNotMatch(fbConfig, /SUPABASE_SERVICE_ROLE_KEY|service_role/);
  assert.doesNotMatch(fbDb, /SUPABASE_SERVICE_ROLE_KEY|service_role/);

  for (const fnName of [
    "addReviewComment",
    "getReviewComments",
    "getSubmissionComments",
    "addSubmissionComment",
    "followUser",
    "unfollowUser",
    "isFollowing",
    "getFollowersCount",
    "getFollowingCount",
    "addAppReview",
    "updateAppReview",
    "deleteOwnAppReview",
    "removeAppReview",
    "getAppReviews",
    "getAverageRating",
    "getUserReviewForApp",
    "toggleReviewVote",
    "getUserReviewVote",
    "toggleBookmark",
    "isBookmarked",
    "getUserBookmarks"
  ]) {
    assert.match(fbDb, new RegExp(`export async function ${fnName}\\b`));
  }

  // Local rollback copies are intentionally gitignored and absent from clean deployments.
  for (const name of ["firebase-config.rollback.js", "firebase-db.rollback.js"]) {
    const rollbackPath = path.resolve(__dirname, "..", "public", name);
    if (fs.existsSync(rollbackPath)) assert.ok(fs.statSync(rollbackPath).size > 0);
  }
});
