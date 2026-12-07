const crypto = require("crypto");
const { createAnonClient, createUserClient, createServiceClient } = require("./supabase");
const {
  HttpError,
  ADMIN_PERMISSIONS,
  DEFAULT_TEAM_PERMISSIONS,
  mapTeamPermissions,
  formatUserRecord,
  formatPublicUserRecord,
  extractBearerToken
} = require("./auth-service");
const {
  mapDbAppToClient,
  mapDbVersionToClient,
  slugifyAppId,
  buildEditableAppFields,
  buildVersionSummary
} = require("./apps-service");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ADMIN_ROLES = new Set(["admin"]);
const TEAM_ROLES = new Set(["admin", "openlib-team"]);
const MODERATOR_ROLES = new Set(["maintainer", "openlib-team", "admin"]);

const SUBMISSION_STATUSES = new Set(["pending", "changes_requested", "approved", "rejected"]);
const EDIT_REQUEST_STATUSES = new Set(["open", "merged", "closed"]);
const REPORT_STATUSES = new Set(["pending", "under_review", "resolved", "rejected"]);
const APP_MODERATION_STATUSES = new Set(["active", "restricted", "removed"]);
const ROLE_CHANGE_ROLES = new Set(["user", "contributor", "maintainer", "openlib-team", "admin"]);
const ROLE_APPLICATION_TARGETS = new Set(["maintainer", "openlib-team"]);

const TEAM_PERM_MAP = [
  ["canAddApps", "can_add_apps"],
  ["canEditApps", "can_edit_apps"],
  ["canDeleteApps", "can_delete_apps"],
  ["canApproveSubmissions", "can_approve_submissions"],
  ["canRejectSubmissions", "can_reject_submissions"],
  ["canRequestChanges", "can_request_changes"],
  ["canMergeEditRequests", "can_merge_edit_requests"],
  ["canViewReports", "can_view_reports"],
  ["canManageUsers", "can_manage_users"],
  ["canManageOrgs", "can_manage_orgs"],
  ["canManageTeam", "can_manage_team"]
];

const DEFAULT_OPENLIB_PROFILE = {
  displayName: "OpenLib",
  bio: "A curated open-source app library. Discover, rate, and explore the best free and open-source software alternatives.",
  website: "https://www.openlib.online",
  github: "https://github.com/AHS-Mobile-Labs/OpenLib",
  avatarText: "OL",
  established: "2024"
};

function mapDbSubmissionToClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    legacyDocId: row.legacy_doc_id || null,
    userId: row.user_id,
    status: row.status || "pending",
    name: row.name,
    logo: row.logo || "",
    category: row.category,
    subcategory: row.subcategory || "General",
    description: row.description || "",
    fullDescription: row.full_description || "",
    features: Array.isArray(row.features) ? row.features : [],
    uses: row.uses || "",
    alternative: row.alternative || "",
    download: row.download || "",
    source: row.source || "",
    website: row.website || "",
    docs: row.docs || "",
    maintainer: row.maintainer || "",
    developer: row.developer || "",
    developerUrl: row.developer_url || "",
    license: row.license || "",
    version: row.version || "",
    fileSize: row.file_size || "",
    tags: Array.isArray(row.tags) ? row.tags : [],
    screenshots: Array.isArray(row.screenshots) ? row.screenshots : [],
    installMethods: Array.isArray(row.install_methods) ? row.install_methods : [],
    systemRequirements: row.system_requirements || "",
    platforms: Array.isArray(row.platforms) ? row.platforms : [],
    comparisonData: row.comparison_data || null,
    ownerType: row.owner_type || "user",
    ownerId: row.owner_id || row.user_id,
    orgName: row.org_name || null,
    submittedByUid: row.submitted_by_uid || null,
    submittedByName: row.submitted_by_name || null,
    submitterEmail: row.submitter_email || null,
    changesComment: row.changes_comment || null,
    rejectReason: row.reject_reason || null,
    reviewedBy: row.reviewed_by || null,
    reviewedAt: row.reviewed_at || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

function mapDbEditRequestToClient(row, { includePrivateEmail = false } = {}) {
  if (!row) return null;
  const snap = row.submitter_snapshot && typeof row.submitter_snapshot === "object" ? row.submitter_snapshot : {};
  return {
    id: row.id,
    legacyDocId: row.legacy_doc_id || null,
    appId: row.app_id,
    submitterUid: row.submitter_uid,
    submitter: {
      uid: row.submitter_uid,
      displayName: snap.displayName || "Anonymous",
      email: includePrivateEmail ? (snap.email || "") : "",
      photoURL: snap.photoURL || "",
      provider: snap.provider || "unknown"
    },
    status: row.status || "open",
    locked: Boolean(row.locked),
    changes: row.changes || {},
    originalSnapshot: row.original_snapshot || {},
    mergeSnapshot: row.merge_snapshot || null,
    approvals: Array.isArray(row.approvals) ? row.approvals : [],
    mergedBy: row.merged_by || null,
    mergedAt: row.merged_at || null,
    closedBy: row.closed_by || null,
    closeReason: row.close_reason || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

function mapDbReportToClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    legacyDocId: row.legacy_doc_id || null,
    appId: row.app_id,
    appName: row.app_name || "",
    userId: row.user_id,
    reason: row.reason || "",
    details: row.details || "",
    status: row.status || "pending",
    adminNotes: row.admin_notes || "",
    resolvedBy: row.resolved_by || null,
    resolvedAt: row.resolved_at || null,
    timestamp: row.created_at || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

function mapDbModerationLogToClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    legacyDocId: row.legacy_doc_id || null,
    appId: row.app_id || "",
    appName: row.app_name || "",
    adminUid: row.is_system_action ? "system" : (row.admin_uid || "system"),
    isSystemAction: Boolean(row.is_system_action),
    targetUid: row.target_uid || null,
    type: row.type,
    reason: row.reason || "",
    suspendUntil: row.suspend_until || null,
    timestamp: row.created_at || null,
    createdAt: row.created_at || null
  };
}

function mapDbRoleChangeToClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    uid: row.uid,
    actorUid: row.is_system_actor ? "system" : (row.actor_uid || "system"),
    isSystemActor: Boolean(row.is_system_actor),
    fromRole: row.from_role,
    toRole: row.to_role,
    reason: row.reason || "",
    automatic: Boolean(row.automatic),
    createdAt: row.created_at || null
  };
}

function mapDbRoleApplicationToClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    uid: row.uid,
    targetRole: row.target_role,
    status: row.status || "pending",
    message: row.message || "",
    displayName: row.display_name || "",
    email: row.email || "",
    currentRole: row.applicant_role || "user",
    applicantRole: row.applicant_role || "user",
    reputationScore: Number(row.reputation_score || 0),
    approvedAppSubmissions: Number(row.approved_app_submissions || 0),
    moderationActions: Number(row.moderation_actions || 0),
    reviewedBy: row.reviewed_by || null,
    reviewedAt: row.reviewed_at || null,
    adminNotes: row.admin_notes || "",
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

function mapDbReputationEventToClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    eventKey: row.event_key || null,
    uid: row.uid,
    actorUid: row.actor_uid || null,
    eventType: row.event_type,
    delta: Number(row.delta || 0),
    count: Number(row.count || 1),
    metadata: row.metadata || {},
    createdAt: row.created_at || null
  };
}

function mapDbOwnershipClaimToClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    legacyDocId: row.legacy_doc_id || null,
    appId: row.app_id,
    claimantUid: row.claimant_uid,
    claimantName: row.claimant_name || "Anonymous",
    claimantEmail: row.claimant_email || "",
    claimantPhoto: row.claimant_photo || "",
    status: row.status || "pending",
    evidence: row.evidence || {},
    reviewedBy: row.reviewed_by || null,
    reviewedAt: row.reviewed_at || null,
    adminNotes: row.admin_notes || "",
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

function buildSubmissionFields(body = {}, { partial = false } = {}) {
  const base = buildEditableAppFields(body, { partial });
  if (base.name !== undefined && base.name.length > 100) {
    base.name = base.name.slice(0, 100);
  }
  return base;
}

function createModerationService(deps = {}) {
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
    const [{ data: ur }, { data: tp }, { data: profile }] = await Promise.all([
      serviceClient.from("user_records").select("*").eq("profile_id", userId).maybeSingle(),
      serviceClient.from("team_permissions").select("*").eq("profile_id", userId).maybeSingle(),
      serviceClient.from("profiles").select("display_name, email, photo_url").eq("id", userId).maybeSingle()
    ]);
    const role = ur?.role || "user";
    return {
      role,
      userRecord: ur || null,
      teamPerms: tp || null,
      permissions: mapTeamPermissions(tp, role),
      displayName: profile?.display_name || ur?.display_name || "Anonymous",
      email: profile?.email || "",
      photoUrl: profile?.photo_url || ur?.photo_url || ""
    };
  }

  function hasModeratorPerm(callerMeta, teamPermCamel) {
    if (!MODERATOR_ROLES.has(callerMeta.role)) return false;
    if (callerMeta.role === "admin" || callerMeta.role === "maintainer") return true;
    if (!teamPermCamel) return true;
    return Boolean(callerMeta.permissions?.[teamPermCamel]);
  }

  function requireModerator(callerMeta, teamPermCamel, message = "Forbidden: moderator or admin privileges required") {
    if (!hasModeratorPerm(callerMeta, teamPermCamel)) {
      throw new HttpError(403, message);
    }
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

  async function recordUserActivity(serviceClient, uid, action, appId = null, metadata = {}) {
    await serviceClient.from("user_activity").insert({
      uid,
      action,
      app_id: appId || null,
      metadata: metadata || {}
    });
    const field = {
      appsAdded: "appsAdded",
      appsSubmitted: "appsSubmitted",
      editsProposed: "editsProposed",
      ratingsGiven: "ratingsGiven",
      reviewsDone: "reviewsDone"
    }[action];
    if (!field) return;
    const { data: ur } = await serviceClient.from("user_records").select("activity").eq("profile_id", uid).maybeSingle();
    if (!ur) return;
    const activity = { ...(ur.activity || {}) };
    activity[field] = Number(activity[field] || 0) + 1;
    await serviceClient.from("user_records").update({ activity, updated_at: new Date().toISOString() }).eq("profile_id", uid);
  }

  async function appendComment(client, payload) {
    const { error } = await client.from("review_comments").insert(payload);
    if (error) throw new HttpError(500, `Failed to record comment: ${error.message}`);
  }

  async function nextAppVersionInsert(serviceClient, appId, opts) {
    const { data: latestRow } = await serviceClient
      .from("app_versions")
      .select("version_number")
      .eq("app_id", appId)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    const nextVersionNumber = (latestRow ? Number(latestRow.version_number) : 0) + 1;
    const cleanCommit = String(opts.commitMessage || "").trim().slice(0, 300);
    const summary = buildVersionSummary(opts.changes || {}, opts.type || "edit", cleanCommit);
    const { data: inserted, error } = await serviceClient
      .from("app_versions")
      .insert({
        app_id: appId,
        version_number: nextVersionNumber,
        type: opts.type || "edit",
        summary,
        commit_message: cleanCommit || summary.slice(0, 300),
        edit_request_id: opts.editRequestId || null,
        author_uid: opts.authorUid,
        author_name: opts.authorName || "Unknown",
        author_photo: opts.authorPhoto || "",
        changes: opts.changes || {},
        full_snapshot: opts.fullSnapshot || {},
        created_at: new Date().toISOString()
      })
      .select("*")
      .single();
    if (error) throw new HttpError(500, `Failed to create app version: ${error.message}`);
    return mapDbVersionToClient(inserted);
  }

  // ── Submissions ────────────────────────────────────────────────────────────

  async function createSubmission(req, config, body = {}) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);

    const fields = buildSubmissionFields(body, { partial: false });
    const ownerType = String(body.ownerType || body.owner_type || "user").trim();
    if (!["user", "organization", "openlib-team"].includes(ownerType)) {
      throw new HttpError(400, "Invalid ownerType");
    }
    if (ownerType === "openlib-team" && !TEAM_ROLES.has(callerMeta.role)) {
      throw new HttpError(403, "Only OpenLib team or admins can submit official apps");
    }

    let resolvedOwnerId = authUser.id;
    let orgName = null;
    let submittedByUid = null;
    let submittedByName = null;

    if (ownerType === "organization") {
      const requestedOrgId = String(body.ownerId || body.owner_id || "").trim();
      if (!UUID_RE.test(requestedOrgId)) throw new HttpError(400, "Valid organization ownerId UUID is required");
      const [{ data: org }, { data: member }] = await Promise.all([
        serviceClient.from("organizations").select("id, name").eq("id", requestedOrgId).maybeSingle(),
        serviceClient
          .from("organization_members")
          .select("role")
          .eq("organization_id", requestedOrgId)
          .eq("profile_id", authUser.id)
          .maybeSingle()
      ]);
      if (!org) throw new HttpError(404, "Organization not found");
      if (!member) throw new HttpError(403, "You are not a member of this organization");
      resolvedOwnerId = org.id;
      orgName = org.name;
      submittedByUid = authUser.id;
      submittedByName = body.submittedByName || callerMeta.displayName;
    }

    const { data: inserted, error } = await userClient
      .from("submissions")
      .insert({
        ...fields,
        user_id: authUser.id,
        status: "pending",
        owner_type: ownerType,
        owner_id: resolvedOwnerId,
        org_name: orgName,
        submitted_by_uid: submittedByUid,
        submitted_by_name: submittedByName,
        submitter_email: callerMeta.email || authUser.email || ""
      })
      .select("*")
      .single();

    if (error) throw new HttpError(400, error.message);

    await recordUserActivity(serviceClient, authUser.id, "appsSubmitted", null, {
      submissionId: inserted.id,
      appName: inserted.name
    });

    return { submission: mapDbSubmissionToClient(inserted) };
  }

  async function listSubmissions(req, config, searchParams = new URLSearchParams()) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);

    const mine = searchParams.get("mine") === "true";
    const statusFilter = String(searchParams.get("status") || "").trim();
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") || "100", 10) || 100));

    if (!mine) {
      requireModerator(callerMeta, null, "Forbidden: moderator or admin privileges required");
    }

    let q = userClient.from("submissions").select("*").order("created_at", { ascending: false }).limit(limit);
    if (mine) q = q.eq("user_id", authUser.id);
    if (statusFilter) {
      if (!SUBMISSION_STATUSES.has(statusFilter)) throw new HttpError(400, "Invalid submission status");
      q = q.eq("status", statusFilter);
    }

    const { data, error } = await q;
    if (error) throw new HttpError(500, error.message);
    return { submissions: (data || []).map(mapDbSubmissionToClient) };
  }

  async function listUserSubmissions(req, config, rawUid) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const targetUuid = await resolveUidAlias(serviceClient, rawUid);
    if (!targetUuid) throw new HttpError(404, "User not found");

    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    if (targetUuid !== authUser.id && !MODERATOR_ROLES.has(callerMeta.role)) {
      throw new HttpError(403, "Forbidden: cannot view another user's submissions");
    }

    const { data, error } = await userClient
      .from("submissions")
      .select("*")
      .eq("user_id", targetUuid)
      .order("created_at", { ascending: false });
    if (error) throw new HttpError(500, error.message);
    return { submissions: (data || []).map(mapDbSubmissionToClient) };
  }

  async function getSubmission(req, config, submissionId) {
    const cleanId = String(submissionId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid submissionId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);

    const { data: row, error } = await userClient.from("submissions").select("*").eq("id", cleanId).maybeSingle();
    if (error) throw new HttpError(500, error.message);
    if (!row) throw new HttpError(404, "Submission not found");
    if (row.user_id !== authUser.id && !MODERATOR_ROLES.has(callerMeta.role)) {
      throw new HttpError(403, "Forbidden");
    }

    return { submission: mapDbSubmissionToClient(row) };
  }

  async function updateSubmission(req, config, submissionId, body = {}) {
    const cleanId = String(submissionId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid submissionId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);

    const { data: existing } = await serviceClient.from("submissions").select("*").eq("id", cleanId).maybeSingle();
    if (!existing) throw new HttpError(404, "Submission not found");
    if (existing.user_id !== authUser.id) throw new HttpError(403, "Unauthorized: Not your submission");
    if (!["pending", "changes_requested"].includes(existing.status)) {
      throw new HttpError(400, `Cannot update a submission that has been ${existing.status}`);
    }

    const fields = buildSubmissionFields(body, { partial: true });
    fields.status = "pending";
    fields.updated_at = new Date().toISOString();

    const { data: updated, error } = await userClient
      .from("submissions")
      .update(fields)
      .eq("id", cleanId)
      .select("*")
      .single();
    if (error) throw new HttpError(403, error.message);

    await appendComment(userClient, {
      submission_id: cleanId,
      author_uid: authUser.id,
      author_name: callerMeta.displayName,
      author_photo: callerMeta.photoUrl,
      type: "resubmission",
      text: "Resubmitted with updates"
    });

    return { submission: mapDbSubmissionToClient(updated) };
  }

  async function approveSubmission(req, config, submissionId) {
    const cleanId = String(submissionId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid submissionId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    requireModerator(callerMeta, "canApproveSubmissions", "Forbidden: missing submission approval permissions");

    const { data: sub } = await serviceClient.from("submissions").select("*").eq("id", cleanId).maybeSingle();
    if (!sub) throw new HttpError(404, "Submission not found");
    if (sub.status !== "pending") throw new HttpError(409, "Submission has already been processed");

    const appId = slugifyAppId(sub.name);
    if (!appId) throw new HttpError(400, "Submission name produces invalid app slug");

    const { data: collision } = await serviceClient.from("apps").select("id").eq("id", appId).maybeSingle();
    if (collision) throw new HttpError(409, `App ID "${appId}" already exists`);

    const { data: submitterRec } = await serviceClient
      .from("user_records")
      .select("role, display_name, photo_url")
      .eq("profile_id", sub.user_id)
      .maybeSingle();

    let addedByMeta;
    let ownerType = sub.owner_type || "user";
    let ownerUserId = null;
    let ownerOrgId = null;

    if (ownerType === "organization" && sub.owner_id) {
      const { data: org } = await serviceClient.from("organizations").select("id, name, logo_url").eq("id", sub.owner_id).maybeSingle();
      ownerOrgId = sub.owner_id;
      addedByMeta = {
        type: "organization",
        name: org?.name || sub.org_name || "Organization",
        uid: sub.owner_id,
        role: "organization",
        photoURL: org?.logo_url || ""
      };
    } else if (ownerType === "openlib-team" || (submitterRec && TEAM_ROLES.has(submitterRec.role))) {
      ownerType = "openlib-team";
      ownerUserId = sub.user_id;
      addedByMeta = {
        type: "openlib-team",
        name: "OpenLib Team",
        uid: sub.user_id,
        role: submitterRec?.role || "openlib-team"
      };
    } else {
      ownerType = "user";
      ownerUserId = sub.user_id;
      addedByMeta = {
        type: "user",
        name: submitterRec?.display_name || "Anonymous",
        uid: sub.user_id,
        role: submitterRec?.role || "user",
        photoURL: submitterRec?.photo_url || ""
      };
    }

    const nowIso = new Date().toISOString();
    const { data: insertedApp, error: appErr } = await serviceClient
      .from("apps")
      .insert({
        id: appId,
        name: sub.name,
        logo: sub.logo || "",
        category: sub.category,
        subcategory: sub.subcategory || "General",
        description: sub.description || "",
        full_description: sub.full_description || "",
        features: sub.features || [],
        uses: sub.uses || "",
        alternative: sub.alternative || "",
        download: sub.download || "",
        source: sub.source || "",
        website: sub.website || "",
        docs: sub.docs || "",
        maintainer: sub.maintainer || "",
        developer: sub.developer || "",
        developer_url: sub.developer_url || "",
        license: sub.license || "",
        version: sub.version || "1.0.0",
        file_size: sub.file_size || "",
        tags: sub.tags || [],
        screenshots: sub.screenshots || [],
        install_methods: sub.install_methods || [],
        system_requirements: sub.system_requirements || "",
        comparison_data: sub.comparison_data || null,
        platforms: sub.platforms || [],
        owner_type: ownerType,
        owner_user_id: ownerUserId,
        owner_org_id: ownerOrgId,
        added_by_uid: sub.user_id,
        added_by_meta: addedByMeta,
        submitted_by_uid: sub.submitted_by_uid || sub.user_id,
        submitted_by_name: sub.submitted_by_name || addedByMeta.name || "",
        moderation_status: "active",
        created_at: nowIso,
        updated_at: nowIso
      })
      .select("*")
      .single();

    if (appErr) throw new HttpError(500, `Failed to publish approved app: ${appErr.message}`);

    // Note: updating submissions.status = 'approved' triggers on_submission_trust_change automatically
    const { data: updatedSub, error: subErr } = await userClient
      .from("submissions")
      .update({
        status: "approved",
        reviewed_by: authUser.id,
        reviewed_at: nowIso,
        updated_at: nowIso
      })
      .eq("id", cleanId)
      .select("*")
      .single();
    if (subErr) throw new HttpError(500, `App published but submission status update failed: ${subErr.message}`);

    const clientApp = mapDbAppToClient(insertedApp);
    const version = await nextAppVersionInsert(serviceClient, appId, {
      changes: {},
      commitMessage: `App submitted by user, approved by ${callerMeta.displayName || "admin"}`,
      authorUid: sub.user_id,
      authorName: addedByMeta.name || "User",
      authorPhoto: addedByMeta.photoURL || "",
      type: "initial",
      fullSnapshot: clientApp
    });

    return {
      app: clientApp,
      submission: mapDbSubmissionToClient(updatedSub),
      version
    };
  }

  async function rejectSubmission(req, config, submissionId, body = {}) {
    const cleanId = String(submissionId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid submissionId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    requireModerator(callerMeta, "canRejectSubmissions", "Forbidden: missing submission rejection permissions");

    const { data: existing } = await serviceClient.from("submissions").select("*").eq("id", cleanId).maybeSingle();
    if (!existing) throw new HttpError(404, "Submission not found");
    if (!["pending", "changes_requested"].includes(existing.status)) {
      throw new HttpError(409, "Submission has already been finalized");
    }

    const reason = String(body.reason || "").trim().slice(0, 1000);
    if (!reason) throw new HttpError(400, "Rejection reason is required");

    const nowIso = new Date().toISOString();
    // Note: triggers on_submission_trust_change if reason matches spam/scam/fake/abuse/malicious
    const { data: updated, error } = await userClient
      .from("submissions")
      .update({
        status: "rejected",
        reviewed_by: authUser.id,
        reject_reason: reason,
        reviewed_at: nowIso,
        updated_at: nowIso
      })
      .eq("id", cleanId)
      .select("*")
      .single();
    if (error) throw new HttpError(403, error.message);

    return { submission: mapDbSubmissionToClient(updated) };
  }

  async function requestChangesOnSubmission(req, config, submissionId, body = {}) {
    const cleanId = String(submissionId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid submissionId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    requireModerator(callerMeta, "canRequestChanges", "Forbidden: missing change-request permissions");

    const { data: existing } = await serviceClient.from("submissions").select("id, status").eq("id", cleanId).maybeSingle();
    if (!existing) throw new HttpError(404, "Submission not found");
    if (!["pending", "changes_requested"].includes(existing.status)) {
      throw new HttpError(409, "Cannot request changes on a finalized submission");
    }

    const comment = String(body.comment || body.reason || "").trim().slice(0, 2000);
    if (!comment) throw new HttpError(400, "Feedback comment is required");

    const nowIso = new Date().toISOString();
    const { data: updated, error } = await userClient
      .from("submissions")
      .update({
        status: "changes_requested",
        reviewed_by: authUser.id,
        changes_comment: comment,
        reviewed_at: nowIso,
        updated_at: nowIso
      })
      .eq("id", cleanId)
      .select("*")
      .single();
    if (error) throw new HttpError(403, error.message);

    await appendComment(userClient, {
      submission_id: cleanId,
      author_uid: authUser.id,
      author_name: callerMeta.displayName,
      author_photo: callerMeta.photoUrl,
      type: "changes_requested",
      text: comment
    });

    return { submission: mapDbSubmissionToClient(updated) };
  }

  async function deleteSubmission(req, config, submissionId) {
    const cleanId = String(submissionId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid submissionId UUID is required");

    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);

    const { data: existing } = await serviceClient.from("submissions").select("*").eq("id", cleanId).maybeSingle();
    if (!existing) throw new HttpError(404, "Submission not found");

    const isOwner = existing.user_id === authUser.id && ["pending", "changes_requested"].includes(existing.status);
    if (!isOwner && callerMeta.role !== "admin") {
      throw new HttpError(403, "Forbidden: only admins or owners of unapproved submissions can delete");
    }

    const { error } = await serviceClient.from("submissions").delete().eq("id", cleanId);
    if (error) throw new HttpError(500, error.message);
    return { deleted: true, submissionId: cleanId };
  }

  // ── Edit Requests ──────────────────────────────────────────────────────────

  async function createEditRequest(req, config, body = {}) {
    const appId = String(body.appId || "").trim();
    if (!appId) throw new HttpError(400, "appId is required");

    const rawChanges = body.changes;
    if (!rawChanges || typeof rawChanges !== "object" || Array.isArray(rawChanges)) {
      throw new HttpError(400, "changes object is required");
    }

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);

    const { data: appRow } = await serviceClient.from("apps").select("*").eq("id", appId).maybeSingle();
    if (!appRow) throw new HttpError(404, "App not found");

    const reason = rawChanges.reason !== undefined ? String(rawChanges.reason || "").trim().slice(0, 1000) : "";
    const editableFields = buildEditableAppFields(rawChanges, { partial: true });
    if (Object.keys(editableFields).length === 0) {
      throw new HttpError(400, "No valid editable app fields found in changes");
    }

    // Preserve camelCase keys accepted by the UI while stripping protected fields
    const sanitizedChanges = {};
    const oldClient = mapDbAppToClient(appRow);
    const originalSnapshot = {};
    for (const [k, v] of Object.entries(rawChanges)) {
      if (k === "reason") continue;
      if (k in oldClient) {
        sanitizedChanges[k] = v;
        originalSnapshot[k] = oldClient[k] ?? null;
      }
    }
    if (reason) sanitizedChanges.reason = reason;

    const provider = authUser.app_metadata?.provider || authUser.identities?.[0]?.provider || "unknown";
    const submitterSnapshot = {
      uid: authUser.id,
      displayName: callerMeta.displayName,
      email: callerMeta.email || authUser.email || "",
      photoURL: callerMeta.photoUrl,
      provider
    };

    const { data: inserted, error } = await userClient
      .from("edit_requests")
      .insert({
        app_id: appId,
        submitter_uid: authUser.id,
        submitter_snapshot: submitterSnapshot,
        status: "open",
        locked: false,
        changes: sanitizedChanges,
        original_snapshot: originalSnapshot,
        approvals: []
      })
      .select("*")
      .single();

    if (error) throw new HttpError(400, error.message);

    await recordUserActivity(serviceClient, authUser.id, "editsProposed", appId, {
      editRequestId: inserted.id
    });

    return { editRequest: mapDbEditRequestToClient(inserted) };
  }

  async function listEditRequests(req, config, { appId = "", status = "", userId = "", limit = 100 } = {}) {
    const { authUser } = await resolveOptionalAuth(req, config);
    const serviceClient = makeServiceClient(config);
    const safeLimit = Math.min(200, Math.max(1, parseInt(limit, 10) || 100));
    const callerMeta = authUser?.id ? await loadCallerMeta(serviceClient, authUser.id) : null;
    const isMod = Boolean(callerMeta && MODERATOR_ROLES.has(callerMeta.role));

    let q = serviceClient.from("edit_requests").select("*").order("created_at", { ascending: false }).limit(safeLimit);
    if (appId) q = q.eq("app_id", appId);
    if (status) {
      if (!EDIT_REQUEST_STATUSES.has(status)) throw new HttpError(400, "Invalid edit request status");
      q = q.eq("status", status);
    }
    if (userId) {
      const targetUuid = await resolveUidAlias(serviceClient, userId);
      if (!targetUuid) return { editRequests: [] };
      q = q.eq("submitter_uid", targetUuid);
    }

    const { data, error } = await q;
    if (error) throw new HttpError(500, error.message);
    return {
      editRequests: (data || []).map((row) =>
        mapDbEditRequestToClient(row, {
          includePrivateEmail: isMod || (Boolean(authUser?.id) && row.submitter_uid === authUser.id)
        })
      )
    };
  }

  async function getEditRequest(req, config, editRequestId) {
    const cleanId = String(editRequestId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid editRequestId UUID is required");
    const { authUser } = await resolveOptionalAuth(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = authUser?.id ? await loadCallerMeta(serviceClient, authUser.id) : null;
    const isMod = Boolean(callerMeta && MODERATOR_ROLES.has(callerMeta.role));

    const { data, error } = await serviceClient.from("edit_requests").select("*").eq("id", cleanId).maybeSingle();
    if (error) throw new HttpError(500, error.message);
    if (!data) throw new HttpError(404, "Edit request not found");
    return {
      editRequest: mapDbEditRequestToClient(data, {
        includePrivateEmail: isMod || (Boolean(authUser?.id) && data.submitter_uid === authUser.id)
      })
    };
  }

  async function approveEditRequest(req, config, editRequestId) {
    const cleanId = String(editRequestId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid editRequestId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    requireModerator(callerMeta, null, "Only maintainers and admins can approve edit requests");

    const { data: er } = await serviceClient.from("edit_requests").select("*").eq("id", cleanId).maybeSingle();
    if (!er) throw new HttpError(404, "Edit request not found");
    if (er.status !== "open" || er.locked) throw new HttpError(409, "Edit request is not open");

    const existingApprovals = Array.isArray(er.approvals) ? er.approvals : [];
    if (existingApprovals.includes(authUser.id)) throw new HttpError(409, "Already approved");

    const nowIso = new Date().toISOString();
    const { data: updated, error } = await userClient
      .from("edit_requests")
      .update({
        approvals: [...existingApprovals, authUser.id],
        updated_at: nowIso
      })
      .eq("id", cleanId)
      .select("*")
      .single();
    if (error) throw new HttpError(403, error.message);

    await appendComment(userClient, {
      edit_request_id: cleanId,
      author_uid: authUser.id,
      author_name: callerMeta.displayName,
      author_photo: callerMeta.photoUrl,
      type: "approval",
      text: "Approved this edit request"
    });
    await recordUserActivity(serviceClient, authUser.id, "reviewsDone", er.app_id, { editRequestId: cleanId });

    return { editRequest: mapDbEditRequestToClient(updated) };
  }

  async function mergeEditRequest(req, config, editRequestId) {
    const cleanId = String(editRequestId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid editRequestId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    requireModerator(callerMeta, "canMergeEditRequests", "Only moderators and admins can merge edit requests");

    const { data: er } = await serviceClient.from("edit_requests").select("*").eq("id", cleanId).maybeSingle();
    if (!er) throw new HttpError(404, "Edit request not found");
    if (er.status !== "open" || er.locked) throw new HttpError(409, "Edit request is not open");

    const { data: appRow } = await serviceClient.from("apps").select("*").eq("id", er.app_id).maybeSingle();
    if (!appRow) throw new HttpError(404, "Target app not found");

    const rawChanges = { ...(er.changes || {}) };
    const reason = rawChanges.reason || "No reason provided";
    delete rawChanges.reason;

    const appUpdate = buildEditableAppFields(rawChanges, { partial: true });
    if (Object.keys(appUpdate).length === 0) {
      throw new HttpError(400, "Edit request contains no applicable app field updates");
    }

    const nowIso = new Date().toISOString();
    appUpdate.updated_at = nowIso;

    const oldClient = mapDbAppToClient(appRow);
    const { data: updatedAppRow, error: updAppErr } = await serviceClient
      .from("apps")
      .update(appUpdate)
      .eq("id", er.app_id)
      .select("*")
      .single();
    if (updAppErr) throw new HttpError(500, `Failed to apply edit request: ${updAppErr.message}`);

    const newClient = mapDbAppToClient(updatedAppRow);
    const versionChanges = {};
    const mergeSnapshot = {};
    for (const k of Object.keys(rawChanges)) {
      if (k in oldClient) {
        versionChanges[k] = { old: oldClient[k], new: newClient[k] };
        mergeSnapshot[k] = oldClient[k] ?? null;
      }
    }

    const version = await nextAppVersionInsert(serviceClient, er.app_id, {
      changes: versionChanges,
      commitMessage: `Merged edit request: ${reason}`,
      authorUid: authUser.id,
      authorName: callerMeta.displayName,
      authorPhoto: callerMeta.photoUrl,
      type: "edit",
      editRequestId: cleanId,
      fullSnapshot: newClient
    });

    const { data: updatedEr, error: erErr } = await userClient
      .from("edit_requests")
      .update({
        status: "merged",
        merged_by: authUser.id,
        merged_at: nowIso,
        merge_snapshot: mergeSnapshot,
        locked: true,
        updated_at: nowIso
      })
      .eq("id", cleanId)
      .select("*")
      .single();
    if (erErr) throw new HttpError(500, erErr.message);

    await appendComment(userClient, {
      edit_request_id: cleanId,
      author_uid: authUser.id,
      author_name: callerMeta.displayName,
      author_photo: callerMeta.photoUrl,
      type: "merge",
      text: "Merged this edit request"
    });

    return {
      editRequest: mapDbEditRequestToClient(updatedEr),
      app: newClient,
      version
    };
  }

  async function rejectEditRequest(req, config, editRequestId, body = {}) {
    const cleanId = String(editRequestId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid editRequestId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    requireModerator(callerMeta, null, "Only moderators and admins can reject edit requests");

    const { data: er } = await serviceClient.from("edit_requests").select("*").eq("id", cleanId).maybeSingle();
    if (!er) throw new HttpError(404, "Edit request not found");
    if (er.status !== "open" || er.locked) throw new HttpError(409, "Edit request is not open");

    const reason = String(body.reason || "Rejected").trim().slice(0, 1000);
    const nowIso = new Date().toISOString();

    const { data: updated, error } = await userClient
      .from("edit_requests")
      .update({
        status: "closed",
        closed_by: authUser.id,
        close_reason: reason,
        updated_at: nowIso
      })
      .eq("id", cleanId)
      .select("*")
      .single();
    if (error) throw new HttpError(403, error.message);

    await appendComment(userClient, {
      edit_request_id: cleanId,
      author_uid: authUser.id,
      author_name: callerMeta.displayName,
      author_photo: callerMeta.photoUrl,
      type: "rejection",
      text: reason || "Rejected"
    });

    return { editRequest: mapDbEditRequestToClient(updated) };
  }

  // ── Reports ────────────────────────────────────────────────────────────────

  async function createReport(req, config, body = {}) {
    const appId = String(body.appId || "").trim();
    const reason = String(body.reason || "").trim().slice(0, 500);
    const details = String(body.details || "").trim().slice(0, 2000);
    if (!appId) throw new HttpError(400, "appId is required");
    if (!reason) throw new HttpError(400, "Report reason is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const { data: appRow } = await serviceClient.from("apps").select("id, name").eq("id", appId).maybeSingle();
    if (!appRow) throw new HttpError(404, "App not found");

    const nowIso = new Date().toISOString();
    const reportRow = {
      id: crypto.randomUUID(),
      app_id: appId,
      app_name: String(body.appName || appRow.name || appId).slice(0, 120),
      user_id: authUser.id,
      reason,
      details,
      status: "pending",
      created_at: nowIso,
      updated_at: nowIso
    };

    // Insert via userClient (enforces reports_insert_auth RLS); omit RETURNING * because reports_select_mod restricts SELECT to moderators
    const { error } = await userClient.from("reports").insert(reportRow);
    if (error) throw new HttpError(400, error.message);
    return { report: mapDbReportToClient(reportRow) };
  }

  async function listReports(req, config, searchParams = new URLSearchParams()) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    requireModerator(callerMeta, "canViewReports", "Forbidden: report moderation access required");

    const status = String(searchParams.get("status") || "").trim();
    const appId = String(searchParams.get("appId") || "").trim();
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") || "100", 10) || 100));

    let q = userClient.from("reports").select("*").order("created_at", { ascending: false }).limit(limit);
    if (status) {
      if (!REPORT_STATUSES.has(status)) throw new HttpError(400, "Invalid report status");
      q = q.eq("status", status);
    }
    if (appId) q = q.eq("app_id", appId);

    const { data, error } = await q;
    if (error) throw new HttpError(500, error.message);
    return { reports: (data || []).map(mapDbReportToClient) };
  }

  async function getReport(req, config, reportId) {
    const cleanId = String(reportId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid reportId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    requireModerator(callerMeta, "canViewReports", "Forbidden: report moderation access required");

    const { data, error } = await userClient.from("reports").select("*").eq("id", cleanId).maybeSingle();
    if (error) throw new HttpError(500, error.message);
    if (!data) throw new HttpError(404, "Report not found");
    return { report: mapDbReportToClient(data) };
  }

  async function getReportStats(req, config) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    requireModerator(callerMeta, "canViewReports", "Forbidden: report moderation access required");

    const [{ count: total }, { count: pending }, { count: underReview }, { count: resolved }, { count: rejected }] =
      await Promise.all([
        userClient.from("reports").select("id", { count: "exact", head: true }),
        userClient.from("reports").select("id", { count: "exact", head: true }).eq("status", "pending"),
        userClient.from("reports").select("id", { count: "exact", head: true }).eq("status", "under_review"),
        userClient.from("reports").select("id", { count: "exact", head: true }).eq("status", "resolved"),
        userClient.from("reports").select("id", { count: "exact", head: true }).eq("status", "rejected")
      ]);

    return {
      total: Number(total || 0),
      pending: Number(pending || 0),
      underReview: Number(underReview || 0),
      resolved: Number(resolved || 0),
      rejected: Number(rejected || 0)
    };
  }

  async function updateReportStatus(req, config, reportId, body = {}) {
    const cleanId = String(reportId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid reportId UUID is required");

    const status = String(body.status || "").trim();
    if (!REPORT_STATUSES.has(status)) throw new HttpError(400, "Invalid report status");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    requireModerator(callerMeta, "canViewReports", "Forbidden: moderator or admin privileges required");

    const { data: existing } = await serviceClient.from("reports").select("*").eq("id", cleanId).maybeSingle();
    if (!existing) throw new HttpError(404, "Report not found");

    const nowIso = new Date().toISOString();
    // Note: setting status = 'resolved' invokes Postgres trigger on_report_trust_change automatically
    const { data: updated, error } = await userClient
      .from("reports")
      .update({
        status,
        resolved_by: authUser.id,
        resolved_at: nowIso,
        admin_notes: String(body.notes || body.adminNotes || "").trim().slice(0, 2000),
        updated_at: nowIso
      })
      .eq("id", cleanId)
      .select("*")
      .single();
    if (error) throw new HttpError(403, error.message);

    return { report: mapDbReportToClient(updated) };
  }

  async function deleteReport(req, config, reportId) {
    const cleanId = String(reportId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid reportId UUID is required");
    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    if (!ADMIN_ROLES.has(callerMeta.role)) throw new HttpError(403, "Only admins can delete reports");

    const { error } = await serviceClient.from("reports").delete().eq("id", cleanId);
    if (error) throw new HttpError(500, error.message);
    return { deleted: true, reportId: cleanId };
  }

  // ── App Moderation & Audit Logs ────────────────────────────────────────────

  async function setAppModerationStatus(req, config, appId, body = {}) {
    const cleanAppId = String(appId || "").trim();
    const moderationStatus = String(body.moderationStatus || body.status || "").trim();
    if (!cleanAppId) throw new HttpError(400, "appId is required");
    if (!APP_MODERATION_STATUSES.has(moderationStatus)) {
      throw new HttpError(400, "Invalid moderationStatus");
    }

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    const requiredPerm = moderationStatus === "removed" ? "canDeleteApps" : "canEditApps";
    requireModerator(callerMeta, requiredPerm, "Forbidden: moderation permissions required");

    const { data: appRow } = await serviceClient.from("apps").select("id, name").eq("id", cleanAppId).maybeSingle();
    if (!appRow) throw new HttpError(404, "App not found");

    const reason = String(body.reason || "").trim().slice(0, 1000);
    const suspendUntil = body.suspendUntil ? new Date(body.suspendUntil).toISOString() : null;
    if (body.suspendUntil && Number.isNaN(Date.parse(body.suspendUntil))) {
      throw new HttpError(400, "Invalid suspendUntil timestamp");
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error: updErr } = await serviceClient
      .from("apps")
      .update({
        moderation_status: moderationStatus,
        moderated_by: authUser.id,
        moderated_at: nowIso,
        moderation_reason: reason,
        suspend_until: suspendUntil,
        updated_at: nowIso
      })
      .eq("id", cleanAppId)
      .select("*")
      .single();
    if (updErr) throw new HttpError(500, updErr.message);

    const logType = moderationStatus === "active" ? "restore" : moderationStatus === "restricted" ? "restrict" : "remove";
    const { data: logRow, error: logErr } = await userClient
      .from("moderation_log")
      .insert({
        app_id: cleanAppId,
        app_name: appRow.name || cleanAppId,
        admin_uid: authUser.id,
        is_system_action: false,
        type: logType,
        reason,
        suspend_until: suspendUntil,
        created_at: nowIso
      })
      .select("*")
      .single();
    if (logErr) throw new HttpError(500, logErr.message);

    return {
      app: mapDbAppToClient(updated),
      log: mapDbModerationLogToClient(logRow)
    };
  }

  async function restoreExpiredSuspensions(req, config) {
    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    if (!MODERATOR_ROLES.has(callerMeta.role)) return { restored: [] };

    const nowIso = new Date().toISOString();
    const { data: rows, error } = await serviceClient
      .from("apps")
      .select("id, name, suspend_until")
      .eq("moderation_status", "restricted");
    if (error) throw new HttpError(500, error.message);

    const expired = (rows || []).filter((r) => r.suspend_until && r.suspend_until <= nowIso);
    const restored = [];
    for (const appRow of expired) {
      const { error: uErr } = await serviceClient
        .from("apps")
        .update({
          moderation_status: "active",
          suspend_until: null,
          moderated_at: nowIso,
          moderation_reason: "Auto-restored after suspension expired",
          updated_at: nowIso
        })
        .eq("id", appRow.id);
      if (uErr) throw new HttpError(500, uErr.message);

      await serviceClient.from("moderation_log").insert({
        app_id: appRow.id,
        app_name: appRow.name || appRow.id,
        admin_uid: null,
        is_system_action: true,
        type: "auto_restore",
        reason: "Suspension period expired",
        created_at: nowIso
      });
      restored.push(appRow.id);
    }

    return { restored };
  }

  async function listModerationLogs(req, config, searchParams = new URLSearchParams()) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    requireModerator(callerMeta, null, "Forbidden: moderator or admin privileges required");

    const appId = String(searchParams.get("appId") || "").trim();
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") || "100", 10) || 100));

    let q = userClient.from("moderation_log").select("*").order("created_at", { ascending: false }).limit(limit);
    if (appId) q = q.eq("app_id", appId);

    const { data, error } = await q;
    if (error) throw new HttpError(500, error.message);
    return { logs: (data || []).map(mapDbModerationLogToClient) };
  }

  async function createModerationLog(req, config, body = {}) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    requireModerator(callerMeta, null, "Forbidden: moderator or admin privileges required");

    const type = String(body.type || "").trim();
    if (!type) throw new HttpError(400, "Moderation log type is required");

    const targetUid = body.targetUid ? await resolveUidAlias(serviceClient, body.targetUid) : null;
    const { data, error } = await userClient
      .from("moderation_log")
      .insert({
        app_id: body.appId ? String(body.appId).trim() : null,
        app_name: String(body.appName || "").slice(0, 120),
        admin_uid: authUser.id,
        is_system_action: false,
        target_uid: targetUid,
        type: type.slice(0, 80),
        reason: String(body.reason || "").slice(0, 1000),
        suspend_until: body.suspendUntil || null,
        created_at: new Date().toISOString()
      })
      .select("*")
      .single();
    if (error) throw new HttpError(400, error.message);
    return { log: mapDbModerationLogToClient(data) };
  }

  // ── Reputation Events, Role Management, Team & Applications ────────────────

  async function listReputationEvents(req, config, searchParams = new URLSearchParams()) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    const rawUid = String(searchParams.get("uid") || "").trim();
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") || "50", 10) || 50));

    let targetUuid = authUser.id;
    if (rawUid) {
      targetUuid = await resolveUidAlias(serviceClient, rawUid);
      if (!targetUuid) return { events: [] };
      if (targetUuid !== authUser.id && !ADMIN_ROLES.has(callerMeta.role)) {
        throw new HttpError(403, "Forbidden: only admins can inspect other users' reputation events");
      }
    }

    const { data, error } = await userClient
      .from("user_reputation_events")
      .select("*")
      .eq("uid", targetUuid)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw new HttpError(500, error.message);
    return { events: (data || []).map(mapDbReputationEventToClient) };
  }

  async function listRoleChangeLogs(req, config, searchParams = new URLSearchParams()) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    if (!ADMIN_ROLES.has(callerMeta.role)) throw new HttpError(403, "Only admins can view role change audit logs");

    const rawUid = String(searchParams.get("uid") || "").trim();
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") || "100", 10) || 100));

    let q = userClient.from("role_change_log").select("*").order("created_at", { ascending: false }).limit(limit);
    if (rawUid) {
      const targetUuid = await resolveUidAlias(serviceClient, rawUid);
      if (!targetUuid) return { logs: [] };
      q = q.eq("uid", targetUuid);
    }

    const { data, error } = await q;
    if (error) throw new HttpError(500, error.message);
    return { logs: (data || []).map(mapDbRoleChangeToClient) };
  }

  async function updateUserRole(req, config, rawUid, body = {}) {
    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    if (!ADMIN_ROLES.has(callerMeta.role)) throw new HttpError(403, "Unauthorized: Only admins can change roles");

    const nextRole = String(body.role || "").trim();
    if (!ROLE_CHANGE_ROLES.has(nextRole)) throw new HttpError(400, "Invalid role");

    const targetUuid = await resolveUidAlias(serviceClient, rawUid);
    if (!targetUuid) throw new HttpError(404, "User not found");
    if (targetUuid === authUser.id && nextRole !== "admin") {
      throw new HttpError(400, "Admins cannot demote themselves");
    }

    const { data: targetRec } = await serviceClient.from("user_records").select("*").eq("profile_id", targetUuid).maybeSingle();
    if (!targetRec) throw new HttpError(404, "User not found");
    if (targetRec.role === nextRole) return { updated: false, role: nextRole, uid: targetUuid };

    const nowIso = new Date().toISOString();
    const update = {
      role: nextRole,
      last_role_change_at: nowIso,
      updated_at: nowIso
    };
    if (nextRole === "contributor" && !targetRec.contributor_since) update.contributor_since = nowIso;
    if (nextRole === "maintainer" && !targetRec.maintainer_since) update.maintainer_since = nowIso;

    const { error: updErr } = await serviceClient.from("user_records").update(update).eq("profile_id", targetUuid);
    if (updErr) throw new HttpError(500, updErr.message);

    await serviceClient.from("role_change_log").insert({
      uid: targetUuid,
      actor_uid: authUser.id,
      is_system_actor: false,
      from_role: targetRec.role || "user",
      to_role: nextRole,
      reason: String(body.reason || "Manual admin role change").slice(0, 500),
      automatic: false,
      created_at: nowIso
    });

    if (nextRole === "openlib-team") {
      await serviceClient.from("team_permissions").upsert({
        profile_id: targetUuid,
        added_by: authUser.id,
        updated_by: authUser.id,
        added_at: nowIso,
        updated_at: nowIso
      }, { onConflict: "profile_id" });
    } else if (targetRec.role === "openlib-team") {
      await serviceClient.from("team_permissions").delete().eq("profile_id", targetUuid);
    }

    return { updated: true, uid: targetUuid, fromRole: targetRec.role, role: nextRole };
  }

  async function setUserFlag(req, config, rawUid, { field, value }) {
    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    if (!ADMIN_ROLES.has(callerMeta.role)) throw new HttpError(403, "Unauthorized: Only admins can update user flags");

    const targetUuid = await resolveUidAlias(serviceClient, rawUid);
    if (!targetUuid) throw new HttpError(404, "User not found");

    const nowIso = new Date().toISOString();
    const { data, error } = await serviceClient
      .from("user_records")
      .update({ [field]: Boolean(value), updated_at: nowIso })
      .eq("profile_id", targetUuid)
      .select("profile_id, verified, team_account")
      .maybeSingle();
    if (error) throw new HttpError(500, error.message);
    if (!data) throw new HttpError(404, "User not found");
    return { uid: targetUuid, [field]: Boolean(value) };
  }

  async function listTeamMembers(_req, config) {
    const serviceClient = makeServiceClient(config);
    const { data, error } = await serviceClient
      .from("user_records")
      .select("profile_id, display_name, photo_url, bio, website, role, verified, team_account, reputation_score, approved_app_submissions, created_at")
      .in("role", ["admin", "openlib-team"]);
    if (error) throw new HttpError(500, error.message);
    return {
      members: (data || []).map((rec) => formatPublicUserRecord({ profile: null, userRecord: rec }))
    };
  }

  async function getTeamMemberPermissions(req, config, rawUid) {
    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const targetUuid = await resolveUidAlias(serviceClient, rawUid);
    if (!targetUuid) throw new HttpError(404, "User not found");

    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    if (targetUuid !== authUser.id && !ADMIN_ROLES.has(callerMeta.role) && !callerMeta.permissions?.canManageTeam) {
      throw new HttpError(403, "Forbidden");
    }

    const targetMeta = await loadCallerMeta(serviceClient, targetUuid);
    if (!targetMeta.userRecord) throw new HttpError(404, "User not found");
    return { permissions: targetMeta.permissions };
  }

  async function updateTeamMemberPermissions(req, config, rawUid, body = {}) {
    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    if (!ADMIN_ROLES.has(callerMeta.role)) throw new HttpError(403, "Only admins can set team permissions");

    const targetUuid = await resolveUidAlias(serviceClient, rawUid);
    if (!targetUuid) throw new HttpError(404, "User not found");

    const { data: targetRec } = await serviceClient.from("user_records").select("role").eq("profile_id", targetUuid).maybeSingle();
    if (!targetRec) throw new HttpError(404, "User not found");
    if (targetRec.role === "admin") throw new HttpError(400, "Cannot restrict admin permissions");
    if (targetRec.role !== "openlib-team") throw new HttpError(400, "User is not a team member");

    const nowIso = new Date().toISOString();
    const upsertRow = { profile_id: targetUuid, updated_by: authUser.id, updated_at: nowIso };
    for (const [camel, snake] of TEAM_PERM_MAP) {
      if (body[camel] !== undefined) upsertRow[snake] = Boolean(body[camel]);
      else if (body[snake] !== undefined) upsertRow[snake] = Boolean(body[snake]);
    }

    const { data, error } = await serviceClient
      .from("team_permissions")
      .upsert(upsertRow, { onConflict: "profile_id" })
      .select("*")
      .single();
    if (error) throw new HttpError(500, error.message);
    return { permissions: mapTeamPermissions(data, "openlib-team") };
  }

  async function addTeamMember(req, config, rawUid) {
    const targetUuid = await resolveUidAlias(makeServiceClient(config), rawUid);
    if (!targetUuid) throw new HttpError(404, "User not found");
    const serviceClient = makeServiceClient(config);
    const { data: existing } = await serviceClient.from("user_records").select("role").eq("profile_id", targetUuid).maybeSingle();
    if (!existing) throw new HttpError(404, "User not found");
    if (TEAM_ROLES.has(existing.role)) throw new HttpError(409, "User is already a team member");

    return await updateUserRole(req, config, targetUuid, {
      role: "openlib-team",
      reason: "Manual OpenLib Team assignment"
    });
  }

  async function removeTeamMember(req, config, rawUid) {
    const serviceClient = makeServiceClient(config);
    const targetUuid = await resolveUidAlias(serviceClient, rawUid);
    if (!targetUuid) throw new HttpError(404, "User not found");
    const { data: existing } = await serviceClient.from("user_records").select("role").eq("profile_id", targetUuid).maybeSingle();
    if (!existing) throw new HttpError(404, "User not found");
    if (existing.role === "admin") throw new HttpError(400, "Cannot remove an admin from the team");

    return await updateUserRole(req, config, targetUuid, {
      role: "user",
      reason: "Manual OpenLib Team removal"
    });
  }

  async function getTeamStats(_req, config) {
    const anonClient = makeAnonClient(config);
    const serviceClient = makeServiceClient(config);
    const [{ data: members, error: mErr }, { count: totalApps }, { count: officialApps }] = await Promise.all([
      serviceClient.from("user_records").select("role").in("role", ["admin", "openlib-team"]),
      anonClient.from("apps").select("id", { count: "exact", head: true }),
      anonClient.from("apps").select("id", { count: "exact", head: true }).eq("owner_type", "openlib-team")
    ]);
    if (mErr) throw new HttpError(500, mErr.message);
    const list = members || [];
    return {
      memberCount: list.length,
      adminCount: list.filter((m) => m.role === "admin").length,
      teamCount: list.filter((m) => m.role === "openlib-team").length,
      appsCurated: Number(officialApps || 0),
      totalApps: Number(totalApps || 0)
    };
  }

  async function getOpenLibConfig(_req, config) {
    const anonClient = makeAnonClient(config);
    const { data } = await anonClient.from("openlib_config").select("value").eq("key", "profile").maybeSingle();
    return { profile: { ...DEFAULT_OPENLIB_PROFILE, ...(data?.value || {}) } };
  }

  async function updateOpenLibConfig(req, config, body = {}) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    if (!TEAM_ROLES.has(callerMeta.role)) throw new HttpError(403, "Only OpenLib team members can update the OpenLib profile");

    const { data: existing } = await serviceClient.from("openlib_config").select("value").eq("key", "profile").maybeSingle();
    const nextVal = { ...DEFAULT_OPENLIB_PROFILE, ...(existing?.value || {}) };
    for (const k of ["displayName", "bio", "website", "github", "avatarText", "established"]) {
      if (body[k] !== undefined) nextVal[k] = String(body[k] || "").trim().slice(0, 500);
    }

    const nowIso = new Date().toISOString();
    const { data, error } = await userClient
      .from("openlib_config")
      .upsert({ key: "profile", value: nextVal, updated_by: authUser.id, updated_at: nowIso }, { onConflict: "key" })
      .select("value")
      .single();
    if (error) throw new HttpError(403, error.message);
    return { profile: data?.value || nextVal };
  }

  // ── Role Applications ──────────────────────────────────────────────────────

  async function submitRoleApplication(req, config, body = {}) {
    const targetRole = String(body.targetRole || "").trim();
    const message = String(body.message || "").trim().slice(0, 2000);
    if (!ROLE_APPLICATION_TARGETS.has(targetRole)) throw new HttpError(400, "Invalid role application target");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    if (!callerMeta.userRecord) throw new HttpError(404, "User profile not found");
    if (targetRole === "maintainer" && MODERATOR_ROLES.has(callerMeta.role)) {
      throw new HttpError(400, "You already have maintainer-level access");
    }
    if (targetRole === "openlib-team" && TEAM_ROLES.has(callerMeta.role)) {
      throw new HttpError(400, "You are already on the OpenLib team");
    }

    const { data: pendingRows } = await userClient
      .from("role_applications")
      .select("id")
      .eq("uid", authUser.id)
      .eq("target_role", targetRole)
      .eq("status", "pending");
    if (pendingRows && pendingRows.length > 0) {
      throw new HttpError(409, "You already have a pending application for this role");
    }

    const { data: inserted, error } = await userClient
      .from("role_applications")
      .insert({
        uid: authUser.id,
        target_role: targetRole,
        status: "pending",
        message,
        display_name: callerMeta.displayName,
        email: callerMeta.email || authUser.email || "",
        applicant_role: callerMeta.role,
        reputation_score: Number(callerMeta.userRecord.reputation_score || 0),
        approved_app_submissions: Number(callerMeta.userRecord.approved_app_submissions || 0),
        moderation_actions: Number(callerMeta.userRecord.moderation_actions || 0)
      })
      .select("*")
      .single();
    if (error) throw new HttpError(400, error.message);
    return { application: mapDbRoleApplicationToClient(inserted) };
  }

  async function listRoleApplications(req, config, searchParams = new URLSearchParams()) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    const mine = searchParams.get("mine") === "true";
    const statusFilter = String(searchParams.get("status") || "").trim();
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") || "100", 10) || 100));

    if (!mine && !ADMIN_ROLES.has(callerMeta.role)) {
      throw new HttpError(403, "Only admins can list all role applications");
    }

    let q = userClient.from("role_applications").select("*").order("created_at", { ascending: false }).limit(limit);
    if (mine) q = q.eq("uid", authUser.id);
    if (statusFilter) q = q.eq("status", statusFilter);

    const { data, error } = await q;
    if (error) throw new HttpError(500, error.message);
    return { applications: (data || []).map(mapDbRoleApplicationToClient) };
  }

  async function reviewRoleApplication(req, config, applicationId, { approve, notes = "" }) {
    const cleanId = String(applicationId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid applicationId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    if (!ADMIN_ROLES.has(callerMeta.role)) throw new HttpError(403, "Only admins can review role applications");

    const { data: appRow } = await serviceClient.from("role_applications").select("*").eq("id", cleanId).maybeSingle();
    if (!appRow) throw new HttpError(404, "Application not found");
    if (appRow.status !== "pending") throw new HttpError(409, "Application is already reviewed");

    if (approve) {
      await updateUserRole(req, config, appRow.uid, {
        role: appRow.target_role,
        reason: `Approved role application (${cleanId})`
      });
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error } = await userClient
      .from("role_applications")
      .update({
        status: approve ? "approved" : "rejected",
        reviewed_by: authUser.id,
        reviewed_at: nowIso,
        admin_notes: String(notes || "").trim().slice(0, 1000),
        updated_at: nowIso
      })
      .eq("id", cleanId)
      .select("*")
      .single();
    if (error) throw new HttpError(500, error.message);
    return { application: mapDbRoleApplicationToClient(updated) };
  }

  // ── Ownership Claims ───────────────────────────────────────────────────────

  async function submitOwnershipClaim(req, config, body = {}) {
    const appId = String(body.appId || "").trim();
    if (!appId) throw new HttpError(400, "appId is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);

    const { data: appRow } = await serviceClient.from("apps").select("id").eq("id", appId).maybeSingle();
    if (!appRow) throw new HttpError(404, "App not found");

    const { data: inserted, error } = await userClient
      .from("ownership_claims")
      .insert({
        app_id: appId,
        claimant_uid: authUser.id,
        claimant_name: callerMeta.displayName,
        claimant_email: callerMeta.email || authUser.email || "",
        claimant_photo: callerMeta.photoUrl,
        status: "pending",
        evidence: body.evidence && typeof body.evidence === "object" ? body.evidence : {}
      })
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505") throw new HttpError(409, "You already have a claim for this app.");
      throw new HttpError(400, error.message);
    }
    return { claim: mapDbOwnershipClaimToClient(inserted) };
  }

  async function listOwnershipClaims(req, config, searchParams = new URLSearchParams()) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    const mine = searchParams.get("mine") === "true";

    if (!mine && !ADMIN_ROLES.has(callerMeta.role)) {
      throw new HttpError(403, "Only admins can list all ownership claims");
    }

    let q = userClient.from("ownership_claims").select("*").order("created_at", { ascending: false }).limit(100);
    if (mine) q = q.eq("claimant_uid", authUser.id);
    const { data, error } = await q;
    if (error) throw new HttpError(500, error.message);
    return { claims: (data || []).map(mapDbOwnershipClaimToClient) };
  }

  async function reviewOwnershipClaim(req, config, claimId, { approve, notes = "" }) {
    const cleanId = String(claimId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid claimId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerMeta(serviceClient, authUser.id);
    if (!ADMIN_ROLES.has(callerMeta.role)) throw new HttpError(403, "Only admins can review ownership claims");

    const { data: claim } = await serviceClient.from("ownership_claims").select("*").eq("id", cleanId).maybeSingle();
    if (!claim) throw new HttpError(404, "Ownership claim not found");
    if (claim.status !== "pending") throw new HttpError(409, "Ownership claim is already reviewed");

    const nowIso = new Date().toISOString();
    if (approve) {
      const { error: transferErr } = await serviceClient
        .from("apps")
        .update({
          owner_type: "user",
          owner_user_id: claim.claimant_uid,
          owner_org_id: null,
          updated_at: nowIso
        })
        .eq("id", claim.app_id);
      if (transferErr) throw new HttpError(500, transferErr.message);
    }

    const { data: updated, error } = await userClient
      .from("ownership_claims")
      .update({
        status: approve ? "approved" : "rejected",
        reviewed_by: authUser.id,
        reviewed_at: nowIso,
        admin_notes: String(notes || "").trim().slice(0, 1000),
        updated_at: nowIso
      })
      .eq("id", cleanId)
      .select("*")
      .single();
    if (error) throw new HttpError(500, error.message);
    return { claim: mapDbOwnershipClaimToClient(updated) };
  }

  return {
    createSubmission,
    listSubmissions,
    listUserSubmissions,
    getSubmission,
    updateSubmission,
    approveSubmission,
    rejectSubmission,
    requestChangesOnSubmission,
    deleteSubmission,
    createEditRequest,
    listEditRequests,
    getEditRequest,
    approveEditRequest,
    mergeEditRequest,
    rejectEditRequest,
    createReport,
    listReports,
    getReport,
    getReportStats,
    updateReportStatus,
    deleteReport,
    setAppModerationStatus,
    restoreExpiredSuspensions,
    listModerationLogs,
    createModerationLog,
    listReputationEvents,
    listRoleChangeLogs,
    updateUserRole,
    setUserFlag,
    listTeamMembers,
    getTeamMemberPermissions,
    updateTeamMemberPermissions,
    addTeamMember,
    removeTeamMember,
    getTeamStats,
    getOpenLibConfig,
    updateOpenLibConfig,
    submitRoleApplication,
    listRoleApplications,
    reviewRoleApplication,
    submitOwnershipClaim,
    listOwnershipClaims,
    reviewOwnershipClaim
  };
}

module.exports = {
  mapDbSubmissionToClient,
  mapDbEditRequestToClient,
  mapDbReportToClient,
  mapDbModerationLogToClient,
  mapDbRoleChangeToClient,
  mapDbRoleApplicationToClient,
  mapDbReputationEventToClient,
  mapDbOwnershipClaimToClient,
  createModerationService
};
