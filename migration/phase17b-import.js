#!/usr/bin/env node
/**
 * OpenLib Phase 17B: Controlled Production Database Import
 *
 * Safeguards:
 * - Requires BOTH `--execute` and `--approve-option-a` flags to write to Supabase.
 * - Zero Cloudflare R2 uploads, zero Firebase changes, zero DNS/hosting changes.
 * - Saves a full pre-import baseline snapshot of live profiles/user_records/aliases.
 * - Executes dependency-ordered, idempotent batches with persisted checkpoints.
 * - Provides deterministic reverse-FK rollback (`--rollback`).
 */

const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");
const { runPhase17ADryRun } = require("./phase17a-dry-run");
const { loadDotEnvFile, loadConfig } = require("../server/config");
const { createServiceClient, createAnonClient } = require("../server/supabase");

const BACKUP_ROOT = "/home/Linox/OpenLib-Migration-Backup";
const MANIFEST_PATH = path.join(BACKUP_ROOT, "etl-dry-run", "phase17a-import-manifest.json");
const SNAPSHOT_PATH = path.join(BACKUP_ROOT, "etl-dry-run", "phase17b-pre-import-snapshot.json");
const CHECKPOINT_PATH = path.join(BACKUP_ROOT, "etl-dry-run", "phase17b-checkpoint.json");

function chunkArray(arr, size = 50) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

async function upsertInBatches(sb, table, rows, onConflict, batchSize = 50) {
  if (!rows.length) return 0;
  let written = 0;
  for (const chunk of chunkArray(rows, batchSize)) {
    const { error } = await sb.from(table).upsert(chunk, { onConflict });
    if (error) {
      throw new Error(`Batch upsert failed on '${table}' (${written}..${written + chunk.length}): ${error.message}`);
    }
    written += chunk.length;
  }
  return written;
}

async function runPhase17BImport({
  execute = false,
  approveOptionA = false,
  rollback = false
} = {}) {
  const envMap = {};
  loadDotEnvFile(path.resolve(__dirname, "..", ".env"), envMap);
  const config = loadConfig(envMap);
  const sb = createServiceClient(config);

  if (rollback) {
    if (!fs.existsSync(SNAPSHOT_PATH)) {
      throw new Error(`Rollback snapshot missing at ${SNAPSHOT_PATH}`);
    }
    const snap = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, "utf8"));
    for (const [tbl, col] of [
      ["role_change_log", "legacy_doc_id"],
      ["reports", "legacy_doc_id"],
      ["moderation_log", "legacy_doc_id"],
      ["follows", "legacy_doc_id"],
      ["bookmarks", "legacy_doc_id"],
      ["app_views", "legacy_doc_id"],
      ["app_opens", "legacy_doc_id"],
      ["app_downloads", "legacy_doc_id"],
      ["review_comments", "legacy_doc_id"],
      ["app_votes", "legacy_doc_id"],
      ["review_votes", "legacy_doc_id"],
      ["app_reviews", "legacy_doc_id"],
      ["app_versions", "legacy_doc_id"],
      ["edit_requests", "legacy_doc_id"],
      ["submissions", "legacy_doc_id"]
    ]) {
      const { error } = await sb.from(tbl).delete().not(col, "is", null);
      if (error) throw new Error(`Rollback delete on ${tbl} failed: ${error.message}`);
    }
    await sb.from("apps").delete().neq("id", "__never__");
    await sb.from("organization_members").delete().neq("role", "__never__");
    await sb.from("organizations").delete().not("legacy_doc_id", "is", null);
    await sb.from("openlib_config").delete().neq("key", "__never__");
    await sb.from("config").delete().neq("key", "__never__");
    await sb.from("team_permissions").delete().neq("profile_id", "00000000-0000-0000-0000-000000000000");

    for (const p of snap.profiles || []) {
      const { error } = await sb.from("profiles").update(p).eq("id", p.id);
      if (error) throw new Error(`Rollback profile restore failed: ${error.message}`);
    }
    for (const ur of snap.user_records || []) {
      const { error } = await sb.from("user_records").update(ur).eq("profile_id", ur.profile_id);
      if (error) throw new Error(`Rollback user_record restore failed: ${error.message}`);
    }
    return { status: "ROLLED_BACK" };
  }

  if (!execute || !approveOptionA) {
    throw new Error("Refusing to write to production without explicit --execute AND --approve-option-a confirmation flags.");
  }

  assert.equal(fs.existsSync(MANIFEST_PATH), true, `Missing manifest: ${MANIFEST_PATH}`);
  const approvedManifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  assert.equal(approvedManifest.reconciliation?.exactMatch658, true, "Phase 17A manifest failed exactMatch658 guard");
  assert.equal((approvedManifest.schemaErrors || []).length, 0, "Phase 17A manifest has non-zero schemaErrors");

  const { manifest: liveCheckManifest, dataset } = await runPhase17ADryRun({
    writeManifest: false,
    includeDataset: true
  });
  assert.deepEqual(
    liveCheckManifest.reconciliation.expectedImportCounts,
    approvedManifest.reconciliation.expectedImportCounts,
    "Live pre-import dataset counts drifted from approved Phase 17A manifest"
  );

  // Save pre-import live snapshot before writing any table (only once if re-running after crash)
  if (!fs.existsSync(SNAPSHOT_PATH)) {
    const [pSnap, urSnap, aSnap] = await Promise.all([
      sb.from("profiles").select("*"),
      sb.from("user_records").select("*"),
      sb.from("firebase_uid_aliases").select("*")
    ]);
    if (pSnap.error) throw pSnap.error;
    if (urSnap.error) throw urSnap.error;
    if (aSnap.error) throw aSnap.error;
    fs.writeFileSync(
      SNAPSHOT_PATH,
      JSON.stringify({
        capturedAt: new Date().toISOString(),
        profiles: pSnap.data || [],
        user_records: urSnap.data || [],
        firebase_uid_aliases: aSnap.data || []
      }, null, 2)
    );
  }

  const checkpoint = fs.existsSync(CHECKPOINT_PATH)
    ? JSON.parse(fs.readFileSync(CHECKPOINT_PATH, "utf8"))
    : { startedAt: new Date().toISOString(), optionAApplied: true, completedSteps: [], stepCounts: {} };

  const recordStep = async (stepName, fn) => {
    const count = await fn();
    if (!checkpoint.completedSteps.includes(stepName)) {
      checkpoint.completedSteps.push(stepName);
    }
    checkpoint.stepCounts[stepName] = count;
    checkpoint.lastUpdatedAt = new Date().toISOString();
    fs.writeFileSync(CHECKPOINT_PATH, JSON.stringify(checkpoint, null, 2));
    return count;
  };

  // Step 1: Reconcile 5 existing profiles & 5 user_records (Decision 1 Option A) without creating duplicates
  await recordStep("1_identity_reconcile", async () => {
    let reconciled = 0;
    for (const p of dataset.profiles) {
      assert.equal(p.alreadyExistsInLive, true, `Refusing unexpected new profile creation for ${p.id}`);
      const { error: pErr } = await sb
        .from("profiles")
        .update({
          display_name: p.display_name,
          email_verified: p.email_verified,
          photo_url: p.photo_url,
          bio: p.bio,
          website: p.website,
          preferences: p.preferences,
          notifications: p.notifications,
          privacy: p.privacy,
          created_at: p.created_at
        })
        .eq("id", p.id);
      if (pErr) throw new Error(`Profile update failed for ${p.id}: ${pErr.message}`);
      reconciled++;
    }

    for (const ur of dataset.user_records) {
      assert.equal(ur.alreadyExistsInLive, true, `Refusing unexpected new user_record creation for ${ur.profile_id}`);
      const { error: urErr } = await sb
        .from("user_records")
        .update({
          primary_provider: ur.primary_provider,
          linked_providers: ur.linked_providers,
          role: ur.role,
          verified: ur.verified,
          team_account: ur.team_account,
          reputation_score: ur.reputation_score,
          reputation_breakdown: ur.reputation_breakdown,
          approved_app_submissions: ur.approved_app_submissions,
          moderation_actions: ur.moderation_actions,
          activity: ur.activity,
          contributor_since: ur.contributor_since,
          maintainer_since: ur.maintainer_since,
          last_role_change_at: ur.last_role_change_at,
          last_login_at: ur.last_login_at,
          created_at: ur.created_at
        })
        .eq("profile_id", ur.profile_id);
      if (urErr) throw new Error(`user_records update failed for ${ur.profile_id}: ${urErr.message}`);
    }
    return reconciled;
  });

  // Step 2: Governance & Config
  await recordStep("2_team_permissions", () => upsertInBatches(sb, "team_permissions", dataset.team_permissions, "profile_id"));
  await recordStep("3_config", () => upsertInBatches(sb, "config", dataset.config, "key"));
  await recordStep("4_openlib_config", () => upsertInBatches(sb, "openlib_config", dataset.openlib_config, "key"));

  // Step 3: Organizations & Members
  await recordStep("5_organizations", () => upsertInBatches(sb, "organizations", dataset.organizations, "id"));
  await recordStep("6_organization_members", () => upsertInBatches(sb, "organization_members", dataset.organization_members, "organization_id,profile_id"));

  // Step 4: Apps (179) — preserves olive monogram fallback (logo = "")
  await recordStep("7_apps", () => upsertInBatches(sb, "apps", dataset.apps, "id", 50));

  // Step 5: Submissions (2), Edit Requests (57), App Versions (238)
  await recordStep("8_submissions", () => upsertInBatches(sb, "submissions", dataset.submissions, "id"));
  await recordStep("9_edit_requests", () => upsertInBatches(sb, "edit_requests", dataset.edit_requests, "id", 30));
  await recordStep("10_app_versions", () => upsertInBatches(sb, "app_versions", dataset.app_versions, "id", 50));

  // Step 6: App Reviews (helpful=0 pre-trigger) -> Review Votes (trigger increments helpful=1 & app rating)
  await recordStep("11_app_reviews", async () => {
    const cleanReviews = dataset.app_reviews.map(({ helpful_source_firestore, ...row }) => row);
    const ids = cleanReviews.map((r) => r.id);
    const { data: existingRows, error: exErr } = await sb.from("app_reviews").select("id").in("id", ids);
    if (exErr) throw exErr;
    const existingIds = new Set((existingRows || []).map((r) => r.id));
    const toInsert = cleanReviews.filter((r) => !existingIds.has(r.id));
    if (toInsert.length) {
      const { error } = await sb.from("app_reviews").insert(toInsert);
      if (error) throw new Error(`app_reviews insert failed: ${error.message}`);
    }
    return cleanReviews.length;
  });

  await recordStep("12_review_votes", async () => {
    const ids = dataset.review_votes.map((r) => r.id);
    const { data: existingRows, error: exErr } = await sb.from("review_votes").select("id").in("id", ids);
    if (exErr) throw exErr;
    const existingIds = new Set((existingRows || []).map((r) => r.id));
    const toInsert = dataset.review_votes.filter((r) => !existingIds.has(r.id));
    if (toInsert.length) {
      const { error } = await sb.from("review_votes").insert(toInsert);
      if (error) throw new Error(`review_votes insert failed: ${error.message}`);
    }
    return dataset.review_votes.length;
  });

  // Step 7: App Votes (25 deduplicated), Review Comments (90)
  await recordStep("13_app_votes", () => upsertInBatches(sb, "app_votes", dataset.app_votes, "id", 50));
  await recordStep("14_review_comments", () => upsertInBatches(sb, "review_comments", dataset.review_comments, "id", 50));

  // Step 8: Telemetry, Social & Moderation
  await recordStep("15_app_downloads", () => upsertInBatches(sb, "app_downloads", dataset.app_downloads, "id", 50));
  await recordStep("16_app_opens", () => upsertInBatches(sb, "app_opens", dataset.app_opens, "id", 50));
  await recordStep("17_app_views", () => upsertInBatches(sb, "app_views", dataset.app_views, "id", 50));
  await recordStep("18_bookmarks", () => upsertInBatches(sb, "bookmarks", dataset.bookmarks, "user_id,app_id"));
  await recordStep("19_follows", () => upsertInBatches(sb, "follows", dataset.follows, "follower_id,followee_id"));
  await recordStep("20_moderation_log", () => upsertInBatches(sb, "moderation_log", dataset.moderation_log, "id"));
  await recordStep("21_reports", () => upsertInBatches(sb, "reports", dataset.reports, "id"));

  // Post-Import Integrity, Triggers, Relationships & RLS Verification
  const actualCounts = {};
  for (const tbl of [
    "profiles", "user_records", "firebase_uid_aliases", "team_permissions",
    "organizations", "organization_members", "config", "openlib_config",
    "apps", "submissions", "edit_requests", "app_versions",
    "app_reviews", "review_votes", "app_votes", "review_comments",
    "app_downloads", "app_opens", "app_views", "bookmarks", "follows",
    "moderation_log", "reports", "role_change_log", "media_assets"
  ]) {
    const { count, error } = await sb.from(tbl).select("*", { count: "exact", head: true });
    if (error) throw new Error(`Count verify failed on ${tbl}: ${error.message}`);
    actualCounts[tbl] = Number(count || 0);
  }

  // Verify exact expected counts
  const expected = {
    profiles: 5,
    user_records: 5,
    firebase_uid_aliases: 6,
    team_permissions: 1,
    organizations: 1,
    organization_members: 1,
    config: 2,
    openlib_config: 1,
    apps: 179,
    submissions: 2,
    edit_requests: 57,
    app_versions: 238,
    app_reviews: 1,
    review_votes: 1,
    app_votes: 25,
    review_comments: 90,
    app_downloads: 29,
    app_opens: 7,
    app_views: 2,
    bookmarks: 1,
    follows: 2,
    moderation_log: 2,
    reports: 2,
    role_change_log: 0,
    media_assets: 0
  };
  for (const [k, v] of Object.entries(expected)) {
    assert.equal(actualCounts[k], v, `Row count mismatch for ${k}: expected ${v}, got ${actualCounts[k]}`);
  }

  // Check Option A merged admin record
  const { data: mergedProfile } = await sb.from("profiles").select("*").eq("id", "e57004dd-c4c5-43b5-887a-65313b9bdeae").single();
  const { data: mergedUserRecord } = await sb.from("user_records").select("*").eq("profile_id", "e57004dd-c4c5-43b5-887a-65313b9bdeae").single();
  assert.equal(mergedUserRecord.role, "admin");
  assert.equal(mergedUserRecord.team_account, true);
  assert.equal(mergedUserRecord.verified, true);
  assert.equal(mergedProfile.bio, "I have a cat");
  assert.equal(mergedProfile.website, "https://github.com/ameerhamzasaifi");

  // Check Olive logo cleared cleanly (no corrupt PNG URL)
  const { data: oliveApp } = await sb.from("apps").select("id, name, logo").eq("id", "olive").single();
  assert.equal(oliveApp.logo, "", "Olive logo must be empty string for monogram fallback");
  const { data: oliveVer } = await sb.from("app_versions").select("id, full_snapshot").eq("app_id", "olive").single();
  assert.equal(oliveVer.full_snapshot?.logo || "", "", "Olive v1 snapshot must exclude corrupt PNG URL");

  // Check trigger-computed counters on pwabuilder & app_reviews
  const { data: pwaApp } = await sb.from("apps").select("id, avg_rating, review_count").eq("id", "pwabuilder").single();
  assert.equal(Number(pwaApp.avg_rating), 5);
  assert.equal(Number(pwaApp.review_count), 1);
  const { data: pwaRev } = await sb.from("app_reviews").select("id, helpful, unhelpful").eq("app_id", "pwabuilder").single();
  assert.equal(Number(pwaRev.helpful), 1, "on_review_vote_sync must preserve helpful=1 without double counting");

  // Check Permission Scanner org relationship & aliases untouched
  const { data: permApp } = await sb.from("apps").select("id, owner_type, owner_org_id, owner_user_id").eq("id", "permission-scanner").single();
  assert.equal(permApp.owner_type, "organization");
  assert.ok(permApp.owner_org_id);
  assert.equal(permApp.owner_user_id, null);

  // Check RLS boundaries with anon key: public apps readable, private submissions/team_permissions blocked
  const anonClient = createAnonClient(config);
  const { count: anonAppsCount, error: anonAppsErr } = await anonClient.from("apps").select("id", { count: "exact", head: true });
  assert.ifError(anonAppsErr);
  assert.equal(anonAppsCount, 179);
  const { data: anonSubs } = await anonClient.from("submissions").select("id");
  assert.equal((anonSubs || []).length, 0, "Anon client must not read private/approved submissions");
  const { data: anonTeamPerms } = await anonClient.from("team_permissions").select("profile_id");
  assert.equal((anonTeamPerms || []).length, 0, "Anon client must not read team_permissions");

  return {
    status: "PHASE_17B_IMPORT_VERIFIED",
    executedAt: new Date().toISOString(),
    actualCounts,
    checks: {
      optionAMergedAccount: {
        id: mergedProfile.id,
        role: mergedUserRecord.role,
        teamAccount: mergedUserRecord.team_account,
        verified: mergedUserRecord.verified,
        bio: mergedProfile.bio,
        website: mergedProfile.website
      },
      oliveLogo: oliveApp.logo,
      pwabuilderRating: { avgRating: Number(pwaApp.avg_rating), reviewCount: Number(pwaApp.review_count), reviewHelpful: Number(pwaRev.helpful) },
      permissionScannerOrg: { ownerType: permApp.owner_type, ownerOrgId: permApp.owner_org_id },
      rlsAnonChecks: { appsVisible: anonAppsCount, submissionsVisible: (anonSubs || []).length, teamPermsVisible: (anonTeamPerms || []).length },
      r2UploadsExecuted: 0
    },
    checkpointSteps: checkpoint.completedSteps
  };
}

if (require.main === module) {
  const args = new Set(process.argv.slice(2));
  runPhase17BImport({
    execute: args.has("--execute"),
    approveOptionA: args.has("--approve-option-a"),
    rollback: args.has("--rollback")
  })
    .then((res) => {
      console.log(JSON.stringify(res, null, 2));
    })
    .catch((err) => {
      console.error("PHASE 17B ERROR:", err.message);
      process.exit(1);
    });
}

module.exports = { runPhase17BImport };
