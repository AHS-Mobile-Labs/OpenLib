#!/usr/bin/env node
/**
 * OpenLib Phase 17A: Production Data Migration Dry-Run Validator & Manifest Generator
 *
 * STRICT SAFETY:
 * - Dry run only. ZERO writes to Supabase database or Supabase Auth.
 * - ZERO uploads or modifications to Cloudflare R2.
 * - Strictly READ-ONLY against original backup files in /home/Linox/OpenLib-Migration-Backup.
 * - Resolves UIDs against LIVE Supabase Auth accounts + firebase_uid_aliases.
 * - Cross-checks all 658 Firestore docs, 8 Auth accounts, 356 storage assets, and all SQL constraints.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { decodeRawDocument, parseIsoTimestamp } = require("./lib/firestore-decoder");
const { extractFirebaseObjectPath } = require("./lib/firebase-storage-url");
const { HISTORICAL_UID_MERGE_MAP, uuidv5 } = require("./lib/uid-mapper");
const { detectFormatFromMagicBytes, sanitizeSvg } = require("./image-optimizer-service");
const { loadDotEnvFile, loadConfig } = require("../server/config");
const { createServiceClient } = require("../server/supabase");

const DEFAULT_BACKUP_ROOT = "/home/Linox/OpenLib-Migration-Backup";
const DEFAULT_QUARANTINE_PATH = path.resolve(__dirname, "quarantined-media.json");

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function walkFiles(dir, base = dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(full, base, out);
    else out.push({ rel: path.relative(base, full), abs: full });
  }
  return out;
}

function deepRewriteValue(val, urlRewriter) {
  if (typeof val === "string") return urlRewriter(val);
  if (Array.isArray(val)) return val.map((v) => deepRewriteValue(v, urlRewriter));
  if (val && typeof val === "object") {
    const next = {};
    for (const [k, v] of Object.entries(val)) next[k] = deepRewriteValue(v, urlRewriter);
    return next;
  }
  return val;
}

function createMediaUrlRewriter({ quarantinedByObject, cleanMediaByObject,
  quarantinedMediaUrlRefs, missingMediaUrlRefs, blockedInsecureMediaUrlRefs }) {
  return (url, refContext) => {
    let objPath = extractFirebaseObjectPath(url);
    if (!objPath && typeof url === "string") {
      try {
        const parsed = new URL(url);
        if (parsed.protocol === "http:") {
          const source = `${parsed.origin}${parsed.pathname}`;
          parsed.protocol = "https:";
          objPath = extractFirebaseObjectPath(parsed.href);
          if (objPath) {
            blockedInsecureMediaUrlRefs.push({
              ...refContext, objectName: objPath,
              source,
              action: "blocked_insecure_firebase_reference",
              quarantinedObject: quarantinedByObject.has(objPath)
            });
            return "";
          }
        }
      } catch { /* Non-URL strings are ordinary source data. */ }
    }
    if (!objPath) return url;
    if (quarantinedByObject.has(objPath)) {
      quarantinedMediaUrlRefs.push({ ...refContext, objectName: objPath, originalUrl: url, action: "cleared_to_empty_or_marked_quarantined" });
      return "";
    }
    const cleanHit = cleanMediaByObject.get(objPath);
    if (!cleanHit) {
      missingMediaUrlRefs.push({ ...refContext, objectName: objPath, originalUrl: url });
      return url;
    }
    return cleanHit.plannedPublicUrl;
  };
}

async function runPhase17ADryRun({
  backupRoot = DEFAULT_BACKUP_ROOT,
  quarantinePath = DEFAULT_QUARANTINE_PATH,
  envPath = path.resolve(__dirname, "..", ".env"),
  writeManifest = true,
  includeDataset = false
} = {}) {
  const rawDir = path.join(backupRoot, "firestore", "json-export", "_raw_typed");
  const authJson = JSON.parse(fs.readFileSync(path.join(backupRoot, "authentication", "authentication-users.json"), "utf8"));
  const authUsers = authJson.users || [];
  const quarantine = JSON.parse(fs.readFileSync(quarantinePath, "utf8"));
  const quarantinedByObject = new Map((quarantine.items || []).map((i) => [i.objectName, i]));
  const r2OldManifest = JSON.parse(fs.readFileSync(path.join(backupRoot, "etl-dry-run", "r2-manifest.json"), "utf8"));
  const r2OldByObject = new Map((r2OldManifest.objects || []).map((o) => [o.objectName, o]));

  // Connect READ-ONLY to live Supabase Auth & public schema
  const envMap = {};
  loadDotEnvFile(envPath, envMap);
  const config = loadConfig(envMap);
  const sb = createServiceClient(config);

  const { data: liveUsersRes, error: usersErr } = await sb.auth.admin.listUsers({ perPage: 200 });
  if (usersErr) throw usersErr;
  const liveAuthUsers = liveUsersRes?.users || [];
  const liveByEmail = new Map(
    liveAuthUsers.filter((u) => u.email).map((u) => [String(u.email).trim().toLowerCase(), u])
  );

  const { data: existingAliases, error: aliasErr } = await sb.from("firebase_uid_aliases").select("*");
  if (aliasErr) throw aliasErr;
  const { data: existingProfiles, error: profErr } = await sb.from("profiles").select("id, display_name, email_verified");
  if (profErr) throw profErr;
  const { data: existingUserRecords, error: urErr } = await sb.from("user_records").select("*");
  if (urErr) throw urErr;

  const existingTableCounts = {};
  for (const tbl of [
    "profiles", "user_records", "firebase_uid_aliases", "team_permissions",
    "organizations", "organization_members", "config", "openlib_config",
    "apps", "submissions", "edit_requests", "app_versions",
    "app_reviews", "review_votes", "app_votes", "review_comments",
    "app_downloads", "app_opens", "app_views", "bookmarks", "follows",
    "moderation_log", "reports", "role_change_log", "media_assets"
  ]) {
    const { count, error } = await sb.from(tbl).select("*", { count: "exact", head: true });
    if (error) throw new Error(`Failed live count check on ${tbl}: ${error.message}`);
    existingTableCounts[tbl] = Number(count || 0);
  }

  // Resolve live Firebase UID -> Supabase UUID mappings & quarantined auth UIDs
  const liveUidToUuid = new Map();
  const quarantinedAuthUids = new Set();
  const authConflictAudit = [];

  for (const au of authUsers) {
    const prov = au.providerUserInfo?.[0]?.providerId || "unknown";
    const emailNorm = String(au.email || "").trim().toLowerCase();
    if (prov === "github.com" && au.emailVerified !== true) {
      quarantinedAuthUids.add(au.localId);
      authConflictAudit.push({
        firebaseUid: au.localId,
        status: "quarantined_unverified_github",
        provider: prov,
        providerSubjectId: au.providerUserInfo?.[0]?.rawId || null,
        hasLiveAuthAccount: false,
        note: "Requires user GitHub OAuth sign-in on Supabase before provisioning auth.users / profiles row."
      });
      continue;
    }

    const liveUser = liveByEmail.get(emailNorm);
    if (!liveUser) {
      authConflictAudit.push({
        firebaseUid: au.localId,
        status: "BLOCKER_MISSING_IN_LIVE_AUTH",
        provider: prov
      });
      continue;
    }

    liveUidToUuid.set(au.localId, liveUser.id);
    const deterministicV5 = uuidv5(`openlib:firebase_uid:${au.localId}`);
    authConflictAudit.push({
      firebaseUid: au.localId,
      status: "resolved_live_auth",
      liveSupabaseUuid: liveUser.id,
      legacyDryRunUuidV5: deterministicV5,
      uuidV5DiffersFromLiveAuth: deterministicV5 !== liveUser.id
    });
  }

  for (const [legacyUid, primaryUid] of Object.entries(HISTORICAL_UID_MERGE_MAP)) {
    if (liveUidToUuid.has(primaryUid)) {
      liveUidToUuid.set(legacyUid, liveUidToUuid.get(primaryUid));
    }
  }

  const resolveUid = (uid) => {
    if (!uid || uid === "anonymous" || uid === "system") return { uuid: null, kind: uid || "empty" };
    if (quarantinedAuthUids.has(uid)) return { uuid: null, kind: "quarantined_auth_uid", uid };
    const mapped = liveUidToUuid.get(uid);
    if (mapped) return { uuid: mapped, kind: "resolved", uid };
    return { uuid: null, kind: "unresolved", uid };
  };

  // Validate all 356 storage backup files vs quarantine registry
  const storageRoot = path.join(backupRoot, "storage");
  const storageDiskFiles = walkFiles(storageRoot).filter((f) => f.rel !== "manifest.json").sort((a, b) => a.rel.localeCompare(b.rel));
  const cleanMediaObjects = [];
  const quarantinedMediaObjects = [];
  const mediaValidationIssues = [];

  for (const f of storageDiskFiles) {
    const buf = fs.readFileSync(f.abs);
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    const qItem = quarantinedByObject.get(f.rel);
    const oldMeta = r2OldByObject.get(f.rel);

    if (qItem) {
      const detected = detectFormatFromMagicBytes(buf);
      quarantinedMediaObjects.push({
        objectName: f.rel,
        byteSize: buf.length,
        sha256,
        expectedQuarantineSha256: qItem.sha256,
        sha256Match: sha256 === qItem.sha256,
        detectedFormat: detected?.format || "text/html_or_unknown",
        quarantineAction: "exclude_from_r2_and_clear_app_logo_ref"
      });
      continue;
    }

    const detected = detectFormatFromMagicBytes(buf);
    if (!detected) {
      mediaValidationIssues.push({ objectName: f.rel, issue: "unrecognized_magic_bytes" });
      continue;
    }
    if (detected.format === "svg") {
      try {
        sanitizeSvg(buf.toString("utf8"));
      } catch (err) {
        mediaValidationIssues.push({ objectName: f.rel, issue: `svg_sanitize_error:${err.message}` });
        continue;
      }
    }

    cleanMediaObjects.push({
      objectName: f.rel,
      byteSize: buf.length,
      sha256,
      detectedFormat: detected.format,
      declaredMime: oldMeta?.contentType || null,
      plannedR2Key: oldMeta?.r2Key || f.rel,
      plannedPublicUrl: oldMeta?.plannedPublicUrl || `/api/media/file/${f.rel}`
    });
  }

  const cleanMediaByObject = new Map(cleanMediaObjects.map((o) => [o.objectName, o]));

  // Decode all raw Firestore collections
  const rawFiles = fs.readdirSync(rawDir).filter((f) => f.endsWith(".raw.json")).sort();
  const typeStats = {
    nulls: 0, booleans: 0, integers: 0, doubles: 0,
    nativeTimestamps: 0, strings: 0, bytes: 0,
    references: 0, geopoints: 0, arrays: 0, maps: 0
  };
  const cols = {};
  let totalRawFirestoreDocs = 0;
  for (const file of rawFiles) {
    const colName = file.replace(/\.raw\.json$/, "");
    const parsed = JSON.parse(fs.readFileSync(path.join(rawDir, file), "utf8"));
    cols[colName] = parsed.map((d) => decodeRawDocument(d, typeStats));
    totalRawFirestoreDocs += cols[colName].length;
  }

  const quarantinedMediaUrlRefs = [];
  const missingMediaUrlRefs = [];
  const blockedInsecureMediaUrlRefs = [];
  const rewriteCleanMediaUrl = createMediaUrlRewriter({ quarantinedByObject, cleanMediaByObject,
    quarantinedMediaUrlRefs, missingMediaUrlRefs, blockedInsecureMediaUrlRefs });
  const quarantinedRecords = [];
  const conflicts = [];
  const warnings = [];
  const schemaErrors = [];

  // 1. Identity Reconciliation (Auth + user_records + firebase_uid_aliases)
  const existingProfileIds = new Set((existingProfiles || []).map((p) => p.id));
  const existingUserRecById = new Map((existingUserRecords || []).map((r) => [r.profile_id, r]));
  const existingAliasUids = new Set((existingAliases || []).map((a) => a.firebase_uid));

  const userRecByUid = new Map(cols.user_records.map((d) => [d.id, d]));
  const profileUpdatesOrUpserts = [];
  const userRecordUpdatesOrUpserts = [];

  for (const au of authUsers) {
    const resolved = resolveUid(au.localId);
    if (!resolved.uuid) {
      const rec = userRecByUid.get(au.localId);
      quarantinedRecords.push({
        sourceCollection: "user_records",
        legacyDocId: au.localId,
        targetTable: "user_records",
        reason: "Account quarantined during Phase 15A (unverified GitHub OAuth account not in auth.users)",
        blockingConstraint: "profiles.id REFERENCES auth.users(id)"
      });
      continue;
    }
    const rec = userRecByUid.get(au.localId)?.data || {};
    const mergedSource = au.localId === "Rrmi0YkDIiU4qJKafAhShcueORG2" ? userRecByUid.get("N4089l5sHicftNJFoLyV7WpNjS32")?.data : null;
    const liveUr = existingUserRecById.get(resolved.uuid);

    if (mergedSource && liveUr && (liveUr.role !== mergedSource.role || Boolean(liveUr.team_account) !== Boolean(mergedSource.teamAccount))) {
      conflicts.push({
        type: "MERGED_UID_ROLE_MISMATCH_WITH_LIVE_USER_RECORD",
        targetUuid: resolved.uuid,
        primaryFirebaseUid: au.localId,
        historicalFirebaseUid: "N4089l5sHicftNJFoLyV7WpNjS32",
        liveRole: liveUr.role,
        liveTeamAccount: liveUr.team_account,
        historicalRole: mergedSource.role,
        historicalTeamAccount: Boolean(mergedSource.teamAccount),
        recommendedAction: "Confirm with site owner whether e57004dd-c4c5-43b5-887a-65313b9bdeae should be elevated to historical N4089 role='admin' & team_account=true + bio/website/preferences restored during Phase 17B."
      });
    }

    profileUpdatesOrUpserts.push({
      id: resolved.uuid,
      alreadyExistsInLive: existingProfileIds.has(resolved.uuid),
      display_name: mergedSource?.displayName || rec.displayName || au.displayName || "Anonymous",
      email: rec.email || au.email || "",
      email_verified: Boolean(au.emailVerified),
      photo_url: rec.photoURL || au.photoUrl || "",
      bio: mergedSource?.bio || rec.bio || "",
      website: mergedSource?.website || rec.website || "",
      preferences: mergedSource?.preferences || rec.preferences || { categories: [], platforms: [] },
      notifications: mergedSource?.notifications || rec.notifications || null,
      privacy: mergedSource?.privacy || rec.privacy || null,
      created_at: parseIsoTimestamp(mergedSource?.createdAt || rec.createdAt || Number(au.createdAt)),
      updated_at: parseIsoTimestamp(mergedSource?.updatedAt || rec.updatedAt || rec.createdAt || Number(au.createdAt))
    });

    userRecordUpdatesOrUpserts.push({
      profile_id: resolved.uuid,
      legacy_firebase_uid: au.localId,
      alreadyExistsInLive: Boolean(liveUr),
      primary_provider: rec.provider || au.providerUserInfo?.[0]?.providerId || "unknown",
      linked_providers: Array.isArray(mergedSource?.linkedProviders) ? mergedSource.linkedProviders : (Array.isArray(rec.linkedProviders) ? rec.linkedProviders : []),
      role_from_primary: rec.role || "user",
      role_from_historical_alias: mergedSource?.role || null,
      role: mergedSource?.role || rec.role || "user",
      verified: Boolean(mergedSource?.verified || rec.verified),
      team_account: Boolean(mergedSource?.teamAccount || rec.teamAccount),
      activity: mergedSource?.activity || rec.activity || { appsAdded: 0, appsSubmitted: 0, editsProposed: 0, ratingsGiven: 0, reviewsDone: 0 },
      reputation_score: Number(mergedSource?.reputation?.score ?? rec.reputation?.score ?? 0),
      reputation_breakdown: mergedSource?.reputation || rec.reputation || {
        appApproved: 0, helpfulReviewUpvotes: 0, confirmedBugReports: 0,
        confirmedSpamReports: 0, rejectedSpamApps: 0, removedReviews: 0, accountSuspensions: 0
      },
      approved_app_submissions: Number(mergedSource?.approvedAppSubmissions ?? rec.approvedAppSubmissions ?? 0),
      moderation_actions: Number(mergedSource?.moderationActions ?? rec.moderationActions ?? 0),
      contributor_since: parseIsoTimestamp(mergedSource?.contributorSince || rec.contributorSince),
      maintainer_since: parseIsoTimestamp(mergedSource?.maintainerSince || rec.maintainerSince),
      last_role_change_at: parseIsoTimestamp(mergedSource?.lastRoleChangeAt || rec.lastRoleChangeAt),
      last_login_at: parseIsoTimestamp(mergedSource?.lastLoginAt || rec.lastLoginAt || Number(au.lastSignedInAt)),
      created_at: parseIsoTimestamp(mergedSource?.createdAt || rec.createdAt || Number(au.createdAt)),
      updated_at: parseIsoTimestamp(mergedSource?.updatedAt || rec.updatedAt || rec.createdAt || Number(au.createdAt))
    });
  }

  // Record merged user_records doc explicitly in reconciliation
  quarantinedRecords.push({
    sourceCollection: "user_records",
    legacyDocId: "N4089l5sHicftNJFoLyV7WpNjS32",
    targetTable: "user_records / firebase_uid_aliases",
    reason: "Historical merged alias mapped into Rrmi0YkDIiU4qJKafAhShcueORG2 (e57004dd-c4c5-43b5-887a-65313b9bdeae) via firebase_uid_aliases",
    blockingConstraint: "Merged 2 Firestore user_records -> 1 Supabase Auth profile_id"
  });

  // 2. Organizations
  const orgIdMap = new Map();
  const organizations = [];
  const organizationMembers = [];
  for (const doc of cols.organizations) {
    const d = doc.data;
    const orgUuid = uuidv5(`openlib:org:${doc.id}`);
    orgIdMap.set(doc.id, orgUuid);
    const owner = resolveUid(d.ownerId);
    if (!owner.uuid) schemaErrors.push({ col: "organizations", docId: doc.id, err: `Unresolved ownerId ${d.ownerId}` });
    organizations.push({
      id: orgUuid,
      legacy_doc_id: doc.id,
      name: d.name,
      slug: d.slug,
      corporation_name: d.corporationName || "",
      description: d.description || "",
      website: d.website || "",
      logo_url: rewriteCleanMediaUrl(d.logoURL || "", { col: "organizations", docId: doc.id, field: "logoURL" }),
      owner_type: d.ownerType || "user",
      owner_id: owner.uuid,
      verified: Boolean(d.verified),
      created_at: parseIsoTimestamp(d.createdAt),
      updated_at: parseIsoTimestamp(d.updatedAt || d.createdAt)
    });
    for (const m of (d.members || [])) {
      const mRes = resolveUid(m.uid);
      if (!mRes.uuid) schemaErrors.push({ col: "organization_members", docId: doc.id, err: `Unresolved member ${m.uid}` });
      organizationMembers.push({
        organization_id: orgUuid,
        profile_id: mRes.uuid,
        role: m.role || "contributor",
        display_name_snapshot: m.displayName || "",
        joined_at: parseIsoTimestamp(m.joinedAt || d.createdAt)
      });
    }
  }

  // 3. Apps (179)
  const appIds = new Set(cols.apps.map((d) => d.id));
  const apps = [];
  for (const doc of cols.apps) {
    const d = doc.data;
    let ownerType = d.ownerType || null;
    let ownerUserId = null;
    let ownerOrgId = null;
    if (ownerType === "organization") {
      ownerOrgId = orgIdMap.get(d.ownerId) || null;
      if (!ownerOrgId) schemaErrors.push({ col: "apps", docId: doc.id, err: `Missing org ${d.ownerId}` });
    } else if (ownerType === "user" || ownerType === "openlib-team") {
      const ow = resolveUid(d.ownerId);
      ownerUserId = ow.uuid;
      if (!ownerUserId) schemaErrors.push({ col: "apps", docId: doc.id, err: `Unresolved ownerId ${d.ownerId}` });
    }

    // addedBy may hold an org ID when addedBy.type === 'organization' (permission-scanner -> rqtkFd0dGLQ28jpdaN1n)
    const addedByUuid = d.addedBy?.type === "organization" ? null : resolveUid(d.addedBy?.uid).uuid;
    const submittedByUuid = resolveUid(d.submittedByUid).uuid;
    const moderatedByUuid = resolveUid(d.moderatedBy).uuid;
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
      logo: rewriteCleanMediaUrl(d.logo || "", { col: "apps", docId: doc.id, field: "logo" }),
      screenshots: (d.screenshots || []).map((s, idx) => rewriteCleanMediaUrl(s, { col: "apps", docId: doc.id, field: `screenshots[${idx}]` })),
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
      added_by_uid: addedByUuid,
      added_by_meta: d.addedBy || null,
      submitted_by_uid: submittedByUuid,
      submitted_by_name: d.submittedByName || null,
      open_source_verified: Boolean(d.openSourceVerified),
      is_verified_legacy: d.isVerified ?? null,
      moderation_status: d.moderationStatus || "active",
      moderated_by: moderatedByUuid,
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

  // 4. Submissions (2), Edit Requests (57), App Versions (238)
  const subIdMap = new Map();
  const submissions = cols.submissions.map((doc) => {
    const d = doc.data;
    const id = uuidv5(`openlib:submission:${doc.id}`);
    subIdMap.set(doc.id, id);
    const userRes = resolveUid(d.userId);
    if (!userRes.uuid) schemaErrors.push({ col: "submissions", docId: doc.id, err: `Unresolved userId ${d.userId}` });
    return {
      id,
      legacy_doc_id: doc.id,
      user_id: userRes.uuid,
      status: d.status || "pending",
      name: d.name,
      logo: rewriteCleanMediaUrl(d.logo || "", { col: "submissions", docId: doc.id, field: "logo" }),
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
      screenshots: (d.screenshots || []).map((s, idx) => rewriteCleanMediaUrl(s, { col: "submissions", docId: doc.id, field: `screenshots[${idx}]` })),
      install_methods: d.installMethods || [],
      system_requirements: d.systemRequirements || "",
      platforms: d.platforms || [],
      comparison_data: d.comparisonData || null,
      owner_type: d.ownerType || null,
      owner_id: d.ownerId || null,
      org_name: d.orgName || null,
      submitted_by_uid: resolveUid(d.submittedByUid).uuid,
      submitted_by_name: d.submittedByName || null,
      submitter_email: d.submitterEmail || d.userEmail || null,
      changes_comment: d.changesComment || null,
      reject_reason: d.rejectReason || null,
      reviewed_by: resolveUid(d.reviewedBy).uuid,
      reviewed_at: parseIsoTimestamp(d.reviewedAt),
      created_at: parseIsoTimestamp(d.createdAt || d.timestamp),
      updated_at: parseIsoTimestamp(d.updatedAt || d.reviewedAt || d.createdAt || d.timestamp)
    };
  });

  const editIdMap = new Map();
  const editRequests = cols.edit_requests.map((doc) => {
    const d = doc.data;
    const id = uuidv5(`openlib:edit_request:${doc.id}`);
    editIdMap.set(doc.id, id);
    if (!appIds.has(d.appId)) schemaErrors.push({ col: "edit_requests", docId: doc.id, err: `Missing app ${d.appId}` });
    const subRes = resolveUid(d.submitter?.uid);
    if (!subRes.uuid) schemaErrors.push({ col: "edit_requests", docId: doc.id, err: `Unresolved submitter ${d.submitter?.uid}` });
    return {
      id,
      legacy_doc_id: doc.id,
      app_id: d.appId,
      submitter_uid: subRes.uuid,
      submitter_snapshot: d.submitter || {},
      status: d.status || "open",
      locked: Boolean(d.locked),
      changes: deepRewriteValue(d.changes || {}, (v) => rewriteCleanMediaUrl(v, { col: "edit_requests", docId: doc.id, field: "changes" })),
      original_snapshot: deepRewriteValue(d.originalSnapshot || {}, (v) => rewriteCleanMediaUrl(v, { col: "edit_requests", docId: doc.id, field: "originalSnapshot" })),
      merge_snapshot: deepRewriteValue(d.mergeSnapshot || null, (v) => rewriteCleanMediaUrl(v, { col: "edit_requests", docId: doc.id, field: "mergeSnapshot" })),
      approvals: (d.approvals || []).map((u) => resolveUid(u).uuid).filter(Boolean),
      merged_by: resolveUid(d.mergedBy).uuid,
      merged_at: parseIsoTimestamp(d.mergedAt),
      closed_by: resolveUid(d.closedBy).uuid,
      close_reason: d.closeReason || null,
      created_at: parseIsoTimestamp(d.createdAt),
      updated_at: parseIsoTimestamp(d.updatedAt || d.createdAt)
    };
  });

  const appVersions = cols.app_versions.map((doc) => {
    const d = doc.data;
    if (!appIds.has(d.appId)) schemaErrors.push({ col: "app_versions", docId: doc.id, err: `Missing app ${d.appId}` });
    const authorRes = resolveUid(d.authorUid);
    if (!authorRes.uuid) schemaErrors.push({ col: "app_versions", docId: doc.id, err: `Unresolved authorUid ${d.authorUid}` });
    return {
      id: uuidv5(`openlib:app_version:${doc.id}`),
      legacy_doc_id: doc.id,
      app_id: d.appId,
      version_number: Number(d.versionNumber),
      type: d.type,
      summary: d.summary || "",
      commit_message: d.commitMessage || "",
      edit_request_id: d.editRequestId ? (editIdMap.get(d.editRequestId) || null) : null,
      author_uid: authorRes.uuid,
      author_name: d.authorName || "",
      author_photo: d.authorPhoto || "",
      changes: deepRewriteValue(d.changes || {}, (v) => rewriteCleanMediaUrl(v, { col: "app_versions", docId: doc.id, field: "changes" })),
      full_snapshot: deepRewriteValue(d.fullSnapshot || {}, (v) => rewriteCleanMediaUrl(v, { col: "app_versions", docId: doc.id, field: "fullSnapshot" })),
      created_at: parseIsoTimestamp(d.createdAt)
    };
  });

  // 5. Reviews (1), Review Votes (1), App Votes (27 -> 25 active + 1 duplicate + 1 quarantined), Review Comments (90)
  const reviewIdMap = new Map();
  const appReviews = cols.app_reviews.map((doc) => {
    const d = doc.data;
    const id = uuidv5(`openlib:app_review:${doc.id}`);
    reviewIdMap.set(doc.id, id);
    const authorRes = resolveUid(d.authorUid);
    if (!authorRes.uuid) schemaErrors.push({ col: "app_reviews", docId: doc.id, err: `Unresolved author ${d.authorUid}` });
    warnings.push({
      type: "TRIGGER_COUNTER_SYNC_ON_IMPORT",
      table: "app_reviews / apps",
      appId: d.appId,
      note: "Insert app_reviews with helpful=0 so on_review_vote_sync sets helpful=1 cleanly; trg_sync_app_rating updates apps.pwabuilder from 0 -> 5.0 (1 review)."
    });
    return {
      id,
      legacy_doc_id: doc.id,
      app_id: d.appId,
      author_uid: authorRes.uuid,
      author_name: d.authorName || "",
      author_photo: d.authorPhoto || "",
      rating: Number(d.rating),
      title: d.title || "",
      text: d.text || "",
      helpful: 0, // Incremented deterministically to 1 by on_review_vote_sync when review_votes inserts
      helpful_source_firestore: Number(d.helpful || 0),
      unhelpful: Number(d.unhelpful || 0),
      moderation_removed: Boolean(d.moderationRemoved),
      moderation_removed_by: resolveUid(d.moderationRemovedBy).uuid,
      moderation_removed_at: parseIsoTimestamp(d.moderationRemovedAt),
      moderation_reason: d.moderationReason || null,
      created_at: parseIsoTimestamp(d.createdAt),
      updated_at: parseIsoTimestamp(d.updatedAt || d.createdAt)
    };
  });

  const reviewVotes = cols.review_votes.map((doc) => {
    const uRes = resolveUid(doc.data.userId);
    if (!uRes.uuid) schemaErrors.push({ col: "review_votes", docId: doc.id, err: `Unresolved user ${doc.data.userId}` });
    return {
      id: uuidv5(`openlib:review_vote:${doc.id}`),
      legacy_doc_id: doc.id,
      review_id: reviewIdMap.get(doc.data.reviewId) || null,
      user_id: uRes.uuid,
      type: doc.data.type,
      created_at: parseIsoTimestamp(doc.data.createdAt),
      updated_at: parseIsoTimestamp(doc.data.updatedAt || doc.data.createdAt)
    };
  });

  // Deduplicate & quarantine app_votes cleanly
  const appVotesCandidates = [];
  for (const doc of cols.app_votes) {
    const uRes = resolveUid(doc.data.userId);
    if (!uRes.uuid) {
      quarantinedRecords.push({
        sourceCollection: "app_votes",
        legacyDocId: doc.id,
        targetTable: "app_votes",
        reason: `References quarantined unverified GitHub user ${doc.data.userId}`,
        blockingConstraint: "app_votes.user_id NOT NULL REFERENCES public.profiles(id)"
      });
      continue;
    }
    appVotesCandidates.push({
      doc,
      row: {
        id: uuidv5(`openlib:app_vote:${doc.id}`),
        legacy_doc_id: doc.id,
        app_id: doc.data.appId,
        user_id: uRes.uuid,
        type: doc.data.type,
        created_at: parseIsoTimestamp(doc.data.timestamp),
        updated_at: parseIsoTimestamp(doc.data.timestamp)
      }
    });
  }
  const seenAppVoteKeys = new Map();
  const appVotes = [];
  for (const { doc, row } of appVotesCandidates) {
    const key = `${row.app_id}::${row.user_id}`;
    const prev = seenAppVoteKeys.get(key);
    if (!prev) {
      seenAppVoteKeys.set(key, { doc, row });
    } else {
      // Keep newer timestamp, quarantine older duplicate
      const keepNew = new Date(row.created_at) >= new Date(prev.row.created_at);
      const loser = keepNew ? prev : { doc, row };
      const winner = keepNew ? { doc, row } : prev;
      seenAppVoteKeys.set(key, winner);
      quarantinedRecords.push({
        sourceCollection: "app_votes",
        legacyDocId: loser.doc.id,
        targetTable: "app_votes",
        reason: `Duplicate (app_id, user_id) vote on '${row.app_id}' for resolved user ${row.user_id}; kept newer vote '${winner.doc.id}'`,
        blockingConstraint: "app_votes UNIQUE (app_id, user_id)"
      });
      conflicts.push({
        type: "DUPLICATE_COMPOSITE_APP_VOTE_ON_FINZO",
        appId: row.app_id,
        resolvedUuid: row.user_id,
        keptDocId: winner.doc.id,
        quarantinedDuplicateDocId: loser.doc.id
      });
    }
  }
  for (const { row } of seenAppVoteKeys.values()) appVotes.push(row);

  const reviewComments = cols.review_comments.map((doc) => {
    const d = doc.data;
    const erUuid = d.editRequestId ? (editIdMap.get(d.editRequestId) || null) : null;
    const subUuid = d.submissionId ? (subIdMap.get(d.submissionId) || null) : null;
    if ((erUuid ? 1 : 0) + (subUuid ? 1 : 0) !== 1) schemaErrors.push({ col: "review_comments", docId: doc.id, err: "Invalid polymorphic parent" });
    const authorRes = resolveUid(d.authorUid);
    if (!authorRes.uuid) schemaErrors.push({ col: "review_comments", docId: doc.id, err: `Unresolved author ${d.authorUid}` });
    return {
      id: uuidv5(`openlib:review_comment:${doc.id}`),
      legacy_doc_id: doc.id,
      edit_request_id: erUuid,
      submission_id: subUuid,
      author_uid: authorRes.uuid,
      author_name: d.authorName || "",
      author_photo: d.authorPhoto || "",
      type: d.type || "comment",
      text: d.text || "",
      created_at: parseIsoTimestamp(d.createdAt)
    };
  });

  // 6. Downloads (30 -> 29 active + 1 quarantined), Opens (7), Views (2), Bookmarks (1), Follows (3 -> 2 active + 1 self-follow)
  const appDownloads = [];
  for (const doc of cols.app_downloads) {
    const rawUser = doc.data.userId;
    const isAnon = !rawUser || rawUser === "anonymous";
    if (!isAnon) {
      const uRes = resolveUid(rawUser);
      if (!uRes.uuid) {
        quarantinedRecords.push({
          sourceCollection: "app_downloads",
          legacyDocId: doc.id,
          targetTable: "app_downloads",
          reason: `References quarantined unverified GitHub user ${rawUser}; quarantined to preserve provenance rather than anonymizing silently`,
          blockingConstraint: "app_downloads.user_id REFERENCES public.profiles(id)"
        });
        continue;
      }
      appDownloads.push({
        id: uuidv5(`openlib:app_download:${doc.id}`),
        legacy_doc_id: doc.id,
        app_id: doc.data.appId,
        user_id: uRes.uuid,
        is_anonymous: false,
        created_at: parseIsoTimestamp(doc.data.timestamp)
      });
    } else {
      appDownloads.push({
        id: uuidv5(`openlib:app_download:${doc.id}`),
        legacy_doc_id: doc.id,
        app_id: doc.data.appId,
        user_id: null,
        is_anonymous: true,
        created_at: parseIsoTimestamp(doc.data.timestamp)
      });
    }
  }

  const appOpens = cols.app_opens.map((doc) => {
    const rawUser = doc.data.userId;
    const isAnon = !rawUser || rawUser === "anonymous";
    const uUuid = isAnon ? null : resolveUid(rawUser).uuid;
    return {
      id: uuidv5(`openlib:app_open:${doc.id}`),
      legacy_doc_id: doc.id,
      app_id: doc.data.appId,
      user_id: uUuid,
      is_anonymous: isAnon,
      created_at: parseIsoTimestamp(doc.data.timestamp)
    };
  });

  const appViews = cols.app_views.map((doc) => ({
    id: uuidv5(`openlib:app_view:${doc.id}`),
    legacy_doc_id: doc.id,
    app_id: doc.data.appId,
    user_id: resolveUid(doc.data.userId).uuid,
    created_at: parseIsoTimestamp(doc.data.timestamp)
  }));

  const bookmarks = cols.bookmarks.map((doc) => {
    const uRes = resolveUid(doc.data.userId);
    if (!uRes.uuid) schemaErrors.push({ col: "bookmarks", docId: doc.id, err: `Unresolved user ${doc.data.userId}` });
    return {
      user_id: uRes.uuid,
      app_id: doc.data.appId,
      legacy_doc_id: doc.id,
      created_at: parseIsoTimestamp(doc.data.createdAt)
    };
  });

  const follows = [];
  for (const doc of cols.follows) {
    const fRes = resolveUid(doc.data.followerId);
    const tRes = resolveUid(doc.data.followeeId);
    if (fRes.uuid === tRes.uuid) {
      quarantinedRecords.push({
        sourceCollection: "follows",
        legacyDocId: doc.id,
        targetTable: "follows",
        reason: `Self-follow edge (${doc.data.followerId} -> ${doc.data.followeeId}) collapsed to single UUID ${fRes.uuid}`,
        blockingConstraint: "follows CHECK (follower_id <> followee_id)"
      });
      continue;
    }
    follows.push({
      follower_id: fRes.uuid,
      followee_id: tRes.uuid,
      legacy_doc_id: doc.id,
      created_at: parseIsoTimestamp(doc.data.createdAt)
    });
  }

  // 7. Moderation Log (2), Reports (2), Role Change Log (2 -> 0 active + 2 quarantined), Config (2), OpenLib Config (1 + 1 team_permissions)
  const moderationLog = cols.moderation_log.map((doc) => {
    const isSys = doc.data.adminUid === "system";
    return {
      id: uuidv5(`openlib:moderation_log:${doc.id}`),
      legacy_doc_id: doc.id,
      app_id: doc.data.appId || null,
      app_name: doc.data.appName || "",
      admin_uid: isSys ? null : resolveUid(doc.data.adminUid).uuid,
      is_system_action: isSys,
      target_uid: resolveUid(doc.data.targetUid).uuid,
      type: doc.data.type,
      reason: doc.data.reason || "",
      suspend_until: parseIsoTimestamp(doc.data.suspendUntil),
      created_at: parseIsoTimestamp(doc.data.timestamp)
    };
  });

  const reports = cols.reports.map((doc) => {
    const uRes = resolveUid(doc.data.userId);
    if (!uRes.uuid) schemaErrors.push({ col: "reports", docId: doc.id, err: `Unresolved userId ${doc.data.userId}` });
    return {
      id: uuidv5(`openlib:report:${doc.id}`),
      legacy_doc_id: doc.id,
      app_id: doc.data.appId,
      app_name: doc.data.appName || "",
      user_id: uRes.uuid,
      reason: doc.data.reason,
      details: doc.data.details || "",
      status: doc.data.status || "pending",
      admin_notes: doc.data.adminNotes || null,
      resolved_by: resolveUid(doc.data.resolvedBy).uuid,
      resolved_at: parseIsoTimestamp(doc.data.resolvedAt),
      created_at: parseIsoTimestamp(doc.data.timestamp),
      updated_at: parseIsoTimestamp(doc.data.resolvedAt || doc.data.timestamp)
    };
  });

  const roleChangeLog = [];
  for (const doc of cols.role_change_log) {
    const isSys = doc.data.actorUid === "system";
    const uRes = resolveUid(doc.data.uid);
    if (!uRes.uuid) {
      quarantinedRecords.push({
        sourceCollection: "role_change_log",
        legacyDocId: doc.id,
        targetTable: "role_change_log",
        reason: `References quarantined unverified GitHub user ${doc.data.uid}`,
        blockingConstraint: "role_change_log.uid NOT NULL REFERENCES public.profiles(id)"
      });
      continue;
    }
    roleChangeLog.push({
      id: uuidv5(`openlib:role_change_log:${doc.id}`),
      legacy_doc_id: doc.id,
      uid: uRes.uuid,
      actor_uid: isSys ? null : resolveUid(doc.data.actorUid).uuid,
      is_system_actor: isSys,
      from_role: doc.data.fromRole,
      to_role: doc.data.toRole,
      reason: doc.data.reason || "",
      automatic: Boolean(doc.data.automatic),
      created_at: parseIsoTimestamp(doc.data.createdAt)
    });
  }

  const configRows = cols.config.map((doc) => ({
    key: doc.id,
    value: doc.data,
    updated_by: resolveUid(doc.data.updatedBy).uuid,
    updated_at: parseIsoTimestamp(doc.data.updatedAt)
  }));

  const openlibConfigRows = [];
  const teamPermissionsRows = [];
  for (const doc of cols.openlib_config) {
    if (doc.id.startsWith("permissions_")) {
      const targetUid = doc.id.replace("permissions_", "");
      const d = doc.data;
      const tRes = resolveUid(targetUid);
      if (!tRes.uuid) schemaErrors.push({ col: "openlib_config", docId: doc.id, err: `Unresolved permissions target ${targetUid}` });
      teamPermissionsRows.push({
        profile_id: tRes.uuid,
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
        added_by: resolveUid(d.addedBy).uuid,
        updated_by: resolveUid(d.updatedBy).uuid,
        added_at: parseIsoTimestamp(d.addedAt),
        updated_at: parseIsoTimestamp(d.updatedAt || d.addedAt)
      });
    } else {
      openlibConfigRows.push({
        key: doc.id,
        value: doc.data,
        updated_by: resolveUid(doc.data.updatedBy).uuid,
        updated_at: parseIsoTimestamp(doc.data.updatedAt)
      });
    }
  }

  const expectedImportCounts = {
    profiles_reconcile_existing: profileUpdatesOrUpserts.length,
    user_records_reconcile_existing: userRecordUpdatesOrUpserts.length,
    firebase_uid_aliases_already_live: existingAliases.length,
    team_permissions: teamPermissionsRows.length,
    organizations: organizations.length,
    organization_members: organizationMembers.length,
    config: configRows.length,
    openlib_config: openlibConfigRows.length,
    apps: apps.length,
    submissions: submissions.length,
    edit_requests: editRequests.length,
    app_versions: appVersions.length,
    app_reviews: appReviews.length,
    review_votes: reviewVotes.length,
    app_votes: appVotes.length,
    review_comments: reviewComments.length,
    app_downloads: appDownloads.length,
    app_opens: appOpens.length,
    app_views: appViews.length,
    bookmarks: bookmarks.length,
    follows: follows.length,
    moderation_log: moderationLog.length,
    reports: reports.length,
    role_change_log: roleChangeLog.length,
    media_assets_clean_planned: cleanMediaObjects.length
  };

  // Reconcile 658 total raw Firestore docs:
  // Identity/user_records (9 raw -> 5 active updates + 1 historical merged alias + 3 quarantined)
  // Plus all remaining operational collections (649 raw)
  const importableNonIdentityRows =
    teamPermissionsRows.length +
    organizations.length +
    configRows.length +
    openlibConfigRows.length +
    apps.length +
    submissions.length +
    editRequests.length +
    appVersions.length +
    appReviews.length +
    reviewVotes.length +
    appVotes.length +
    reviewComments.length +
    appDownloads.length +
    appOpens.length +
    appViews.length +
    bookmarks.length +
    follows.length +
    moderationLog.length +
    reports.length +
    roleChangeLog.length;

  const nonIdentityQuarantinedOrDeduped = quarantinedRecords.filter((q) => q.sourceCollection !== "user_records").length;
  const reconciledFirestoreDocs =
    userRecordUpdatesOrUpserts.length +
    quarantinedRecords.filter((q) => q.sourceCollection === "user_records").length +
    importableNonIdentityRows +
    nonIdentityQuarantinedOrDeduped;

  const manifest = {
    phase: "17A",
    mode: "DRY_RUN_ZERO_WRITES",
    executedAt: new Date().toISOString(),
    databaseWritesExecuted: 0,
    r2UploadsExecuted: 0,
    supabaseProjectRef: config.supabaseUrl,
    r2Bucket: config.r2.bucket,
    sourceCounts: {
      firestoreCollections: Object.fromEntries(Object.entries(cols).map(([k, v]) => [k, v.length])),
      totalRawFirestoreDocs,
      firebaseAuthUsers: authUsers.length,
      storageBackupAssetFiles: storageDiskFiles.length
    },
    liveSupabaseStatePreImport: {
      authUsers: liveAuthUsers.length,
      existingTableCounts
    },
    authAndUidResolution: {
      liveUidToUuid: Object.fromEntries(liveUidToUuid),
      quarantinedAuthUids: [...quarantinedAuthUids],
      authConflictAudit
    },
    mediaAudit: {
      totalStorageFilesScanned: storageDiskFiles.length,
      cleanAssetsCount: cleanMediaObjects.length,
      quarantinedAssetsCount: quarantinedMediaObjects.length,
      quarantinedMediaObjects,
      mediaValidationIssues,
      quarantinedMediaUrlRefs,
      blockedInsecureMediaUrlRefs,
      missingMediaUrlRefs
    },
    reconciliation: {
      expectedImportCounts,
      userRecordsReconciled: {
        rawDocs: cols.user_records.length,
        activeLiveAccounts: userRecordUpdatesOrUpserts.length,
        mergedHistoricalAliasDocs: 1,
        quarantinedUnverifiedGithubDocs: 3
      },
      operationalDocsReconciled: {
        rawDocs: totalRawFirestoreDocs - cols.user_records.length,
        importableDocs: importableNonIdentityRows,
        quarantinedOrDedupedDocs: nonIdentityQuarantinedOrDeduped
      },
      reconciledTotal: reconciledFirestoreDocs,
      exactMatch658: reconciledFirestoreDocs === totalRawFirestoreDocs && totalRawFirestoreDocs === 658
    },
    quarantinedRecords,
    conflicts,
    warnings,
    schemaErrors,
    deterministicImportOrder: [
      { step: 1, action: "Export pre-import pg_dump snapshot & Supabase JSON snapshot (rollback baseline)" },
      { step: 2, target: "profiles & user_records", mode: "RECONCILE_EXISTING_5_ACCOUNTS", count: 5, note: "Resolve owner decision on e57004dd role/team_account merge" },
      { step: 3, target: "team_permissions", mode: "UPSERT_PK_profile_id", count: teamPermissionsRows.length },
      { step: 4, target: "config & openlib_config", mode: "UPSERT_PK_key", count: configRows.length + openlibConfigRows.length },
      { step: 5, target: "organizations & organization_members", mode: "INSERT_PK", count: organizations.length + organizationMembers.length },
      { step: 6, target: "R2 upload + media_assets", mode: "UPLOAD_CLEAN_355_ONLY", count: cleanMediaObjects.length, excluded: quarantinedMediaObjects.length },
      { step: 7, target: "apps", mode: "INSERT_PK_slug", count: apps.length },
      { step: 8, target: "submissions", mode: "INSERT_PK_uuid", count: submissions.length },
      { step: 9, target: "edit_requests", mode: "INSERT_PK_uuid", count: editRequests.length },
      { step: 10, target: "app_versions", mode: "INSERT_PK_uuid", count: appVersions.length },
      { step: 11, target: "app_reviews (helpful=0 pre-trigger)", mode: "INSERT_PK_uuid", count: appReviews.length },
      { step: 12, target: "review_votes (triggers on_review_vote_sync -> helpful=1)", mode: "INSERT_PK_uuid", count: reviewVotes.length },
      { step: 13, target: "app_votes (deduplicated)", mode: "INSERT_PK_uuid", count: appVotes.length },
      { step: 14, target: "review_comments", mode: "INSERT_PK_uuid", count: reviewComments.length },
      { step: 15, target: "app_downloads, app_opens, app_views", mode: "INSERT_PK_uuid", count: appDownloads.length + appOpens.length + appViews.length },
      { step: 16, target: "bookmarks, follows (self-follow quarantined)", mode: "INSERT_PK_composite", count: bookmarks.length + follows.length },
      { step: 17, target: "moderation_log, reports, role_change_log", mode: "INSERT_PK_uuid", count: moderationLog.length + reports.length + roleChangeLog.length },
      { step: 18, action: "Post-import parity verification (counts, app_reviews/apps rating triggers, R2 URL spot checks, zero orphan FKs)" }
    ],
    rollbackPlan: {
      preconditions: [
        "Take pre-import pg_dump + table JSON export before step 2.",
        "Keep Firebase Auth, Firestore, Hosting, and Storage read-only & untouched throughout cutover.",
        "Keep R2 bucket key namespace additive and delete only tracked Phase 17B uploaded keys on rollback."
      ],
      dbRollbackSequence: [
        "DELETE FROM public.role_change_log WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.reports WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.moderation_log WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.follows WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.bookmarks WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.app_views WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.app_opens WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.app_downloads WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.review_comments WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.app_votes WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.review_votes WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.app_reviews WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.app_versions WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.edit_requests WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.submissions WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.apps;",
        "DELETE FROM public.media_assets WHERE legacy_firebase_path IS NOT NULL;",
        "DELETE FROM public.organization_members; DELETE FROM public.organizations WHERE legacy_doc_id IS NOT NULL;",
        "DELETE FROM public.openlib_config; DELETE FROM public.config; DELETE FROM public.team_permissions;",
        "Restore profiles and user_records to pre-import snapshot state."
      ],
      r2RollbackAction: "Delete only the 355 Phase 17B R2 keys listed in mediaAudit / media_assets; leave Cloudflare DNS/hosting unchanged or point back to Firebase."
    }
  };

  if (writeManifest) {
    const outPath = path.join(backupRoot, "etl-dry-run", "phase17a-import-manifest.json");
    fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2));
  }

  if (includeDataset) {
    return {
      manifest,
      dataset: {
        profiles: profileUpdatesOrUpserts,
        user_records: userRecordUpdatesOrUpserts,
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
        role_change_log: roleChangeLog,
        cleanMediaObjects
      }
    };
  }

  return manifest;
}

if (require.main === module) {
  runPhase17ADryRun()
    .then((manifest) => {
      console.log(JSON.stringify({
        databaseWritesExecuted: manifest.databaseWritesExecuted,
        r2UploadsExecuted: manifest.r2UploadsExecuted,
        sourceCounts: manifest.sourceCounts,
        liveTableCounts: manifest.liveSupabaseStatePreImport.existingTableCounts,
        reconciliation: manifest.reconciliation,
        expectedImportCounts: manifest.reconciliation.expectedImportCounts,
        quarantinedCount: manifest.quarantinedRecords.length,
        quarantinedRecords: manifest.quarantinedRecords,
        conflicts: manifest.conflicts,
        schemaErrors: manifest.schemaErrors,
        mediaValidationIssues: manifest.mediaAudit.mediaValidationIssues,
        quarantinedMediaUrlRefs: manifest.mediaAudit.quarantinedMediaUrlRefs,
        blockedInsecureMediaUrlRefs: manifest.mediaAudit.blockedInsecureMediaUrlRefs,
        missingMediaUrlRefs: manifest.mediaAudit.missingMediaUrlRefs
      }, null, 2));
      if (!manifest.reconciliation.exactMatch658 || manifest.schemaErrors.length > 0 || manifest.mediaAudit.mediaValidationIssues.length > 0) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { runPhase17ADryRun, createMediaUrlRewriter };
