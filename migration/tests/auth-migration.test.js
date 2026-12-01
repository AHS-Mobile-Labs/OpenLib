const test = require("node:test");
const assert = require("node:assert/strict");
const { validateAndPlanAuthMigration, maskEmail } = require("../auth-migration");

test("auth migration planner provisions verified Google users, quarantines unverified GitHub users, and preserves dual UID aliases", () => {
  const authUsers = [
    {
      localId: "google-admin-1",
      email: "admin@example.com",
      emailVerified: true,
      displayName: "Admin One",
      providerUserInfo: [{ providerId: "google.com", rawId: "111" }]
    },
    {
      localId: "google-recreated-2",
      email: "merged@example.com",
      emailVerified: true,
      displayName: "Merged User",
      providerUserInfo: [{ providerId: "google.com", rawId: "222" }]
    },
    {
      localId: "github-unverified-3",
      email: "gh@example.com",
      emailVerified: false,
      displayName: null,
      providerUserInfo: [{ providerId: "github.com", rawId: "333" }]
    }
  ];

  const userRecordsDocs = [
    { id: "google-admin-1", data: { role: "admin", verified: true, teamAccount: false } },
    { id: "google-recreated-2", data: { role: "user", verified: false, teamAccount: false } },
    { id: "old-deleted-admin-uid", data: { role: "admin", verified: true, teamAccount: true } },
    { id: "github-unverified-3", data: { role: "user", displayName: "Anonymous" } }
  ];

  const plan = validateAndPlanAuthMigration({
    authUsers,
    userRecordsDocs,
    mergeMap: { "old-deleted-admin-uid": "google-recreated-2" }
  });

  assert.equal(plan.validationErrors.length, 0);
  assert.equal(plan.accountsToProvision.length, 2);
  assert.equal(plan.quarantinedAccounts.length, 1);
  assert.equal(plan.quarantinedAccounts[0].firebaseUid, "github-unverified-3");
  assert.equal(plan.quarantinedAccounts[0].providerSubjectId, "333");

  // Two primary Google aliases + one historical_merged alias pointing to same UUID
  assert.equal(plan.aliasesToCreate.length, 3);
  const oldAlias = plan.aliasesToCreate.find((a) => a.firebase_uid === "old-deleted-admin-uid");
  const newAlias = plan.aliasesToCreate.find((a) => a.firebase_uid === "google-recreated-2");
  assert.equal(oldAlias.alias_type, "historical_merged");
  assert.equal(oldAlias.planned_supabase_uuid, newAlias.planned_supabase_uuid);
});

test("auth migration planner rejects duplicate provider subject IDs and skips existing Supabase users", () => {
  const plan = validateAndPlanAuthMigration({
    authUsers: [
      {
        localId: "g1",
        email: "one@example.com",
        emailVerified: true,
        providerUserInfo: [{ providerId: "google.com", rawId: "999" }]
      },
      {
        localId: "g2",
        email: "two@example.com",
        emailVerified: true,
        providerUserInfo: [{ providerId: "google.com", rawId: "999" }]
      }
    ],
    userRecordsDocs: [],
    existingSupabaseUsers: [{ id: "11111111-1111-1111-1111-111111111111", email: "one@example.com" }]
  });

  assert.equal(plan.skippedExisting.length, 1);
  assert.equal(plan.validationErrors.length, 1);
  assert.match(plan.validationErrors[0].error, /Duplicate provider subject/);
  assert.equal(maskEmail("javed@gmail.com"), "ja***@gmail.com");
});
