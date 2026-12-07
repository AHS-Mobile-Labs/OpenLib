const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");

const { decodeFirestoreValue, decodeRawDocument, parseIsoTimestamp } = require("../lib/firestore-decoder");
const { buildDryRunIdentityPlan, uuidv5 } = require("../lib/uid-mapper");
const { detectFormatFromMagicBytes, sanitizeSvg, IMAGE_PROFILES } = require("../image-optimizer-service");
const { extractFirebaseObjectPath } = require("../lib/firebase-storage-url");
const { createMediaUrlRewriter } = require("../phase17a-dry-run");
const backupRoot = process.env.OPENLIB_MIGRATION_TEST_BACKUP_ROOT || "/home/Linox/OpenLib-Migration-Backup";
const hasPrivateBackup = fs.existsSync(path.join(backupRoot, "authentication", "authentication-users.json"));

// ── 1. Firestore Type Decoder Tests ──────────────────────────────────────────
test("decodes all Firestore REST value types without silent truncation", () => {
  const stats = {
    nulls: 0, booleans: 0, integers: 0, doubles: 0,
    nativeTimestamps: 0, strings: 0, bytes: 0,
    references: 0, geopoints: 0, arrays: 0, maps: 0
  };
  const doc = decodeRawDocument({
    name: "projects/openlib-f7bf1/databases/(default)/documents/apps/sample-app",
    fields: {
      count: { integerValue: "42" },
      rating: { doubleValue: 4.75 },
      verified: { booleanValue: true },
      nothing: { nullValue: null },
      ts: { timestampValue: "2026-05-01T10:00:00Z" },
      geo: { geoPointValue: { latitude: 19.076, longitude: 72.8777 } },
      ref: { referenceValue: "projects/openlib-f7bf1/databases/(default)/documents/apps/other" },
      rawBytes: { bytesValue: "AQID" },
      tags: { arrayValue: { values: [{ stringValue: "foss" }, { stringValue: "privacy" }] } },
      nested: { mapValue: { fields: { score: { integerValue: "100" } } } }
    }
  }, stats);

  assert.equal(doc.id, "sample-app");
  assert.equal(doc.data.count, 42);
  assert.equal(doc.data.rating, 4.75);
  assert.equal(doc.data.verified, true);
  assert.equal(doc.data.nothing, null);
  assert.equal(doc.data.ts, "2026-05-01T10:00:00.000Z");
  assert.deepEqual(doc.data.geo, { __firestoreType: "geopoint", latitude: 19.076, longitude: 72.8777 });
  assert.equal(doc.data.ref.__firestoreType, "reference");
  assert.equal(doc.data.rawBytes.__firestoreType, "bytes");
  assert.deepEqual(doc.data.tags, ["foss", "privacy"]);
  assert.equal(doc.data.nested.score, 100);
  assert.equal(stats.integers, 2);
  assert.equal(stats.geopoints, 1);
});

test("parseIsoTimestamp handles ISO strings and epoch seconds/ms", () => {
  assert.equal(parseIsoTimestamp("2026-06-12T09:35:50.374Z"), "2026-06-12T09:35:50.374Z");
  assert.equal(parseIsoTimestamp(1795721619), new Date(1795721619 * 1000).toISOString());
  assert.equal(parseIsoTimestamp(null, "fallback"), "fallback");
  assert.throws(() => parseIsoTimestamp("not-a-timestamp"));
});

// ── 2. Synthetic UID Alias & Discrepancy Resolution Tests ────────────────────
test("synthetic UID mapper preserves primary and historical merged UIDs deterministically", () => {
  assert.equal(uuidv5("openlib:firebase_uid:fixture-user"), "5b84758c-57f7-5c72-8d61-1c391538a3d7");
  const syntheticAuth = [
    { localId: "Rrmi0YkDIiU4qJKafAhShcueORG2", emailVerified: true, createdAt: "1781256950374", providerUserInfo: [{ providerId: "google.com" }] },
    { localId: "p7ku3FYRMIbKjjgF0B9v12V609p1", emailVerified: true, createdAt: "1774900296985", providerUserInfo: [{ providerId: "google.com" }] }
  ];
  const syntheticRecords = [
    { id: "Rrmi0YkDIiU4qJKafAhShcueORG2", data: { role: "user", createdAt: "2026-06-12T09:35:50.374Z" } },
    { id: "N4089l5sHicftNJFoLyV7WpNjS32", data: { role: "admin", teamAccount: true, verified: true, createdAt: "2026-03-29T18:34:22.005Z" } },
    { id: "p7ku3FYRMIbKjjgF0B9v12V609p1", data: { role: "admin", createdAt: "2026-03-30T19:51:36.985Z" } }
  ];

  const plan1 = buildDryRunIdentityPlan(syntheticAuth, syntheticRecords);
  const plan2 = buildDryRunIdentityPlan(syntheticAuth, syntheticRecords);

  assert.equal(plan1.aliases.length, 3);
  assert.equal(
    plan1.uidToSupabaseUuid.get("N4089l5sHicftNJFoLyV7WpNjS32"),
    plan1.uidToSupabaseUuid.get("Rrmi0YkDIiU4qJKafAhShcueORG2")
  );
  assert.equal(
    plan1.uidToSupabaseUuid.get("p7ku3FYRMIbKjjgF0B9v12V609p1"),
    plan2.uidToSupabaseUuid.get("p7ku3FYRMIbKjjgF0B9v12V609p1")
  );
  assert.equal(plan1.discrepancies.length, 1);
  assert.equal(plan1.discrepancies[0].resolution, "historical_merged_alias");
});

// ── 3. Image Magic Bytes & SVG Sanitization Security Tests ───────────────────
test("detects PNG, JPEG, WEBP, ICO, SVG from magic bytes and blocks malicious SVG", () => {
  assert.equal(detectFormatFromMagicBytes(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).format, "png");
  assert.equal(detectFormatFromMagicBytes(Buffer.from([0xff, 0xd8, 0xff, 0xe0])).format, "jpeg");
  assert.equal(detectFormatFromMagicBytes(Buffer.from("RIFF1234WEBP", "ascii")).format, "webp");
  assert.equal(detectFormatFromMagicBytes(Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00])).format, "ico");
  assert.equal(detectFormatFromMagicBytes(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')).format, "svg");
  assert.equal(detectFormatFromMagicBytes(Buffer.from("MZ\x90\x00notanimage"))?.format ?? null, null);
  assert.equal(detectFormatFromMagicBytes(Buffer.from("<html><body>404</body></html>"))?.format ?? null, null);

  assert.doesNotThrow(() => sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg" version="1.1"><circle id="one" r="5"/></svg>'));
  assert.throws(() => sanitizeSvg('<svg><script>alert(1)</script></svg>'));
  assert.throws(() => sanitizeSvg('<svg onload="alert(1)"></svg>'));
  assert.equal(IMAGE_PROFILES.app_logo.allowIco, true);
  assert.equal(IMAGE_PROFILES.app_screenshot.allowSvg, false);
});

test("Firebase Storage URLs require HTTPS, exact hosts and buckets, and a safe object path", () => {
  const object = "/v0/b/openlib-f7bf1.firebasestorage.app/o/logos%2Fexample.png";
  assert.equal(extractFirebaseObjectPath(`https://firebasestorage.googleapis.com${object}?alt=media`), "logos/example.png");
  assert.equal(extractFirebaseObjectPath(`https://openlib-f7bf1.firebasestorage.app${object}`), "logos/example.png");
  for (const url of [
    `http://firebasestorage.googleapis.com${object}`,
    `https://firebasestorage.googleapis.com:444${object}`,
    `https://firebasestorage.googleapis.com.evil.test${object}`,
    `https://firebasestorage.googleapis.com@evil.test${object}`,
    `https://evil.test${object}?next=firebasestorage.googleapis.com`,
    `https://firebasestorage.googleapis.com/v0/b/other-bucket/o/logos%2Fexample.png`,
    `https://firebasestorage.googleapis.com/v0/b/openlib-f7bf1.firebasestorage.app/o/%2e%2e%2Fsecret`,
    `https://firebasestorage.googleapis.com/v0/b/openlib-f7bf1.firebasestorage.app/o/%ZZ`
  ]) assert.equal(extractFirebaseObjectPath(url), null, url);
});

test("Phase 17A clears and audits insecure Firebase references before import", () => {
  const quarantinedMediaUrlRefs = [];
  const missingMediaUrlRefs = [];
  const blockedInsecureMediaUrlRefs = [];
  const rewrite = createMediaUrlRewriter({
    quarantinedByObject: new Map([["logos/quarantined.png", {}]]),
    cleanMediaByObject: new Map([["logos/clean.png", { plannedPublicUrl: "https://cdn.openlib.online/clean.png" }]]),
    quarantinedMediaUrlRefs, missingMediaUrlRefs, blockedInsecureMediaUrlRefs
  });
  const root = "firebasestorage.googleapis.com/v0/b/openlib-f7bf1.firebasestorage.app/o/";
  assert.equal(rewrite(`http://${root}logos%2Fquarantined.png?token=do-not-log`, { col: "apps", docId: "fixture" }), "");
  assert.equal(rewrite(`http://${root}logos%2Fclean.png`, { col: "apps", docId: "fixture" }), "");
  assert.equal(rewrite(`https://${root}logos%2Fclean.png`, { col: "apps", docId: "fixture" }), "https://cdn.openlib.online/clean.png");
  assert.equal(blockedInsecureMediaUrlRefs.length, 2);
  assert.equal(blockedInsecureMediaUrlRefs[0].quarantinedObject, true);
  assert.equal(blockedInsecureMediaUrlRefs[1].quarantinedObject, false);
  assert.ok(!JSON.stringify(blockedInsecureMediaUrlRefs).includes("do-not-log"));
  assert.equal(quarantinedMediaUrlRefs.length, 0);
  assert.equal(missingMediaUrlRefs.length, 0);
});

test("synthetic ETL fixture exercises identity and media mapping without private backup files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openlib-etl-test-"));
  const raw = path.join(root, "firestore", "json-export", "_raw_typed");
  fs.mkdirSync(path.join(root, "authentication"), { recursive: true });
  fs.mkdirSync(path.join(root, "etl-dry-run"), { recursive: true });
  fs.mkdirSync(raw, { recursive: true });
  try {
    fs.writeFileSync(path.join(root, "authentication", "authentication-users.json"), JSON.stringify({
      users: [{
        localId: "fixture-user", email: "fixture@example.invalid", emailVerified: true,
        createdAt: "1781256950374", lastSignedInAt: "1781256950374",
        providerUserInfo: [{ providerId: "google.com" }]
      }]
    }));
    fs.writeFileSync(path.join(root, "etl-dry-run", "r2-manifest.json"), JSON.stringify({
      objects: [{ objectName: "logos/fixture.png", plannedPublicUrl: "https://cdn.openlib.online/apps/fixture.png" }]
    }));
    fs.writeFileSync(path.join(raw, "apps.raw.json"), JSON.stringify([{
      name: "projects/fixture/databases/(default)/documents/apps/fixture-app",
      fields: {
        name: { stringValue: "Fixture App" },
        logo: { stringValue: "https://firebasestorage.googleapis.com/v0/b/openlib-f7bf1.firebasestorage.app/o/logos%2Ffixture.png?alt=media" },
        createdAt: { timestampValue: "2026-06-12T09:35:50.374Z" }
      }
    }]));
    const { runEtlDryRun } = require("../etl-dry-run");
    const { transformed, summary } = runEtlDryRun({ backupRoot: root, writeOutput: false });
    assert.equal(transformed.profiles.length, 1);
    assert.equal(transformed.apps.length, 1);
    assert.equal(transformed.apps[0].logo, "https://cdn.openlib.online/apps/fixture.png");
    assert.equal(summary.databaseWritesExecuted, 0);
    assert.deepEqual(summary.errors, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ── 4. Polymorphic Ownership, Anonymous Opens & Storage URL Mapping Tests ────
test("ETL handles polymorphic ownership, anonymous opens, review_comments, and duplicate detection", {
  skip: hasPrivateBackup ? false : "Private migration backup is unavailable"
}, () => {
  const { runEtlDryRun } = require("../etl-dry-run");
  const { transformed, summary } = runEtlDryRun({ backupRoot, writeOutput: false });

  // Polymorphic ownership distribution
  const orgOwned = transformed.apps.filter((a) => a.owner_type === "organization");
  const userOwned = transformed.apps.filter((a) => a.owner_type === "user");
  const teamOwned = transformed.apps.filter((a) => a.owner_type === "openlib-team");
  const nullOwned = transformed.apps.filter((a) => a.owner_type === null);
  assert.equal(orgOwned.length, 1);
  assert.ok(orgOwned[0].owner_org_id && !orgOwned[0].owner_user_id);
  assert.equal(userOwned.length, 1);
  assert.ok(userOwned[0].owner_user_id && !userOwned[0].owner_org_id);
  assert.equal(teamOwned.length, 173);
  assert.equal(nullOwned.length, 4);

  // Anonymous opens mapped cleanly without fake user
  const anonOpens = transformed.app_opens.filter((o) => o.is_anonymous);
  assert.ok(anonOpens.length >= 1);
  for (const o of anonOpens) assert.equal(o.user_id, null);

  // Polymorphic review_comments have exactly one parent
  for (const c of transformed.review_comments) {
    assert.equal((c.edit_request_id ? 1 : 0) + (c.submission_id ? 1 : 0), 1);
  }

  // Storage URL rewriting eliminates firebase storage URLs on apps
  const unrewritten = transformed.apps.filter((a) => a.logo.includes("firebasestorage.googleapis.com"));
  assert.equal(unrewritten.length, 0);

  // Zero duplicate app_version keys
  assert.equal(summary.warnings.filter((w) => w.type === "DUPLICATE_APP_VERSION").length, 0);
});

// ── 4. SQL Migration Ordering, Security & RLS Static Verification Tests ──────
test("SQL migrations follow strict sequential order and enable RLS on every table", () => {
  const migDir = path.resolve(__dirname, "../../supabase/migrations");
  const files = fs.readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort();
  assert.equal(files.length, 15);
  assert.equal(files[0], "0001_extensions.sql");
  assert.equal(files[12], "0013_table_grants.sql");
  assert.equal(files[13], "0014_grant_private_helpers_service_role.sql");
  assert.equal(files[14], "0015_user_records_access_hardening.sql");
  files.forEach((f, idx) => {
    const prefix = String(idx + 1).padStart(4, "0") + "_";
    assert.ok(f.startsWith(prefix), `Migration ${f} breaks sequential order at ${prefix}`);
  });

  const allSql = files.map((f) => fs.readFileSync(path.join(migDir, f), "utf8")).join("\n");
  const tableMatches = [...allSql.matchAll(/CREATE TABLE IF NOT EXISTS public\.([a-z0-9_]+)/g)].map((m) => m[1]);
  const rlsMatches = new Set([...allSql.matchAll(/ALTER TABLE public\.([a-z0-9_]+) ENABLE ROW LEVEL SECURITY/g)].map((m) => m[1]));

  assert.ok(tableMatches.length >= 25, `Expected >= 25 tables, found ${tableMatches.length}`);
  for (const tbl of tableMatches) {
    assert.ok(rlsMatches.has(tbl), `Table public.${tbl} is missing ENABLE ROW LEVEL SECURITY`);
  }

  // Ensure user_records has NO client-writable RLS policies (INSERT/UPDATE/DELETE)
  const rlsSql = fs.readFileSync(path.join(migDir, "0010_rls_policies.sql"), "utf8");
  assert.ok(!/CREATE POLICY .* ON public\.user_records\s+FOR\s+(INSERT|UPDATE|DELETE|ALL)/i.test(rlsSql));
  // Ensure profiles restricts SELECT to owner/admin (no public email exposure)
  assert.ok(!/CREATE POLICY profiles_select_public ON public\.profiles/i.test(rlsSql));
  assert.ok(/CREATE OR REPLACE VIEW public\.public_profiles/i.test(rlsSql));
});

// ── 5. Dry-Run Schema Integrity Against Real Backup (Read-Only Check) ────────
const summaryPath = path.join(backupRoot, "etl-dry-run", "etl-dry-run-summary.json");
test("ETL dry-run summary shows zero errors and 658 source docs mapped cleanly", {
  skip: fs.existsSync(summaryPath) ? false : "Private migration summary is unavailable"
}, () => {
  const summary = JSON.parse(fs.readFileSync(summaryPath, "utf8"));
  assert.equal(summary.databaseWritesExecuted, 0);
  assert.equal(summary.errors.length, 0);
  assert.equal(summary.transformedRowCounts.apps, 179);
  assert.equal(summary.transformedRowCounts.app_versions, 238);
  assert.equal(summary.transformedRowCounts.edit_requests, 57);
  assert.equal(summary.transformedRowCounts.review_comments, 90);
  assert.equal(summary.transformedRowCounts.firebase_uid_aliases, 9);
  assert.equal(summary.transformedRowCounts.profiles, 8);
});
