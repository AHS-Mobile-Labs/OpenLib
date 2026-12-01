const { createAnonClient, createUserClient, createServiceClient } = require("./supabase");
const { HttpError, extractBearerToken } = require("./auth-service");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MODERATOR_ROLES = new Set(["maintainer", "openlib-team", "admin"]);
const REVIEW_VOTE_TYPES = new Set(["helpful", "unhelpful"]);
const APP_VOTE_TYPES = new Set(["like", "dislike"]);

function mapDbReviewToClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    legacyDocId: row.legacy_doc_id || null,
    appId: row.app_id,
    authorUid: row.author_uid,
    authorName: row.author_name || "Anonymous",
    authorPhoto: row.author_photo || "",
    rating: Number(row.rating),
    title: row.title || "",
    text: row.text || "",
    helpful: Number(row.helpful || 0),
    unhelpful: Number(row.unhelpful || 0),
    moderationRemoved: Boolean(row.moderation_removed),
    moderationRemovedBy: row.moderation_removed_by || null,
    moderationRemovedAt: row.moderation_removed_at || null,
    moderationReason: row.moderation_reason || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

function mapDbCommentToClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    legacyDocId: row.legacy_doc_id || null,
    editRequestId: row.edit_request_id || null,
    submissionId: row.submission_id || null,
    authorUid: row.author_uid,
    authorName: row.author_name || "Anonymous",
    authorPhoto: row.author_photo || "",
    type: row.type || "comment",
    text: row.text || "",
    createdAt: row.created_at || null
  };
}

function createSocialService(deps = {}) {
  const makeAnonClient = deps.createAnonClient || createAnonClient;
  const makeUserClient = deps.createUserClient || createUserClient;
  const makeServiceClient = deps.createServiceClient || createServiceClient;
  const authService = deps.authService;

  async function resolveOptionalAuth(req, config) {
    const token = extractBearerToken(req);
    if (!token) return { client: makeAnonClient(config), authUser: null };
    try {
      const userClient = makeUserClient(config, token);
      const { data, error } = await userClient.auth.getUser();
      if (!error && data?.user?.id) return { client: userClient, authUser: data.user };
    } catch (_) {}
    return { client: makeAnonClient(config), authUser: null };
  }

  async function loadCallerMeta(serviceClient, userId) {
    const [{ data: ur }, { data: profile }] = await Promise.all([
      serviceClient.from("user_records").select("role, display_name, photo_url").eq("profile_id", userId).maybeSingle(),
      serviceClient.from("profiles").select("display_name, photo_url").eq("id", userId).maybeSingle()
    ]);
    return {
      role: ur?.role || "user",
      displayName: profile?.display_name || ur?.display_name || "Anonymous",
      photoUrl: profile?.photo_url || ur?.photo_url || ""
    };
  }

  async function resolveUidAlias(serviceClient, rawUid) {
    const uid = String(rawUid || "").trim();
    if (!uid) return null;
    if (UUID_RE.test(uid)) return uid;
    const { data } = await serviceClient
      .from("firebase_uid_aliases")
      .select("supabase_user_id")
      .eq("firebase_uid", uid)
      .maybeSingle();
    return data?.supabase_user_id || null;
  }

  // ── Reviews ────────────────────────────────────────────────────────────────

  async function listAppReviews(req, config, appId, sortBy = "latest") {
    const cleanAppId = String(appId || "").trim();
    if (!cleanAppId) throw new HttpError(400, "appId is required");

    const { client } = await resolveOptionalAuth(req, config);
    let q = client.from("app_reviews").select("*").eq("app_id", cleanAppId);
    if (sortBy === "top") {
      q = q.order("rating", { ascending: false }).order("created_at", { ascending: false });
    } else if (sortBy === "helpful") {
      q = q.order("helpful", { ascending: false }).order("created_at", { ascending: false });
    } else {
      q = q.order("created_at", { ascending: false });
    }

    const { data, error } = await q.limit(100);
    if (error) throw new HttpError(500, `Failed to load reviews: ${error.message}`);

    const reviews = (data || []).map(mapDbReviewToClient);
    const active = reviews.filter((r) => !r.moderationRemoved);
    const count = active.length;
    const avg = count ? active.reduce((sum, r) => sum + r.rating, 0) / count : 0;

    return {
      reviews,
      averageRating: { avg: Math.round(avg * 10) / 10, count }
    };
  }

  async function getUserReviewForApp(req, config, appId) {
    const cleanAppId = String(appId || "").trim();
    if (!cleanAppId) throw new HttpError(400, "appId is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const { data, error } = await userClient
      .from("app_reviews")
      .select("*")
      .eq("app_id", cleanAppId)
      .eq("author_uid", authUser.id)
      .maybeSingle();

    if (error) throw new HttpError(500, `Failed to check review: ${error.message}`);
    return { review: mapDbReviewToClient(data) };
  }

  async function createAppReview(req, config, appId, body = {}) {
    const cleanAppId = String(appId || "").trim();
    if (!cleanAppId) throw new HttpError(400, "appId is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);

    const { data: appRow } = await userClient.from("apps").select("id").eq("id", cleanAppId).maybeSingle();
    if (!appRow) throw new HttpError(404, "App not found");

    const rating = parseInt(body.rating, 10);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new HttpError(400, "Rating must be an integer between 1 and 5");
    }
    const title = String(body.title || "").trim().slice(0, 120);
    const text = String(body.text || "").trim().slice(0, 2000);
    if (!text) throw new HttpError(400, "Review text is required");

    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    const { data: inserted, error } = await userClient
      .from("app_reviews")
      .insert({
        app_id: cleanAppId,
        author_uid: authUser.id,
        author_name: callerMeta.displayName,
        author_photo: callerMeta.photoUrl,
        rating,
        title,
        text,
        helpful: 0,
        unhelpful: 0,
        moderation_removed: false
      })
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505") {
        throw new HttpError(409, "You have already reviewed this app. Edit your existing review instead.");
      }
      throw new HttpError(400, error.message);
    }

    return { review: mapDbReviewToClient(inserted) };
  }

  async function updateAppReview(req, config, reviewId, body = {}) {
    const cleanId = String(reviewId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid reviewId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);

    const { data: existing } = await serviceClient.from("app_reviews").select("*").eq("id", cleanId).maybeSingle();
    if (!existing) throw new HttpError(404, "Review not found");
    if (existing.author_uid !== authUser.id) {
      throw new HttpError(403, "Forbidden: you can only edit your own review");
    }

    const update = {};
    if (body.rating !== undefined) {
      const rating = parseInt(body.rating, 10);
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        throw new HttpError(400, "Rating must be an integer between 1 and 5");
      }
      update.rating = rating;
    }
    if (body.title !== undefined) update.title = String(body.title || "").trim().slice(0, 120);
    if (body.text !== undefined) {
      const t = String(body.text || "").trim().slice(0, 2000);
      if (!t) throw new HttpError(400, "Review text cannot be empty");
      update.text = t;
    }
    if (Object.keys(update).length === 0) {
      throw new HttpError(400, "No valid review fields provided");
    }

    const { data: updated, error } = await userClient
      .from("app_reviews")
      .update(update)
      .eq("id", cleanId)
      .select("*")
      .single();

    if (error) throw new HttpError(403, error.message);
    return { review: mapDbReviewToClient(updated) };
  }

  async function deleteOrModerateReview(req, config, reviewId, { moderate = false, reason = "" } = {}) {
    const cleanId = String(reviewId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid reviewId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);

    const { data: existing } = await serviceClient.from("app_reviews").select("*").eq("id", cleanId).maybeSingle();
    if (!existing) throw new HttpError(404, "Review not found");

    if (moderate) {
      if (!MODERATOR_ROLES.has(callerMeta.role)) {
        throw new HttpError(403, "Forbidden: moderator or admin privileges required");
      }
      const cleanReason = String(reason || "").trim().slice(0, 500);
      const nowIso = new Date().toISOString();

      // Mark moderation_removed = true first so AFTER DELETE trigger on_review_moderation_delete fires penalty
      const { error: markErr } = await userClient
        .from("app_reviews")
        .update({
          moderation_removed: true,
          moderation_removed_by: authUser.id,
          moderation_removed_at: nowIso,
          moderation_reason: cleanReason
        })
        .eq("id", cleanId);
      if (markErr) throw new HttpError(500, markErr.message);

      const { error: delErr } = await userClient.from("app_reviews").delete().eq("id", cleanId);
      if (delErr) throw new HttpError(500, delErr.message);

      const { error: logErr } = await serviceClient.from("moderation_log").insert({
        app_id: existing.app_id,
        admin_uid: authUser.id,
        is_system_action: false,
        target_uid: existing.author_uid,
        type: "remove_review",
        reason: cleanReason,
        created_at: nowIso
      });
      if (logErr) throw new HttpError(500, logErr.message);

      return { removed: true, moderated: true, reviewId: cleanId };
    }

    if (existing.author_uid !== authUser.id) {
      throw new HttpError(403, "Forbidden: you can only delete your own review");
    }

    const { error: selfDelErr } = await userClient.from("app_reviews").delete().eq("id", cleanId);
    if (selfDelErr) throw new HttpError(403, selfDelErr.message);
    return { removed: true, moderated: false, reviewId: cleanId };
  }

  // ── Review Votes (DB trigger trg_fn_review_vote_sync updates counters) ──────

  async function toggleReviewVote(req, config, reviewId, body = {}) {
    const cleanReviewId = String(reviewId || "").trim();
    const voteType = String(body.type || "").trim();
    if (!UUID_RE.test(cleanReviewId)) throw new HttpError(400, "Valid reviewId UUID is required");
    if (!REVIEW_VOTE_TYPES.has(voteType)) throw new HttpError(400, "Invalid review vote type");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const { data: reviewRow } = await userClient
      .from("app_reviews")
      .select("id")
      .eq("id", cleanReviewId)
      .maybeSingle();
    if (!reviewRow) throw new HttpError(404, "Review not found");

    const { data: existingVote } = await userClient
      .from("review_votes")
      .select("id, type")
      .eq("review_id", cleanReviewId)
      .eq("user_id", authUser.id)
      .maybeSingle();

    let action;
    if (existingVote) {
      if (existingVote.type === voteType) {
        const { error } = await userClient.from("review_votes").delete().eq("id", existingVote.id);
        if (error) throw new HttpError(403, error.message);
        action = "removed";
      } else {
        const { error } = await userClient
          .from("review_votes")
          .update({ type: voteType })
          .eq("id", existingVote.id);
        if (error) throw new HttpError(403, error.message);
        action = "switched";
      }
    } else {
      const { error } = await userClient
        .from("review_votes")
        .insert({ review_id: cleanReviewId, user_id: authUser.id, type: voteType });
      if (error) {
        if (error.code === "23505") throw new HttpError(409, "Duplicate review vote detected");
        throw new HttpError(400, error.message);
      }
      action = "added";
    }

    const { data: refreshed } = await userClient
      .from("app_reviews")
      .select("helpful, unhelpful")
      .eq("id", cleanReviewId)
      .maybeSingle();

    return {
      action,
      type: action === "removed" ? null : voteType,
      helpful: Number(refreshed?.helpful || 0),
      unhelpful: Number(refreshed?.unhelpful || 0)
    };
  }

  async function getUserReviewVote(req, config, reviewId) {
    const cleanReviewId = String(reviewId || "").trim();
    if (!UUID_RE.test(cleanReviewId)) throw new HttpError(400, "Valid reviewId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const { data } = await userClient
      .from("review_votes")
      .select("type")
      .eq("review_id", cleanReviewId)
      .eq("user_id", authUser.id)
      .maybeSingle();

    return { type: data?.type || null };
  }

  // ── Review & Submission Comments ───────────────────────────────────────────

  async function listComments(req, config, { editRequestId = null, submissionId = null } = {}) {
    if ((editRequestId ? 1 : 0) + (submissionId ? 1 : 0) !== 1) {
      throw new HttpError(400, "Exactly one of editRequestId or submissionId is required");
    }

    if (submissionId) {
      if (!UUID_RE.test(submissionId)) throw new HttpError(400, "Valid submissionId UUID is required");
      const { authUser, userClient } = await authService.authenticateRequest(req, config);
      const serviceClient = makeServiceClient(config);
      const { data: sub } = await serviceClient
        .from("submissions")
        .select("id, user_id")
        .eq("id", submissionId)
        .maybeSingle();
      if (!sub) throw new HttpError(404, "Submission not found");

      const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
      if (sub.user_id !== authUser.id && !MODERATOR_ROLES.has(callerMeta.role)) {
        throw new HttpError(403, "Forbidden: cannot access comments for another user's submission");
      }

      const { data, error } = await userClient
        .from("review_comments")
        .select("*")
        .eq("submission_id", submissionId)
        .order("created_at", { ascending: true });
      if (error) throw new HttpError(500, error.message);
      return { comments: (data || []).map(mapDbCommentToClient) };
    }

    if (!UUID_RE.test(editRequestId)) throw new HttpError(400, "Valid editRequestId UUID is required");
    const { client } = await resolveOptionalAuth(req, config);
    const { data, error } = await client
      .from("review_comments")
      .select("*")
      .eq("edit_request_id", editRequestId)
      .order("created_at", { ascending: true });
    if (error) throw new HttpError(500, error.message);
    return { comments: (data || []).map(mapDbCommentToClient) };
  }

  async function addComment(req, config, { editRequestId = null, submissionId = null, text = "", type = "comment" } = {}) {
    if ((editRequestId ? 1 : 0) + (submissionId ? 1 : 0) !== 1) {
      throw new HttpError(400, "Exactly one of editRequestId or submissionId is required");
    }

    const cleanText = String(text || "").trim().slice(0, 2000);
    if (!cleanText) throw new HttpError(400, "Comment text is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);

    if (submissionId) {
      if (!UUID_RE.test(submissionId)) throw new HttpError(400, "Valid submissionId UUID is required");
      const { data: sub } = await serviceClient.from("submissions").select("id, user_id").eq("id", submissionId).maybeSingle();
      if (!sub) throw new HttpError(404, "Submission not found");
      if (sub.user_id !== authUser.id && !MODERATOR_ROLES.has(callerMeta.role)) {
        throw new HttpError(403, "Forbidden: only submission owner or moderators can comment");
      }
    } else {
      if (!UUID_RE.test(editRequestId)) throw new HttpError(400, "Valid editRequestId UUID is required");
      const { data: er } = await serviceClient.from("edit_requests").select("id").eq("id", editRequestId).maybeSingle();
      if (!er) throw new HttpError(404, "Edit request not found");
    }

    const { data: inserted, error } = await userClient
      .from("review_comments")
      .insert({
        edit_request_id: editRequestId || null,
        submission_id: submissionId || null,
        author_uid: authUser.id,
        author_name: callerMeta.displayName,
        author_photo: callerMeta.photoUrl,
        type: type === "comment" ? "comment" : "comment",
        text: cleanText
      })
      .select("*")
      .single();

    if (error) throw new HttpError(403, error.message);
    return { comment: mapDbCommentToClient(inserted) };
  }

  async function moderateComment(req, config, commentId, { action, text } = {}) {
    if (!UUID_RE.test(String(commentId || ""))) {
      throw new HttpError(400, "Valid commentId UUID is required");
    }
    const { userClient } = await authService.authenticateRequest(req, config);

    if (action === "delete") {
      const { data, error } = await userClient
        .from("review_comments")
        .delete()
        .eq("id", commentId)
        .select("id");
      if (error) throw new HttpError(403, error.message);
      if (!data || data.length === 0) throw new HttpError(403, "Forbidden or comment not found");
      return { deleted: true, commentId };
    }

    const cleanText = String(text || "").trim().slice(0, 2000);
    if (!cleanText) throw new HttpError(400, "Updated comment text is required");

    const { data, error } = await userClient
      .from("review_comments")
      .update({ text: cleanText })
      .eq("id", commentId)
      .select("*")
      .maybeSingle();
    if (error) throw new HttpError(403, error.message);
    if (!data) throw new HttpError(403, "Forbidden or comment not found");
    return { comment: mapDbCommentToClient(data) };
  }

  // ── App Votes (likes / dislikes) ───────────────────────────────────────────

  async function toggleAppVote(req, config, appId, body = {}) {
    const cleanAppId = String(appId || "").trim();
    const voteType = String(body.type || "").trim();
    if (!cleanAppId) throw new HttpError(400, "appId is required");
    if (!APP_VOTE_TYPES.has(voteType)) throw new HttpError(400, "Invalid app vote type");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);

    const { data: appRow } = await userClient.from("apps").select("id").eq("id", cleanAppId).maybeSingle();
    if (!appRow) throw new HttpError(404, "App not found");

    const { data: existingVote } = await userClient
      .from("app_votes")
      .select("id, type")
      .eq("app_id", cleanAppId)
      .eq("user_id", authUser.id)
      .maybeSingle();

    let action;
    if (existingVote) {
      if (existingVote.type === voteType) {
        const { error } = await userClient.from("app_votes").delete().eq("id", existingVote.id);
        if (error) throw new HttpError(403, error.message);
        action = "removed";
      } else {
        const { error } = await userClient.from("app_votes").update({ type: voteType }).eq("id", existingVote.id);
        if (error) throw new HttpError(403, error.message);
        action = "switched";
      }
    } else {
      const { error } = await userClient
        .from("app_votes")
        .insert({ app_id: cleanAppId, user_id: authUser.id, type: voteType });
      if (error) {
        if (error.code === "23505") throw new HttpError(409, "Duplicate app vote detected");
        throw new HttpError(400, error.message);
      }
      action = "added";
    }

    // Recompute authoritative vote counts from app_votes rows (zero drift)
    const [{ count: likesCount }, { count: dislikesCount }] = await Promise.all([
      serviceClient.from("app_votes").select("id", { count: "exact", head: true }).eq("app_id", cleanAppId).eq("type", "like"),
      serviceClient.from("app_votes").select("id", { count: "exact", head: true }).eq("app_id", cleanAppId).eq("type", "dislike")
    ]);

    const likes = Number(likesCount || 0);
    const dislikes = Number(dislikesCount || 0);
    const { error: appVoteUpdateErr } = await serviceClient
      .from("apps")
      .update({ likes, dislikes })
      .eq("id", cleanAppId);
    if (appVoteUpdateErr) throw new HttpError(500, appVoteUpdateErr.message);

    return {
      action,
      type: action === "removed" ? null : voteType,
      likes,
      dislikes
    };
  }

  async function getUserAppVote(req, config, appId) {
    const cleanAppId = String(appId || "").trim();
    if (!cleanAppId) throw new HttpError(400, "appId is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const { data } = await userClient
      .from("app_votes")
      .select("type")
      .eq("app_id", cleanAppId)
      .eq("user_id", authUser.id)
      .maybeSingle();

    return { type: data?.type || null };
  }

  // ── Bookmarks ──────────────────────────────────────────────────────────────

  async function toggleBookmark(req, config, appId) {
    const cleanAppId = String(appId || "").trim();
    if (!cleanAppId) throw new HttpError(400, "appId is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const { data: appRow } = await userClient.from("apps").select("id").eq("id", cleanAppId).maybeSingle();
    if (!appRow) throw new HttpError(404, "App not found");

    const { data: existing } = await userClient
      .from("bookmarks")
      .select("app_id")
      .eq("user_id", authUser.id)
      .eq("app_id", cleanAppId)
      .maybeSingle();

    if (existing) {
      const { error } = await userClient
        .from("bookmarks")
        .delete()
        .eq("user_id", authUser.id)
        .eq("app_id", cleanAppId);
      if (error) throw new HttpError(403, error.message);
      return { bookmarked: false };
    }

    const { error } = await userClient
      .from("bookmarks")
      .insert({ user_id: authUser.id, app_id: cleanAppId });
    if (error) throw new HttpError(400, error.message);
    return { bookmarked: true };
  }

  async function getBookmarkStatus(req, config, appId) {
    const cleanAppId = String(appId || "").trim();
    if (!cleanAppId) throw new HttpError(400, "appId is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const { data } = await userClient
      .from("bookmarks")
      .select("app_id")
      .eq("user_id", authUser.id)
      .eq("app_id", cleanAppId)
      .maybeSingle();

    return { bookmarked: Boolean(data) };
  }

  async function listBookmarks(req, config) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const { data, error } = await userClient
      .from("bookmarks")
      .select("app_id, created_at")
      .eq("user_id", authUser.id)
      .order("created_at", { ascending: false });

    if (error) throw new HttpError(500, error.message);
    return { appIds: (data || []).map((r) => r.app_id) };
  }

  // ── Follows (with legacy Firebase UID alias resolution) ────────────────────

  async function followUser(req, config, rawTargetUid) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);

    const followeeUuid = await resolveUidAlias(serviceClient, rawTargetUid);
    if (!followeeUuid) throw new HttpError(404, "Target user not found");
    if (followeeUuid === authUser.id) throw new HttpError(400, "Cannot follow yourself");

    const { data: targetProfile } = await serviceClient.from("profiles").select("id").eq("id", followeeUuid).maybeSingle();
    if (!targetProfile) throw new HttpError(404, "Target user not found");

    const { error } = await userClient
      .from("follows")
      .insert({ follower_id: authUser.id, followee_id: followeeUuid });

    if (error) {
      if (error.code === "23505") return { following: true, created: false, targetUuid: followeeUuid };
      throw new HttpError(400, error.message);
    }
    return { following: true, created: true, targetUuid: followeeUuid };
  }

  async function unfollowUser(req, config, rawTargetUid) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);

    const followeeUuid = await resolveUidAlias(serviceClient, rawTargetUid);
    if (!followeeUuid) throw new HttpError(404, "Target user not found");

    const { data, error } = await userClient
      .from("follows")
      .delete()
      .eq("follower_id", authUser.id)
      .eq("followee_id", followeeUuid)
      .select("followee_id");

    if (error) throw new HttpError(403, error.message);
    return { following: false, removed: Boolean(data && data.length), targetUuid: followeeUuid };
  }

  async function getFollowStatus(req, config, rawTargetUid) {
    const { client, authUser } = await resolveOptionalAuth(req, config);
    const serviceClient = makeServiceClient(config);

    const targetUuid = await resolveUidAlias(serviceClient, rawTargetUid);
    if (!targetUuid) throw new HttpError(404, "Target user not found");

    const [{ count: followersCount }, { count: followingCount }] = await Promise.all([
      client.from("follows").select("follower_id", { count: "exact", head: true }).eq("followee_id", targetUuid),
      client.from("follows").select("followee_id", { count: "exact", head: true }).eq("follower_id", targetUuid)
    ]);

    let isFollowing = false;
    if (authUser && authUser.id !== targetUuid) {
      const { data } = await client
        .from("follows")
        .select("follower_id")
        .eq("follower_id", authUser.id)
        .eq("followee_id", targetUuid)
        .maybeSingle();
      isFollowing = Boolean(data);
    }

    return {
      targetUuid,
      followersCount: Number(followersCount || 0),
      followingCount: Number(followingCount || 0),
      isFollowing
    };
  }

  return {
    listAppReviews,
    getUserReviewForApp,
    createAppReview,
    updateAppReview,
    deleteOrModerateReview,
    toggleReviewVote,
    getUserReviewVote,
    listComments,
    addComment,
    moderateComment,
    toggleAppVote,
    getUserAppVote,
    toggleBookmark,
    getBookmarkStatus,
    listBookmarks,
    followUser,
    unfollowUser,
    getFollowStatus
  };
}

module.exports = {
  mapDbReviewToClient,
  mapDbCommentToClient,
  createSocialService
};
