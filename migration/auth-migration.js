#!/usr/bin/env node
/**
 * OpenLib Phase 15A Authentication & Identity Migration Tool
 *
 * Dry-run by default. Never prints tokens, secrets, passwords, or raw hashes.
 * Live execution requires BOTH `--execute` and `--confirm-production-auth`
 * plus SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in environment variables.
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { HISTORICAL_UID_MERGE_MAP, uuidv5 } = require("./lib/uid-mapper");

const DEFAULT_BACKUP_ROOT = "/home/Linox/OpenLib-Migration-Backup";

function resolveSupabaseCredentials() {
  const refPath = path.resolve(__dirname, "../supabase/.temp/project-ref");
  const projectRef = fs.existsSync(refPath) ? fs.readFileSync(refPath, "utf8").trim() : null;
  const url = process.env.SUPABASE_URL || (projectRef ? `https://${projectRef}.supabase.co` : null);
  let serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || null;

  if (!serviceKey && projectRef) {
    // Retrieve service_role key strictly in memory via authenticated Supabase CLI; never print or write to disk
    const raw = execFileSync(
      "npx",
      ["--no-install", "supabase", "projects", "api-keys", `--remote=${projectRef}`, "--reveal", "--output", "json"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
    );
    const jsonMatch = raw.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      const keys = JSON.parse(jsonMatch[0]);
      serviceKey = keys.find((k) => k.name === "service_role" && k.type === "legacy")?.api_key || null;
    }
  }
  return { projectRef, url, serviceKey };
}

function maskEmail(email) {
  if (!email || !email.includes("@")) return "[none]";
  const [local, domain] = email.split("@");
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

function validateAndPlanAuthMigration({
  authUsers,
  userRecordsDocs,
  mergeMap = HISTORICAL_UID_MERGE_MAP,
  existingSupabaseUsers = [],
  existingAliases = []
}) {
  const existingByEmail = new Map(
    existingSupabaseUsers
      .filter((u) => u.email)
      .map((u) => [String(u.email).trim().toLowerCase(), u])
  );
  const existingAliasByUid = new Map(
    existingAliases.map((a) => [a.firebase_uid, a])
  );
  const userRecByUid = new Map(userRecordsDocs.map((d) => [d.id, d]));

  const plan = {
    generatedAt: new Date().toISOString(),
    auditedFirebaseAuthUsers: authUsers.length,
    auditedFirestoreUserRecords: userRecordsDocs.length,
    accountsToProvision: [],
    quarantinedAccounts: [],
    aliasesToCreate: [],
    skippedExisting: [],
    validationErrors: []
  };

  const seenEmails = new Set();
  const seenProviderSubjects = new Set();
  const uidToPlannedUuid = new Map();

  for (const u of authUsers) {
    const uid = u.localId;
    const providers = u.providerUserInfo || [];
    if (providers.length !== 1) {
      plan.validationErrors.push({ uid, error: `Expected 1 provider, found ${providers.length}` });
      continue;
    }

    const p = providers[0];
    const providerId = p.providerId;
    const rawId = p.rawId;
    const emailNorm = String(u.email || "").trim().toLowerCase();
    const providerKey = `${providerId}:${rawId}`;

    if (seenProviderSubjects.has(providerKey)) {
      plan.validationErrors.push({ uid, error: `Duplicate provider subject ${providerKey}` });
      continue;
    }
    seenProviderSubjects.add(providerKey);

    if (emailNorm) {
      if (seenEmails.has(emailNorm)) {
        plan.validationErrors.push({ uid, error: `Duplicate email across Auth users (${maskEmail(emailNorm)})` });
        continue;
      }
      seenEmails.add(emailNorm);
    }

    const rec = userRecByUid.get(uid)?.data || {};
    const existingAlias = existingAliasByUid.get(uid);
    const existingUser = emailNorm ? existingByEmail.get(emailNorm) : null;

    // Policy: NEVER auto-link or mark verified accounts with emailVerified === false
    if (providerId === "github.com" && u.emailVerified !== true) {
      plan.quarantinedAccounts.push({
        firebaseUid: uid,
        provider: "github.com",
        providerSubjectId: rawId,
        emailMasked: maskEmail(emailNorm),
        emailVerified: false,
        displayName: rec.displayName || u.displayName || "Anonymous",
        role: rec.role || "user",
        verifiedBadge: Boolean(rec.verified),
        reason: "GitHub account has emailVerified=false; cannot auto-link by email and Supabase Admin API cannot attach external GitHub identities without OAuth verification.",
        requiredAction: "User signs in via GitHub OAuth on Supabase; backend matches immutable GitHub provider_id (rawId) and activates profile + aliases."
      });
      continue;
    }

    if (providerId !== "google.com" || u.emailVerified !== true) {
      plan.quarantinedAccounts.push({
        firebaseUid: uid,
        provider: providerId,
        providerSubjectId: rawId,
        emailMasked: maskEmail(emailNorm),
        emailVerified: Boolean(u.emailVerified),
        reason: "Requires manual verification before provisioning."
      });
      continue;
    }

    const plannedUuid = existingAlias?.supabase_user_id
      || existingUser?.id
      || uuidv5(`openlib:firebase_uid:${uid}`);

    uidToPlannedUuid.set(uid, plannedUuid);

    if (existingUser) {
      plan.skippedExisting.push({
        firebaseUid: uid,
        supabaseUserId: existingUser.id,
        emailMasked: maskEmail(emailNorm),
        reason: "Already exists in Supabase Auth"
      });
    } else {
      plan.accountsToProvision.push({
        firebaseUid: uid,
        plannedSupabaseUuid: plannedUuid,
        provider: "google.com",
        providerSubjectId: rawId,
        email: u.email,
        emailMasked: maskEmail(emailNorm),
        emailVerified: true,
        displayName: rec.displayName || u.displayName || "Anonymous",
        photoUrl: rec.photoURL || u.photoUrl || "",
        bio: rec.bio || "",
        website: rec.website || "",
        linkedProviders: [providerId],
        role: rec.role || "user",
        verifiedBadge: Boolean(rec.verified),
        teamAccount: Boolean(rec.teamAccount),
        createdAt: rec.createdAt || (u.createdAt ? new Date(Number(u.createdAt)).toISOString() : null),
        lastLoginAt: rec.lastLoginAt || (u.lastSignedInAt ? new Date(Number(u.lastSignedInAt)).toISOString() : null)
      });
    }

    if (!existingAlias) {
      plan.aliasesToCreate.push({
        firebase_uid: uid,
        supabase_user_id_ref: uid,
        planned_supabase_uuid: plannedUuid,
        alias_type: "primary",
        metadata: {
          provider: providerId,
          providerSubjectId: rawId,
          emailVerified: true
        }
      });
    }
  }

  // Reconcile historical merged UIDs (e.g. N4089l5sHicftNJFoLyV7WpNjS32 -> Rrmi0YkDIiU4qJKafAhShcueORG2)
  for (const recDoc of userRecordsDocs) {
    const legacyUid = recDoc.id;
    const isAuthUser = authUsers.some((u) => u.localId === legacyUid);
    if (isAuthUser) continue;

    const targetPrimaryUid = mergeMap[legacyUid];
    if (!targetPrimaryUid || !uidToPlannedUuid.has(targetPrimaryUid)) {
      plan.validationErrors.push({
        uid: legacyUid,
        error: `Orphaned user_records doc has no valid target in mergeMap (${targetPrimaryUid || "none"})`
      });
      continue;
    }

    if (!existingAliasByUid.has(legacyUid)) {
      const rec = recDoc.data || {};
      plan.aliasesToCreate.push({
        firebase_uid: legacyUid,
        supabase_user_id_ref: targetPrimaryUid,
        planned_supabase_uuid: uidToPlannedUuid.get(targetPrimaryUid),
        alias_type: "historical_merged",
        metadata: {
          mergedIntoFirebaseUid: targetPrimaryUid,
          preservedRole: rec.role || "user",
          teamAccount: Boolean(rec.teamAccount),
          verifiedBadge: Boolean(rec.verified),
          notes: "Owner-approved preservation of historical UID as alias of active account UUID"
        }
      });
    }
  }

  return plan;
}

async function supabaseFetch(baseUrl, serviceKey, apiPath, options = {}) {
  const res = await fetch(`${baseUrl}${apiPath}`, {
    ...options,
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (_) {}
  if (!res.ok) {
    throw new Error(`Supabase API ${res.status} on ${apiPath}: ${json?.msg || json?.message || text}`);
  }
  return json;
}

async function executeLiveProvisioning(authUsers, userRecordsDocs) {
  const { projectRef, url, serviceKey } = resolveSupabaseCredentials();
  if (!url || !serviceKey) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or linked Supabase CLI) are required for --execute");
  }

  // Fetch current live users & aliases for idempotent planning & duplicate prevention
  const listRes = await supabaseFetch(url, serviceKey, "/auth/v1/admin/users?page=1&per_page=1000");
  const existingUsers = listRes?.users || [];
  const existingAliases = await supabaseFetch(url, serviceKey, "/rest/v1/firebase_uid_aliases?select=firebase_uid,supabase_user_id,alias_type");

  const plan = validateAndPlanAuthMigration({
    authUsers,
    userRecordsDocs,
    existingSupabaseUsers: existingUsers,
    existingAliases: Array.isArray(existingAliases) ? existingAliases : []
  });

  if (plan.validationErrors.length > 0) {
    throw new Error(`Refusing live execution due to ${plan.validationErrors.length} validation errors`);
  }

  const outcomes = {
    projectRef,
    createdUsers: [],
    skippedUsers: [...plan.skippedExisting],
    createdAliases: [],
    quarantinedGithubUsers: plan.quarantinedAccounts.length,
    failed: []
  };

  const resolvedUuidByUid = new Map();
  const existingByEmail = new Map(existingUsers.filter((u) => u.email).map((u) => [u.email.toLowerCase(), u]));
  for (const s of plan.skippedExisting) {
    resolvedUuidByUid.set(s.firebaseUid, s.supabaseUserId);
  }

  for (const acct of plan.accountsToProvision) {
    try {
      const found = existingByEmail.get(acct.email.toLowerCase());
      if (found) {
        resolvedUuidByUid.set(acct.firebaseUid, found.id);
        outcomes.skippedUsers.push({ firebaseUid: acct.firebaseUid, supabaseUserId: found.id, reason: "already_exists" });
        continue;
      }

      const created = await supabaseFetch(url, serviceKey, "/auth/v1/admin/users", {
        method: "POST",
        body: JSON.stringify({
          email: acct.email,
          email_confirm: true,
          user_metadata: {
            full_name: acct.displayName,
            avatar_url: acct.photoUrl
          },
          app_metadata: {
            firebase_uid: acct.firebaseUid,
            migrated_from: "firebase_auth",
            migrated_provider: acct.provider
          }
        })
      });

      const newId = created?.id || created?.user?.id;
      if (!newId) throw new Error("Admin createUser did not return user id");
      resolvedUuidByUid.set(acct.firebaseUid, newId);

      // Provision profiles + server-governed user_records (role kept server-side only)
      await supabaseFetch(url, serviceKey, "/rest/v1/profiles", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates" },
        body: JSON.stringify({
          id: newId,
          display_name: acct.displayName,
          email: acct.email,
          email_verified: true,
          photo_url: acct.photoUrl,
          bio: acct.bio || "",
          website: acct.website || "",
          created_at: acct.createdAt || new Date().toISOString()
        })
      });

      await supabaseFetch(url, serviceKey, "/rest/v1/user_records", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates" },
        body: JSON.stringify({
          profile_id: newId,
          legacy_firebase_uid: acct.firebaseUid,
          primary_provider: acct.provider,
          linked_providers: acct.linkedProviders,
          role: acct.role,
          verified: acct.verifiedBadge,
          team_account: acct.teamAccount,
          display_name: acct.displayName,
          photo_url: acct.photoUrl,
          bio: acct.bio || "",
          website: acct.website || "",
          last_login_at: acct.lastLoginAt,
          created_at: acct.createdAt || new Date().toISOString()
        })
      });

      outcomes.createdUsers.push({
        firebaseUid: acct.firebaseUid,
        supabaseUserId: newId,
        emailMasked: acct.emailMasked,
        role: acct.role,
        verified: acct.verifiedBadge,
        teamAccount: acct.teamAccount
      });
    } catch (err) {
      outcomes.failed.push({ firebaseUid: acct.firebaseUid, error: err.message });
    }
  }

  for (const alias of plan.aliasesToCreate) {
    const refAuthUser = authUsers.find((u) => u.localId === alias.supabase_user_id_ref);
    const targetUuid = resolvedUuidByUid.get(alias.supabase_user_id_ref)
      || (refAuthUser?.email ? existingByEmail.get(refAuthUser.email.toLowerCase())?.id : null);

    if (!targetUuid) {
      outcomes.failed.push({ firebaseUid: alias.firebase_uid, error: "Target Supabase user UUID not resolved" });
      continue;
    }

    try {
      await supabaseFetch(url, serviceKey, "/rest/v1/firebase_uid_aliases", {
        method: "POST",
        headers: { Prefer: "resolution=ignore-duplicates" },
        body: JSON.stringify({
          firebase_uid: alias.firebase_uid,
          supabase_user_id: targetUuid,
          alias_type: alias.alias_type,
          metadata: alias.metadata
        })
      });
      outcomes.createdAliases.push({ firebaseUid: alias.firebase_uid, supabaseUserId: targetUuid, aliasType: alias.alias_type });
    } catch (err) {
      outcomes.failed.push({ firebaseUid: alias.firebase_uid, error: err.message });
    }
  }

  return outcomes;
}

async function main() {
  const args = process.argv.slice(2);
  const execute = args.includes("--execute");
  const confirmed = args.includes("--confirm-production-auth");
  const backupRoot = DEFAULT_BACKUP_ROOT;

  const authJson = JSON.parse(
    fs.readFileSync(path.join(backupRoot, "authentication", "authentication-users.json"), "utf8")
  );
  const userRecordsDocs = JSON.parse(
    fs.readFileSync(path.join(backupRoot, "firestore", "json-export", "user_records.json"), "utf8")
  );

  const plan = validateAndPlanAuthMigration({
    authUsers: authJson.users || [],
    userRecordsDocs
  });

  // Never serialize raw emails in the report artifact
  const safeReport = {
    mode: execute ? "EXECUTE" : "DRY_RUN",
    generatedAt: plan.generatedAt,
    auditedFirebaseAuthUsers: plan.auditedFirebaseAuthUsers,
    auditedFirestoreUserRecords: plan.auditedFirestoreUserRecords,
    accountsReadyForAutoProvisioning: plan.accountsToProvision.map(({ email, ...rest }) => rest),
    quarantinedAccountsRequiringUserInteraction: plan.quarantinedAccounts,
    aliasesToCreate: plan.aliasesToCreate,
    skippedExisting: plan.skippedExisting,
    validationErrors: plan.validationErrors
  };

  const outPath = path.join(backupRoot, "etl-dry-run", "auth-migration-plan.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(safeReport, null, 2));

  if (execute) {
    if (!confirmed) {
      throw new Error("Refusing --execute without --confirm-production-auth flag");
    }
    const outcomes = await executeLiveProvisioning(authJson.users || [], userRecordsDocs);
    const execPath = path.join(backupRoot, "etl-dry-run", "auth-migration-execution.json");
    fs.writeFileSync(execPath, JSON.stringify(outcomes, null, 2));
    console.log(JSON.stringify({ mode: "EXECUTE", outcomes }, null, 2));
    if (outcomes.failed.length > 0) process.exitCode = 1;
    return;
  }

  console.log(JSON.stringify(safeReport, null, 2));
  if (plan.validationErrors.length > 0) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Auth migration error:", err.message);
    process.exit(1);
  });
}

module.exports = {
  maskEmail,
  validateAndPlanAuthMigration
};
