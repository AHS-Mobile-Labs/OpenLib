const crypto = require("crypto");

// Deterministic RFC-4122 UUIDv5 namespace for dry-run / staging identity mapping
const OPENLIB_DRYRUN_NAMESPACE = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

function uuidToBytes(uuid) {
  const hex = uuid.replace(/-/g, "");
  return Buffer.from(hex, "hex");
}

function bytesToUuid(buf) {
  const hex = buf.toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32)
  ].join("-");
}

function uuidv5(name, namespace = OPENLIB_DRYRUN_NAMESPACE) {
  const nsBytes = uuidToBytes(namespace);
  // UUIDv5 specifies SHA-1 for stable identifier mapping. These UUIDs are
  // database keys, never passwords, signatures, or authorization tokens.
  // Changing the hash would change every existing Firebase-to-Supabase mapping.
  const hash = crypto.createHash("sha1").update(Buffer.concat([nsBytes, Buffer.from(name, "utf8")])).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50; // version 5
  hash[8] = (hash[8] & 0x3f) | 0x80; // variant RFC 4122
  return bytesToUuid(hash.subarray(0, 16));
}

/**
 * Known historical UID alias pairs documented during Firebase audit:
 * Old deleted/recreated admin UID -> Active Auth UID (same email: dev.ameerhamzasaifi@gmail.com)
 */
const HISTORICAL_UID_MERGE_MAP = {
  N4089l5sHicftNJFoLyV7WpNjS32: "Rrmi0YkDIiU4qJKafAhShcueORG2"
};

/**
 * Builds deterministic dry-run UUID mappings and firebase_uid_aliases records
 * without touching Supabase Auth.
 */
function buildDryRunIdentityPlan(authUsers, userRecords, options = {}) {
  const mergeMap = options.mergeMap || HISTORICAL_UID_MERGE_MAP;
  const authByUid = new Map(authUsers.map((u) => [u.localId, u]));
  const uidToSupabaseUuid = new Map();
  const aliases = [];

  for (const authUser of authUsers) {
    const supabaseUuid = uuidv5(`openlib:firebase_uid:${authUser.localId}`);
    uidToSupabaseUuid.set(authUser.localId, supabaseUuid);
    aliases.push({
      id: uuidv5(`openlib:alias:${authUser.localId}`),
      firebase_uid: authUser.localId,
      supabase_user_id: supabaseUuid,
      alias_type: "primary",
      created_at: authUser.createdAt ? new Date(Number(authUser.createdAt)).toISOString() : new Date().toISOString(),
      metadata: {
        providers: (authUser.providerUserInfo || []).map((p) => p.providerId),
        emailVerified: Boolean(authUser.emailVerified),
        dryRunDeterministicUuid: true
      }
    });
  }

  const discrepancies = [];
  for (const rec of userRecords) {
    const legacyUid = rec.id;
    if (authByUid.has(legacyUid)) continue;

    const targetPrimaryUid = mergeMap[legacyUid];
    if (targetPrimaryUid && uidToSupabaseUuid.has(targetPrimaryUid)) {
      const targetUuid = uidToSupabaseUuid.get(targetPrimaryUid);
      uidToSupabaseUuid.set(legacyUid, targetUuid);
      aliases.push({
        id: uuidv5(`openlib:alias:${legacyUid}`),
        firebase_uid: legacyUid,
        supabase_user_id: targetUuid,
        alias_type: "historical_merged",
        created_at: rec.data.createdAt || new Date().toISOString(),
        metadata: {
          mergedIntoFirebaseUid: targetPrimaryUid,
          preservedRole: rec.data.role || "user",
          teamAccount: Boolean(rec.data.teamAccount),
          verified: Boolean(rec.data.verified),
          reason: "Deleted/recreated Firebase Auth account for same email; historical authorship preserved",
          dryRunDeterministicUuid: true
        }
      });
      discrepancies.push({
        type: "USER_RECORD_MISSING_IN_AUTH",
        legacyUid,
        resolvedToUid: targetPrimaryUid,
        resolvedToUuid: targetUuid,
        resolution: "historical_merged_alias"
      });
    } else {
      discrepancies.push({
        type: "UNMAPPED_USER_RECORD",
        legacyUid,
        resolution: "BLOCKER_NEEDS_MANUAL_REVIEW"
      });
    }
  }

  return {
    uidToSupabaseUuid,
    aliases,
    discrepancies
  };
}

module.exports = {
  uuidv5,
  HISTORICAL_UID_MERGE_MAP,
  buildDryRunIdentityPlan
};
