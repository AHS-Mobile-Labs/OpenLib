/**
 * OpenLib Local ETL Dry-Run Script (Phase K)
 *
 * Strictly READ-ONLY against /home/Linox/OpenLib-Migration-Backup.
 * Writes import-ready transformed JSON + validation report to:
 *   /home/Linox/OpenLib-Migration-Backup/etl-dry-run/
 *
 * NEVER inserts, updates, or deletes records in Supabase or Firebase.
 */

const fs = require("fs");
const path = require("path");
const { decodeRawDocument, parseIsoTimestamp } = require("./lib/firestore-decoder");
const { buildDryRunIdentityPlan, uuidv5 } = require("./lib/uid-mapper");

const BACKUP_ROOT = "/home/Linox/OpenLib-Migration-Backup";
const RAW_DIR = path.join(BACKUP_ROOT, "firestore", "json-export", "_raw_typed");
const AUTH_PATH = path.join(BACKUP_ROOT, "authentication", "authentication-users.json");
const R2_MANIFEST_PATH = path.join(BACKUP_ROOT, "etl-dry-run", "r2-manifest.json");
const OUT_DIR = path.join(BACKUP_ROOT, "etl-dry-run", "transformed");

function readRawCollection(name, typeStats) {
  const filePath = path.join(RAW_DIR, `${name}.raw.json`);
  if (!fs.existsSync(filePath)) return [];
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  return raw.map((d) => decodeRawDocument(d, typeStats));
}

function rewriteStorageUrl(url, r2ByPath) {
  if (!url || typeof url !== "string") return url;
  if (!url.includes("firebasestorage.googleapis.com") && !url.includes("openlib-f7bf1.firebasestorage.app")) {
    return url;
  }
  const m = url.match(/\/o\/([^?]+)/);
  if (!m) return url;
  const decoded = decodeURIComponent(m[1]);
  const hit = r2ByPath.get(decoded);
  return hit ? hit.plannedPublicUrl : url;
}

function runEtlDryRun({
  backupRoot = BACKUP_ROOT,
  outDir = OUT_DIR,
  writeOutput = true
} = {}) {
  const typeStats = {
    nulls: 0, booleans: 0, integers: 0, doubles: 0,
    nativeTimestamps: 0, strings: 0, bytes: 0,
    references: 0, geopoints: 0, arrays: 0, maps: 0
  };

  const authJson = JSON.parse(fs.readFileSync(path.join(backupRoot, "authentication", "authentication-users.json"), "utf8"));
  const authUsers = authJson.users || [];

  const r2Path = path.join(backupRoot, "etl-dry-run", "r2-manifest.json");
  const r2Manifest = fs.existsSync(r2Path) ? JSON.parse(fs.readFileSync(r2Path, "utf8")) : { objects: [] };
  const r2ByObjectName = new Map((r2Manifest.objects || []).map((o) => [o.objectName, o]));

  const readCol = (c) => {
    const fp = path.join(backupRoot, "firestore", "json-export", "_raw_typed", `${c}.raw.json`);
    if (!fs.existsSync(fp)) return [];
    return JSON.parse(fs.readFileSync(fp, "utf8")).map((d) => decodeRawDocument(d, typeStats));
  };

  const userRecordsDocs = readCol("user_records");
  const identityPlan = buildDryRunIdentityPlan(authUsers, userRecordsDocs);
  const resolveUid = (uid) => {
    if (!uid || uid === "anonymous" || uid === "system") return null;
    return identityPlan.uidToSupabaseUuid.get(uid) || null;
  };

  const warnings = [];
  const errors = [];

  // 1. Profiles & user_records (8 primary auth profiles + aliases for 9 user_records)
  const profiles = [];
  const userRecords = [];
  const userRecByUid = new Map(userRecordsDocs.map((d) => [d.id, d]));

  for (const authUser of authUsers) {
    const uid = authUser.localId;
    const supabaseUuid = resolveUid(uid);
    const recDoc = userRecByUid.get(uid);
    const rec = recDoc ? recDoc.data : {};

    // Check if an older merged alias (like N4089...) carries higher privileges/activity
    const mergedAliases = identityPlan.aliases.filter(
      (a) => a.supabase_user_id === supabaseUuid && a.alias_type === "historical_merged"
    );
    const mergedRec = mergedAliases.length ? userRecByUid.get(mergedAliases[0].firebase_uid)?.data : null;
    if (mergedRec) {
      warnings.push({
        type: "MERGED_HISTORICAL_ADMIN_RECORD",
        primaryUid: uid,
        historicalUid: mergedAliases[0].firebase_uid,
        note: "Both UIDs map to one Supabase UUID via firebase_uid_aliases; requires user sign-off on merging role='admin' & teamAccount=true."
      });
    }

    profiles.push({
      id: supabaseUuid,
      display_name: rec.displayName || authUser.displayName || "Anonymous",
      email: rec.email || authUser.email || "",
      email_verified: Boolean(authUser.emailVerified),
      photo_url: rec.photoURL || authUser.photoUrl || "",
      bio: rec.bio || "",
      website: rec.website || "",
      preferences: rec.preferences || { categories: [], platforms: [] },
      notifications: rec.notifications || null,
      privacy: rec.privacy || null,
      created_at: parseIsoTimestamp(rec.createdAt || Number(authUser.createdAt)),
      updated_at: parseIsoTimestamp(rec.updatedAt || rec.createdAt || Number(authUser.createdAt))
    });

    userRecords.push({
      profile_id: supabaseUuid,
      legacy_firebase_uid: uid,
      primary_provider: rec.provider || authUser.providerUserInfo?.[0]?.providerId || "unknown",
      linked_providers: Array.isArray(rec.linkedProviders) ? rec.linkedProviders : [],
      role: rec.role || "user",
      verified: Boolean(rec.verified),
      team_account: Boolean(rec.teamAccount),
      reputation_score: Number(rec.reputation?.score || 0),
      reputation_breakdown: rec.reputation || {
        appApproved: 0, helpfulReviewUpvotes: 0, confirmedBugReports: 0,
        confirmedSpamReports: 0, rejectedSpamApps: 0, removedReviews: 0, accountSuspensions: 0
      },
      approved_app_submissions: Number(rec.approvedAppSubmissions || 0),
      moderation_actions: Number(rec.moderationActions || 0),
      activity: rec.activity || { appsAdded: 0, appsSubmitted: 0, editsProposed: 0, ratingsGiven: 0, reviewsDone: 0 },
      contributor_since: parseIsoTimestamp(rec.contributorSince),
      maintainer_since: parseIsoTimestamp(rec.maintainerSince),
      last_role_change_at: parseIsoTimestamp(rec.lastRoleChangeAt),
      last_login_at: parseIsoTimestamp(rec.lastLoginAt || Number(authUser.lastSignedInAt)),
      created_at: parseIsoTimestamp(rec.createdAt || Number(authUser.createdAt)),
      updated_at: parseIsoTimestamp(rec.updatedAt || rec.createdAt || Number(authUser.createdAt))
    });
  }

  // 2. Organizations
  const orgDocs = readCol("organizations");
  const orgIdMap = new Map();
  const organizations = [];
  const organizationMembers = [];
  for (const doc of orgDocs) {
    const d = doc.data;
    const orgUuid = uuidv5(`openlib:org:${doc.id}`);
    orgIdMap.set(doc.id, orgUuid);
    const ownerUuid = resolveUid(d.ownerId);
    if (!ownerUuid) errors.push({ collection: "organizations", docId: doc.id, error: `Unresolved ownerId ${d.ownerId}` });

    organizations.push({
      id: orgUuid,
      legacy_doc_id: doc.id,
      name: d.name,
      slug: d.slug,
      corporation_name: d.corporationName || "",
      description: d.description || "",
      website: d.website || "",
      logo_url: rewriteStorageUrl(d.logoURL || "", r2ByObjectName),
      owner_type: d.ownerType || "user",
      owner_id: ownerUuid,
      verified: Boolean(d.verified),
      created_at: parseIsoTimestamp(d.createdAt),
      updated_at: parseIsoTimestamp(d.updatedAt || d.createdAt)
    });

    for (const m of (d.members || [])) {
      const mUuid = resolveUid(m.uid);
      if (!mUuid) {
        errors.push({ collection: "organizations.members", docId: doc.id, error: `Unresolved member uid ${m.uid}` });
        continue;
      }
      organizationMembers.push({
        organization_id: orgUuid,
        profile_id: mUuid,
        role: m.role || "contributor",
        display_name_snapshot: m.displayName || "",
        joined_at: parseIsoTimestamp(m.joinedAt || d.createdAt)
      });
    }
  }

  // 3. Apps (179 docs)
  const appDocs = readCol("apps");
  const appIds = new Set(appDocs.map((d) => d.id));
  const apps = [];
  for (const doc of appDocs) {
    const d = doc.data;
    let ownerType = d.ownerType || null;
    let ownerUserId = null;
    let ownerOrgId = null;

    if (ownerType === "organization") {
      ownerOrgId = orgIdMap.get(d.ownerId) || null;
      if (!ownerOrgId) errors.push({ collection: "apps", docId: doc.id, error: `Unresolved org ownerId ${d.ownerId}` });
    } else if (ownerType === "user" || ownerType === "openlib-team") {
      ownerUserId = resolveUid(d.ownerId);
      if (!ownerUserId) errors.push({ collection: "apps", docId: doc.id, error: `Unresolved user ownerId ${d.ownerId}` });
    } else if (d.ownerId) {
      errors.push({ collection: "apps", docId: doc.id, error: `ownerId present without valid ownerType: ${ownerType}` });
    }

    const fallbackTs = parseIsoTimestamp(d.updatedAt || doc.createTime || new Date().toISOString());
    apps.push({
      id: doc.id,
      name: d.name,
      description: d.description || "",
      full_description: d.fullDescription || "",
      uses: d.uses || "",
      alternative: d.alternative || "",
      category: d.category,
      subcategory: d.subcategory || "General",
      logo: rewriteStorageUrl(d.logo || "", r2ByObjectName),
      screenshots: (d.screenshots || []).map((s) => rewriteStorageUrl(s, r2ByObjectName)),
      platforms: d.platforms || [],
      tags: d.tags || [],
      features: d.features || [],
      install_methods: d.installMethods || [],
      comparison_data: d.comparisonData || null,
      system_requirements: d.systemRequirements || "",
      file_size: d.fileSize || "",
      version: d.version || "",
      license: d.license || "",
      developer: d.developer || "",
      developer_url: d.developerUrl || "",
      maintainer: d.maintainer || "",
      website: d.website || "",
      docs: d.docs || "",
      download: d.download || "",
      source: d.source || "",
      youtube: d.youtube || "",
      owner_type: ownerType,
      owner_user_id: ownerUserId,
      owner_org_id: ownerOrgId,
      added_by_uid: resolveUid(d.addedBy?.uid),
      added_by_meta: d.addedBy || null,
      submitted_by_uid: resolveUid(d.submittedByUid),
      submitted_by_name: d.submittedByName || null,
      open_source_verified: Boolean(d.openSourceVerified),
      is_verified_legacy: d.isVerified ?? null,
      moderation_status: d.moderationStatus || "active",
      moderated_by: resolveUid(d.moderatedBy),
      moderated_at: parseIsoTimestamp(d.moderatedAt),
      moderation_reason: d.moderationReason || null,
      suspend_until: parseIsoTimestamp(d.suspendUntil),
      likes: Number(d.likes || 0),
      dislikes: Number(d.dislikes || 0),
      views: Number(d.views || 0),
      opens: Number(d.opens || 0),
      downloads: Number(d.downloads || 0),
      popularity_legacy: d.popularity ?? null,
      avg_rating: Number(d.avgRating || 0),
      review_count: Number(d.reviewCount || 0),
      created_at: parseIsoTimestamp(d.createdAt, fallbackTs),
      updated_at: fallbackTs
    });
  }

  // 4. Submissions (2) & Edit Requests (57) & App Versions (238)
  const submissionDocs = readCol("submissions");
  const subIdMap = new Map();
  const submissions = submissionDocs.map((doc) => {
    const d = doc.data;
    const id = uuidv5(`openlib:submission:${doc.id}`);
    subIdMap.set(doc.id, id);
    return {
      id,
      legacy_doc_id: doc.id,
      user_id: resolveUid(d.userId),
      status: d.status || "pending",
      name: d.name,
      logo: rewriteStorageUrl(d.logo || "", r2ByObjectName),
      category: d.category,
      subcategory: d.subcategory || "General",
      description: d.description || "",
      full_description: d.fullDescription || "",
      features: d.features || [],
      uses: d.uses || "",
      alternative: d.alternative || "",
      download: d.download || "",
      source: d.source || "",
      website: d.website || "",
      docs: d.docs || "",
      maintainer: d.maintainer || "",
      developer: d.developer || "",
      developer_url: d.developerUrl || "",
      license: d.license || "",
      version: d.version || "",
      file_size: d.fileSize || "",
      tags: d.tags || [],
      screenshots: (d.screenshots || []).map((s) => rewriteStorageUrl(s, r2ByObjectName)),
      install_methods: d.installMethods || [],
      system_requirements: d.systemRequirements || "",
      platforms: d.platforms || [],
      comparison_data: d.comparisonData || null,
      owner_type: d.ownerType || null,
      owner_id: d.ownerId || null,
      org_name: d.orgName || null,
      submitted_by_uid: resolveUid(d.submittedByUid),
      submitted_by_name: d.submittedByName || null,
      submitter_email: d.submitterEmail || d.userEmail || null,
      changes_comment: d.changesComment || null,
      reject_reason: d.rejectReason || null,
      reviewed_by: resolveUid(d.reviewedBy),
      reviewed_at: parseIsoTimestamp(d.reviewedAt),
      created_at: parseIsoTimestamp(d.createdAt || d.timestamp),
      updated_at: parseIsoTimestamp(d.updatedAt || d.reviewedAt || d.createdAt || d.timestamp)
    };
  });

  const editDocs = readCol("edit_requests");
  const editIdMap = new Map();
  const editRequests = editDocs.map((doc) => {
    const d = doc.data;
    const id = uuidv5(`openlib:edit_request:${doc.id}`);
    editIdMap.set(doc.id, id);
    if (!appIds.has(d.appId)) errors.push({ collection: "edit_requests", docId: doc.id, error: `Missing app ${d.appId}` });
    return {
      id,
      legacy_doc_id: doc.id,
      app_id: d.appId,
      submitter_uid: resolveUid(d.submitter?.uid),
      submitter_snapshot: d.submitter || {},
      status: d.status || "open",
      locked: Boolean(d.locked),
      changes: d.changes || {},
      original_snapshot: d.originalSnapshot || {},
      merge_snapshot: d.mergeSnapshot || null,
      approvals: (d.approvals || []).map((u) => resolveUid(u)).filter(Boolean),
      merged_by: resolveUid(d.mergedBy),
      merged_at: parseIsoTimestamp(d.mergedAt),
      closed_by: resolveUid(d.closedBy),
      close_reason: d.closeReason || null,
      created_at: parseIsoTimestamp(d.createdAt),
      updated_at: parseIsoTimestamp(d.updatedAt || d.createdAt)
    };
  });

  const versionDocs = readCol("app_versions");
  const versionSeen = new Set();
  const appVersions = versionDocs.map((doc) => {
    const d = doc.data;
    const verKey = `${d.appId}#${d.versionNumber}`;
    if (versionSeen.has(verKey)) warnings.push({ type: "DUPLICATE_APP_VERSION", key: verKey, docId: doc.id });
    versionSeen.add(verKey);
    return {
      id: uuidv5(`openlib:app_version:${doc.id}`),
      legacy_doc_id: doc.id,
      app_id: d.appId,
      version_number: Number(d.versionNumber),
      type: d.type,
      summary: d.summary || "",
      commit_message: d.commitMessage || "",
      edit_request_id: d.editRequestId ? (editIdMap.get(d.editRequestId) || null) : null,
      author_uid: resolveUid(d.authorUid),
      author_name: d.authorName || "",
      author_photo: d.authorPhoto || "",
      changes: d.changes || {},
      full_snapshot: d.fullSnapshot || {},
      created_at: parseIsoTimestamp(d.createdAt)
    };
  });

  // 5. Reviews, Votes, Comments
  const reviewDocs = readCol("app_reviews");
  const reviewIdMap = new Map();
  const appReviews = reviewDocs.map((doc) => {
    const d = doc.data;
    const id = uuidv5(`openlib:app_review:${doc.id}`);
    reviewIdMap.set(doc.id, id);
    return {
      id,
      legacy_doc_id: doc.id,
      app_id: d.appId,
      author_uid: resolveUid(d.authorUid),
      author_name: d.authorName || "",
      author_photo: d.authorPhoto || "",
      rating: Number(d.rating),
      title: d.title || "",
      text: d.text || "",
      helpful: Number(d.helpful || 0),
      unhelpful: Number(d.unhelpful || 0),
      moderation_removed: Boolean(d.moderationRemoved),
      moderation_removed_by: resolveUid(d.moderationRemovedBy),
      moderation_removed_at: parseIsoTimestamp(d.moderationRemovedAt),
      moderation_reason: d.moderationReason || null,
      created_at: parseIsoTimestamp(d.createdAt),
      updated_at: parseIsoTimestamp(d.updatedAt || d.createdAt)
    };
  });

  const reviewVotes = readCol("review_votes").map((doc) => ({
    id: uuidv5(`openlib:review_vote:${doc.id}`),
    legacy_doc_id: doc.id,
    review_id: reviewIdMap.get(doc.data.reviewId) || null,
    user_id: resolveUid(doc.data.userId),
    type: doc.data.type,
    created_at: parseIsoTimestamp(doc.data.createdAt),
    updated_at: parseIsoTimestamp(doc.data.updatedAt || doc.data.createdAt)
  }));

  const appVotes = readCol("app_votes").map((doc) => ({
    id: uuidv5(`openlib:app_vote:${doc.id}`),
    legacy_doc_id: doc.id,
    app_id: doc.data.appId,
    user_id: resolveUid(doc.data.userId),
    type: doc.data.type,
    created_at: parseIsoTimestamp(doc.data.timestamp),
    updated_at: parseIsoTimestamp(doc.data.timestamp)
  }));

  const reviewComments = readCol("review_comments").map((doc) => {
    const d = doc.data;
    const erUuid = d.editRequestId ? (editIdMap.get(d.editRequestId) || null) : null;
    const subUuid = d.submissionId ? (subIdMap.get(d.submissionId) || null) : null;
    if ((erUuid ? 1 : 0) + (subUuid ? 1 : 0) !== 1) {
      errors.push({ collection: "review_comments", docId: doc.id, error: "Invalid polymorphic parent reference" });
    }
    return {
      id: uuidv5(`openlib:review_comment:${doc.id}`),
      legacy_doc_id: doc.id,
      edit_request_id: erUuid,
      submission_id: subUuid,
      author_uid: resolveUid(d.authorUid),
      author_name: d.authorName || "",
      author_photo: d.authorPhoto || "",
      type: d.type || "comment",
      text: d.text || "",
      created_at: parseIsoTimestamp(d.createdAt)
    };
  });

  // 6. Telemetry, Bookmarks, Follows
  const appDownloads = readCol("app_downloads").map((doc) => {
    const isAnon = !doc.data.userId || doc.data.userId === "anonymous";
    return {
      id: uuidv5(`openlib:app_download:${doc.id}`),
      legacy_doc_id: doc.id,
      app_id: doc.data.appId,
      user_id: isAnon ? null : resolveUid(doc.data.userId),
      is_anonymous: isAnon,
      created_at: parseIsoTimestamp(doc.data.timestamp)
    };
  });

  const appOpens = readCol("app_opens").map((doc) => {
    const isAnon = !doc.data.userId || doc.data.userId === "anonymous";
    return {
      id: uuidv5(`openlib:app_open:${doc.id}`),
      legacy_doc_id: doc.id,
      app_id: doc.data.appId,
      user_id: isAnon ? null : resolveUid(doc.data.userId),
      is_anonymous: isAnon,
      created_at: parseIsoTimestamp(doc.data.timestamp)
    };
  });

  const appViews = readCol("app_views").map((doc) => ({
    id: uuidv5(`openlib:app_view:${doc.id}`),
    legacy_doc_id: doc.id,
    app_id: doc.data.appId,
    user_id: resolveUid(doc.data.userId),
    created_at: parseIsoTimestamp(doc.data.timestamp)
  }));

  const bookmarks = readCol("bookmarks").map((doc) => ({
    user_id: resolveUid(doc.data.userId),
    app_id: doc.data.appId,
    legacy_doc_id: doc.id,
    created_at: parseIsoTimestamp(doc.data.createdAt)
  }));

  const followsAll = readCol("follows");
  const follows = [];
  const followQuarantined = [];
  for (const doc of followsAll) {
    const fId = resolveUid(doc.data.followerId);
    const tId = resolveUid(doc.data.followeeId);
    if (fId === tId) {
      followQuarantined.push({
        legacy_doc_id: doc.id,
        followerId: doc.data.followerId,
        followeeId: doc.data.followeeId,
        resolvedUuid: fId,
        reason: "Self-follow edge resulting from merging N4089l5sHicftNJFoLyV7WpNjS32 and Rrmi0YkDIiU4qJKafAhShcueORG2; flagged for manual sign-off"
      });
      warnings.push({
        type: "SELF_FOLLOW_ON_ALIAS_MERGE",
        legacy_doc_id: doc.id,
        followerId: doc.data.followerId,
        followeeId: doc.data.followeeId
      });
    } else {
      follows.push({
        follower_id: fId,
        followee_id: tId,
        legacy_doc_id: doc.id,
        created_at: parseIsoTimestamp(doc.data.createdAt)
      });
    }
  }

  // 7. Moderation, Reports, Role Change Log, Config, OpenLib Config
  const moderationLog = readCol("moderation_log").map((doc) => {
    const isSys = doc.data.adminUid === "system";
    return {
      id: uuidv5(`openlib:moderation_log:${doc.id}`),
      legacy_doc_id: doc.id,
      app_id: doc.data.appId || null,
      app_name: doc.data.appName || "",
      admin_uid: isSys ? null : resolveUid(doc.data.adminUid),
      is_system_action: isSys,
      target_uid: resolveUid(doc.data.targetUid),
      type: doc.data.type,
      reason: doc.data.reason || "",
      suspend_until: parseIsoTimestamp(doc.data.suspendUntil),
      created_at: parseIsoTimestamp(doc.data.timestamp)
    };
  });

  const reports = readCol("reports").map((doc) => ({
    id: uuidv5(`openlib:report:${doc.id}`),
    legacy_doc_id: doc.id,
    app_id: doc.data.appId,
    app_name: doc.data.appName || "",
    user_id: resolveUid(doc.data.userId),
    reason: doc.data.reason,
    details: doc.data.details || "",
    status: doc.data.status || "pending",
    admin_notes: doc.data.adminNotes || null,
    resolved_by: resolveUid(doc.data.resolvedBy),
    resolved_at: parseIsoTimestamp(doc.data.resolvedAt),
    created_at: parseIsoTimestamp(doc.data.timestamp),
    updated_at: parseIsoTimestamp(doc.data.resolvedAt || doc.data.timestamp)
  }));

  const roleChangeLog = readCol("role_change_log").map((doc) => {
    const isSys = doc.data.actorUid === "system";
    return {
      id: uuidv5(`openlib:role_change_log:${doc.id}`),
      legacy_doc_id: doc.id,
      uid: resolveUid(doc.data.uid),
      actor_uid: isSys ? null : resolveUid(doc.data.actorUid),
      is_system_actor: isSys,
      from_role: doc.data.fromRole,
      to_role: doc.data.toRole,
      reason: doc.data.reason || "",
      automatic: Boolean(doc.data.automatic),
      created_at: parseIsoTimestamp(doc.data.createdAt)
    };
  });

  const configRows = readCol("config").map((doc) => ({
    key: doc.id,
    value: doc.data,
    updated_by: resolveUid(doc.data.updatedBy),
    updated_at: parseIsoTimestamp(doc.data.updatedAt)
  }));

  const openlibConfigDocs = readCol("openlib_config");
  const openlibConfigRows = [];
  const teamPermissionsRows = [];
  for (const doc of openlibConfigDocs) {
    if (doc.id.startsWith("permissions_")) {
      const targetUid = doc.id.replace("permissions_", "");
      const d = doc.data;
      teamPermissionsRows.push({
        profile_id: resolveUid(targetUid),
        can_add_apps: Boolean(d.canAddApps),
        can_edit_apps: Boolean(d.canEditApps),
        can_delete_apps: Boolean(d.canDeleteApps),
        can_approve_submissions: Boolean(d.canApproveSubmissions),
        can_reject_submissions: Boolean(d.canRejectSubmissions),
        can_request_changes: Boolean(d.canRequestChanges),
        can_merge_edit_requests: Boolean(d.canMergeEditRequests),
        can_view_reports: Boolean(d.canViewReports),
        can_manage_users: Boolean(d.canManageUsers),
        can_manage_orgs: Boolean(d.canManageOrgs),
        can_manage_team: Boolean(d.canManageTeam),
        added_by: resolveUid(d.addedBy),
        updated_by: resolveUid(d.updatedBy),
        added_at: parseIsoTimestamp(d.addedAt),
        updated_at: parseIsoTimestamp(d.updatedAt || d.addedAt)
      });
    } else {
      openlibConfigRows.push({
        key: doc.id,
        value: doc.data,
        updated_by: resolveUid(doc.data.updatedBy),
        updated_at: parseIsoTimestamp(doc.data.updatedAt)
      });
    }
  }

  const transformed = {
    profiles,
    user_records: userRecords,
    firebase_uid_aliases: identityPlan.aliases,
    team_permissions: teamPermissionsRows,
    organizations,
    organization_members: organizationMembers,
    config: configRows,
    openlib_config: openlibConfigRows,
    apps,
    submissions,
    edit_requests: editRequests,
    app_versions: appVersions,
    app_reviews: appReviews,
    review_votes: reviewVotes,
    app_votes: appVotes,
    review_comments: reviewComments,
    app_downloads: appDownloads,
    app_opens: appOpens,
    app_views: appViews,
    bookmarks,
    follows,
    moderation_log: moderationLog,
    reports,
    role_change_log: roleChangeLog
  };

  const counts = Object.fromEntries(Object.entries(transformed).map(([k, v]) => [k, v.length]));
  const summary = {
    dryRunExecutedAt: new Date().toISOString(),
    databaseWritesExecuted: 0,
    typeStats,
    identityDiscrepancies: identityPlan.discrepancies,
    quarantinedFollowEdges: followQuarantined,
    warnings,
    errors,
    transformedRowCounts: counts
  };

  if (writeOutput) {
    fs.mkdirSync(outDir, { recursive: true });
    for (const [table, rows] of Object.entries(transformed)) {
      fs.writeFileSync(path.join(outDir, `${table}.json`), JSON.stringify(rows, null, 2));
    }
    fs.writeFileSync(path.join(path.dirname(outDir), "etl-dry-run-summary.json"), JSON.stringify(summary, null, 2));
  }

  return { transformed, summary };
}

if (require.main === module) {
  const { summary } = runEtlDryRun();
  console.log(JSON.stringify(summary, null, 2));
  if (summary.errors.length > 0) {
    process.exitCode = 1;
  }
}

module.exports = { runEtlDryRun };
