#!/usr/bin/env node
/**
 * OpenLib Phase 17C: Controlled Production Media Migration to Cloudflare R2
 *
 * - Migrates exact 355 validated clean assets from /home/Linox/OpenLib-Migration-Backup/storage
 *   into Cloudflare R2 bucket `openlib-media` using deterministic keys and the production Sharp pipeline.
 * - Excludes quarantined corrupt file `logos/olive_1793646531586.png` and preserves Olive's monogram fallback.
 * - Upserts `public.media_assets` (`processing_status = 'migrated'`) and rewrites DB media URLs
 *   across `apps`, `submissions`, `edit_requests`, and `app_versions` to `/api/media/file/...`.
 * - Uses resumable checkpoints + HEAD verification of every uploaded R2 object.
 * - Never touches Firebase originals, DNS, or hosting configuration.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const assert = require("node:assert/strict");
const { S3Client, ListObjectsV2Command } = require("@aws-sdk/client-s3");
const { decodeRawDocument } = require("./lib/firestore-decoder");
const { loadDotEnvFile, loadConfig } = require("../server/config");
const { createServiceClient } = require("../server/supabase");
const { createAuthService } = require("../server/auth-service");
const {
  createMediaService,
  createR2Adapter,
  buildPublicAssetUrl,
  collectAllVariantKeys
} = require("../server/media-service");

const BACKUP_ROOT = "/home/Linox/OpenLib-Migration-Backup";
const STORAGE_ROOT = path.join(BACKUP_ROOT, "storage");
const RAW_DIR = path.join(BACKUP_ROOT, "firestore", "json-export", "_raw_typed");
const QUARANTINE_PATH = path.resolve(__dirname, "quarantined-media.json");
const R2_OLD_MANIFEST_PATH = path.join(BACKUP_ROOT, "etl-dry-run", "r2-manifest.json");
const CHECKPOINT_PATH = path.join(BACKUP_ROOT, "etl-dry-run", "phase17c-media-checkpoint.json");
const URL_MAP_PATH = path.join(BACKUP_ROOT, "etl-dry-run", "phase17c-media-url-map.json");
const DEFAULT_ADMIN_UUID = "0afd76cd-547d-4344-b0a4-a4e38429aa03";

function walkStorageFiles(dir, base = dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkStorageFiles(full, base, out);
    else {
      const rel = path.relative(base, full);
      if (rel !== "manifest.json") out.push({ rel, abs: full });
    }
  }
  return out;
}

function extractFirebaseObjectPath(url) {
  if (!url || typeof url !== "string") return null;
  if (!url.includes("firebasestorage.googleapis.com") && !url.includes("openlib-f7bf1.firebasestorage.app")) {
    return null;
  }
  const m = url.match(/\/o\/([^?]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

function buildSourceMetadataLookup(liveApps) {
  const readCol = (col) =>
    JSON.parse(fs.readFileSync(path.join(RAW_DIR, `${col}.raw.json`), "utf8")).map((d) => decodeRawDocument(d));

  const oldManifest = JSON.parse(fs.readFileSync(R2_OLD_MANIFEST_PATH, "utf8"));
  const oldCdnToObject = new Map();
  const objectToOldCdn = new Map();
  const objectToContentType = new Map();
  for (const obj of oldManifest.objects || []) {
    if (obj.plannedPublicUrl) {
      oldCdnToObject.set(obj.plannedPublicUrl, obj.objectName);
      objectToOldCdn.set(obj.objectName, obj.plannedPublicUrl);
    }
    if (obj.contentType) objectToContentType.set(obj.objectName, obj.contentType);
  }

  const objectToLegacyUrl = new Map();
  const objectToAppId = new Map();
  const appIds = new Set(liveApps.map((a) => a.id));

  // Map active live apps (currently holding https://cdn.openlib.online/apps/...)
  for (const a of liveApps) {
    if (a.logo && oldCdnToObject.has(a.logo)) {
      objectToAppId.set(oldCdnToObject.get(a.logo), a.id);
    }
    for (const s of a.screenshots || []) {
      if (oldCdnToObject.has(s)) objectToAppId.set(oldCdnToObject.get(s), a.id);
    }
  }

  // Extract original Firebase Storage URLs from raw Firestore collections
  const scanUrl = (url, hintAppId = null) => {
    const objPath = extractFirebaseObjectPath(url);
    if (!objPath) return;
    if (!objectToLegacyUrl.has(objPath)) objectToLegacyUrl.set(objPath, url);
    if (hintAppId && appIds.has(hintAppId) && !objectToAppId.has(objPath)) {
      objectToAppId.set(objPath, hintAppId);
    }
  };
  const deepScan = (val, hintAppId = null) => {
    if (typeof val === "string") scanUrl(val, hintAppId);
    else if (Array.isArray(val)) val.forEach((v) => deepScan(v, hintAppId));
    else if (val && typeof val === "object") Object.values(val).forEach((v) => deepScan(v, hintAppId));
  };

  for (const a of readCol("apps")) {
    scanUrl(a.data.logo, a.id);
    (a.data.screenshots || []).forEach((s) => scanUrl(s, a.id));
  }
  for (const s of readCol("submissions")) {
    scanUrl(s.data.logo, null);
    (s.data.screenshots || []).forEach((sc) => scanUrl(sc, null));
  }
  for (const v of readCol("app_versions")) {
    deepScan(v.data, v.data.appId);
  }
  for (const er of readCol("edit_requests")) {
    deepScan(er.data, er.data.appId);
  }

  // Filename fallback match (e.g., logos/aegis-authenticator_1793638924672.png -> aegis-authenticator)
  const sortedIdsDesc = [...appIds].sort((a, b) => b.length - a.length);
  const resolveAppIdForObject = (objName) => {
    if (objectToAppId.has(objName)) return objectToAppId.get(objName);
    const base = path.basename(objName).replace(/_\d+(?:_\d+)?\.[^.]+$/, "");
    if (appIds.has(base)) return base;
    for (const id of sortedIdsDesc) {
      if (base.startsWith(`${id}_`) || base === id) return id;
    }
    return null;
  };

  return { oldCdnToObject, objectToOldCdn, objectToLegacyUrl, objectToContentType, resolveAppIdForObject };
}

function rewriteAnyMediaUrl(val, objToNewUrl, oldCdnToObject, quarantineSet) {
  if (typeof val !== "string" || !val) return val;
  let objName = null;
  if (oldCdnToObject.has(val)) {
    objName = oldCdnToObject.get(val);
  } else {
    objName = extractFirebaseObjectPath(val);
  }
  if (!objName) return val;
  if (quarantineSet.has(objName)) return "";
  return objToNewUrl.get(objName) || val;
}

function deepRewriteJson(val, objToNewUrl, oldCdnToObject, quarantineSet) {
  if (typeof val === "string") return rewriteAnyMediaUrl(val, objToNewUrl, oldCdnToObject, quarantineSet);
  if (Array.isArray(val)) return val.map((v) => deepRewriteJson(v, objToNewUrl, oldCdnToObject, quarantineSet));
  if (val && typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = deepRewriteJson(v, objToNewUrl, oldCdnToObject, quarantineSet);
    }
    return out;
  }
  return val;
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function next() {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => next()));
  return results;
}

async function runPhase17CMigration() {
  const envMap = {};
  loadDotEnvFile(path.resolve(__dirname, "..", ".env"), envMap);
  const config = loadConfig(envMap);
  const sb = createServiceClient(config);
  const r2 = createR2Adapter(config);
  const authService = createAuthService();
  const mediaService = createMediaService({ authService });

  const quarantine = JSON.parse(fs.readFileSync(QUARANTINE_PATH, "utf8"));
  const quarantineSet = new Set((quarantine.items || []).map((i) => i.objectName));

  const { data: liveApps, error: appsErr } = await sb.from("apps").select("id, logo, screenshots, owner_user_id");
  if (appsErr) throw appsErr;
  assert.equal(liveApps.length, 179, "Expected 179 apps imported from Phase 17B");
  const appOwnerById = new Map(liveApps.map((a) => [a.id, a.owner_user_id || DEFAULT_ADMIN_UUID]));

  const allStorageFiles = walkStorageFiles(STORAGE_ROOT).sort((a, b) => a.rel.localeCompare(b.rel));
  assert.equal(allStorageFiles.length, 356, `Expected 356 storage backup files, got ${allStorageFiles.length}`);

  const cleanFiles = allStorageFiles.filter((f) => !quarantineSet.has(f.rel));
  const quarantinedFiles = allStorageFiles.filter((f) => quarantineSet.has(f.rel));
  assert.equal(cleanFiles.length, 355, `Expected 355 clean assets, got ${cleanFiles.length}`);
  assert.equal(quarantinedFiles.length, 1, `Expected 1 quarantined asset, got ${quarantinedFiles.length}`);

  const {
    oldCdnToObject,
    objectToOldCdn,
    objectToLegacyUrl,
    objectToContentType,
    resolveAppIdForObject
  } = buildSourceMetadataLookup(liveApps);

  // Load resumable checkpoint & existing DB rows
  const { data: existingMediaRows, error: exMediaErr } = await sb.from("media_assets").select("*");
  if (exMediaErr) throw exMediaErr;
  const existingByLegacyPath = new Map(
    (existingMediaRows || []).filter((r) => r.legacy_firebase_path).map((r) => [r.legacy_firebase_path, r])
  );

  const checkpoint = fs.existsSync(CHECKPOINT_PATH)
    ? JSON.parse(fs.readFileSync(CHECKPOINT_PATH, "utf8"))
    : { startedAt: new Date().toISOString(), completed: {}, totalProcessed: 0 };

  let flushTimer = null;
  const saveCheckpoint = () => {
    checkpoint.totalProcessed = Object.keys(checkpoint.completed).length;
    checkpoint.lastUpdatedAt = new Date().toISOString();
    fs.writeFileSync(CHECKPOINT_PATH, JSON.stringify(checkpoint, null, 2));
  };

  let uploadedNowCount = 0;
  let resumedSkipCount = 0;
  let totalOriginalBytes = 0;
  let totalPrimaryOptimizedBytes = 0;
  let totalAllVariantsBytes = 0;
  const formatBreakdown = { avif: 0, svg: 0, ico: 0 };
  const verifiedObjectKeys = new Set();

  const migratedEntries = await runPool(cleanFiles, 6, async (file, idx) => {
    const buf = fs.readFileSync(file.abs);
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    const category = file.rel.startsWith("screenshots/") ? "app_screenshot" : "app_logo";
    const appId = resolveAppIdForObject(file.rel);
    const ownerProfileId = (appId && appOwnerById.get(appId)) || DEFAULT_ADMIN_UUID;
    const legacyDownloadUrl = objectToLegacyUrl.get(file.rel) || null;
    const legacyCdnPlaceholder = objectToOldCdn.get(file.rel) || null;

    // Check if already processed & verified in Supabase + R2
    const existingRow = existingByLegacyPath.get(file.rel);
    if (existingRow && existingRow.original_sha256 === sha256 && checkpoint.completed[file.rel]) {
      const variantKeys = collectAllVariantKeys(existingRow);
      let allPresent = variantKeys.length > 0;
      for (const k of variantKeys) {
        try {
          const head = await r2.headObject(k);
          if (!head || head.contentLength <= 0) allPresent = false;
        } catch (_) {
          allPresent = false;
        }
      }
      if (allPresent) {
        resumedSkipCount++;
        const primaryUrl = buildPublicAssetUrl(config, existingRow.r2_object_key);
        totalOriginalBytes += buf.length;
        formatBreakdown[existingRow.output_format] = (formatBreakdown[existingRow.output_format] || 0) + 1;
        variantKeys.forEach((k) => verifiedObjectKeys.add(k));
        return {
          objectName: file.rel,
          appId,
          category,
          legacyDownloadUrl,
          legacyCdnPlaceholder,
          r2ObjectKey: existingRow.r2_object_key,
          publicUrl: primaryUrl,
          outputFormat: existingRow.output_format,
          originalSha256: sha256,
          originalByteSize: buf.length,
          variants: existingRow.variants,
          variantKeys
        };
      }
    }

    const processed = await mediaService.optimizeAndStoreVariants(config, {
      buffer: buf,
      originalFilename: path.basename(file.rel),
      declaredMime: objectToContentType.get(file.rel) || "",
      category,
      legacyFirebasePath: file.rel,
      deterministicKey: true
    });

    const publicUrl = buildPublicAssetUrl(config, processed.r2ObjectKey);
    const variantKeys = collectAllVariantKeys({ r2_object_key: processed.r2ObjectKey, variants: processed.variants });

    // Verify every uploaded R2 variant object via HEAD
    for (const key of variantKeys) {
      const head = await r2.headObject(key);
      assert.ok(head && head.contentLength > 0, `R2 HEAD verification failed for ${key}`);
      verifiedObjectKeys.add(key);
    }

    const upsertRow = {
      category,
      app_id: appId,
      owner_profile_id: ownerProfileId,
      legacy_firebase_path: file.rel,
      legacy_download_url: legacyDownloadUrl,
      original_filename: path.basename(file.rel),
      original_mime_type: processed.detected.mime,
      original_byte_size: buf.length,
      original_sha256: sha256,
      r2_object_key: processed.r2ObjectKey,
      output_format: processed.outputFormat,
      variants: processed.variants,
      width: processed.width,
      height: processed.height,
      processing_status: "migrated",
      public_url: publicUrl
    };

    const { error: upErr } = await sb
      .from("media_assets")
      .upsert(upsertRow, { onConflict: "legacy_firebase_path" });
    if (upErr) throw new Error(`media_assets upsert failed for ${file.rel}: ${upErr.message}`);

    uploadedNowCount++;
    totalOriginalBytes += buf.length;
    formatBreakdown[processed.outputFormat] = (formatBreakdown[processed.outputFormat] || 0) + 1;

    checkpoint.completed[file.rel] = {
      r2ObjectKey: processed.r2ObjectKey,
      publicUrl,
      outputFormat: processed.outputFormat,
      sha256,
      variantCount: variantKeys.length
    };
    if ((idx + 1) % 15 === 0) saveCheckpoint();

    return {
      objectName: file.rel,
      appId,
      category,
      legacyDownloadUrl,
      legacyCdnPlaceholder,
      r2ObjectKey: processed.r2ObjectKey,
      publicUrl,
      outputFormat: processed.outputFormat,
      originalSha256: sha256,
      originalByteSize: buf.length,
      variants: processed.variants,
      variantKeys
    };
  });

  saveCheckpoint();

  // Compute optimized byte totals cleanly from variants metadata
  for (const m of migratedEntries) {
    if (m.outputFormat === "svg" || m.outputFormat === "ico") {
      const b = Number(m.variants?.original?.bytes || m.originalByteSize);
      totalPrimaryOptimizedBytes += b;
      totalAllVariantsBytes += b;
    } else {
      const primaryNode = m.variants?.original?.avif || m.variants?.large?.avif || m.variants?.medium?.avif || Object.values(m.variants || {})[0]?.avif;
      totalPrimaryOptimizedBytes += Number(primaryNode?.bytes || 0);
      for (const tier of Object.values(m.variants || {})) {
        if (tier?.avif?.bytes) totalAllVariantsBytes += Number(tier.avif.bytes);
        if (tier?.webp?.bytes) totalAllVariantsBytes += Number(tier.webp.bytes);
      }
    }
  }

  // Write deterministic old-URL-to-new-media mapping artifact
  const objToNewUrl = new Map(migratedEntries.map((m) => [m.objectName, m.publicUrl]));
  fs.writeFileSync(
    URL_MAP_PATH,
    JSON.stringify({
      generatedAt: new Date().toISOString(),
      bucket: config.r2.bucket,
      endpointPrefix: "/api/media/file/",
      totalCleanAssets: migratedEntries.length,
      quarantinedExcluded: quarantinedFiles.map((q) => q.rel),
      mappings: migratedEntries
    }, null, 2)
  );

  // Rewrite Supabase application, submission, edit_request, and app_version URLs cleanly
  let updatedApps = 0;
  let updatedSubmissions = 0;
  let updatedEditRequests = 0;
  let updatedAppVersions = 0;

  for (const app of liveApps) {
    const nextLogo = app.id === "olive" ? "" : rewriteAnyMediaUrl(app.logo, objToNewUrl, oldCdnToObject, quarantineSet);
    const nextShots = (app.screenshots || []).map((s) => rewriteAnyMediaUrl(s, objToNewUrl, oldCdnToObject, quarantineSet));
    if (nextLogo !== app.logo || JSON.stringify(nextShots) !== JSON.stringify(app.screenshots || [])) {
      const { error } = await sb.from("apps").update({ logo: nextLogo, screenshots: nextShots }).eq("id", app.id);
      if (error) throw new Error(`Failed updating app media refs on ${app.id}: ${error.message}`);
      updatedApps++;
    }
  }

  const { data: liveSubs } = await sb.from("submissions").select("id, logo, screenshots");
  for (const sub of liveSubs || []) {
    const nextLogo = rewriteAnyMediaUrl(sub.logo, objToNewUrl, oldCdnToObject, quarantineSet);
    const nextShots = (sub.screenshots || []).map((s) => rewriteAnyMediaUrl(s, objToNewUrl, oldCdnToObject, quarantineSet));
    if (nextLogo !== sub.logo || JSON.stringify(nextShots) !== JSON.stringify(sub.screenshots || [])) {
      const { error } = await sb.from("submissions").update({ logo: nextLogo, screenshots: nextShots }).eq("id", sub.id);
      if (error) throw new Error(`Failed updating submission ${sub.id}: ${error.message}`);
      updatedSubmissions++;
    }
  }

  const { data: liveEdits } = await sb.from("edit_requests").select("id, changes, original_snapshot, merge_snapshot");
  for (const er of liveEdits || []) {
    const nextChanges = deepRewriteJson(er.changes, objToNewUrl, oldCdnToObject, quarantineSet);
    const nextOrig = deepRewriteJson(er.original_snapshot, objToNewUrl, oldCdnToObject, quarantineSet);
    const nextMerge = deepRewriteJson(er.merge_snapshot, objToNewUrl, oldCdnToObject, quarantineSet);
    if (
      JSON.stringify(nextChanges) !== JSON.stringify(er.changes) ||
      JSON.stringify(nextOrig) !== JSON.stringify(er.original_snapshot) ||
      JSON.stringify(nextMerge) !== JSON.stringify(er.merge_snapshot)
    ) {
      const { error } = await sb
        .from("edit_requests")
        .update({ changes: nextChanges, original_snapshot: nextOrig, merge_snapshot: nextMerge })
        .eq("id", er.id);
      if (error) throw new Error(`Failed updating edit_request ${er.id}: ${error.message}`);
      updatedEditRequests++;
    }
  }

  const { data: liveVers } = await sb.from("app_versions").select("id, changes, full_snapshot");
  for (const v of liveVers || []) {
    const nextChanges = deepRewriteJson(v.changes, objToNewUrl, oldCdnToObject, quarantineSet);
    const nextSnap = deepRewriteJson(v.full_snapshot, objToNewUrl, oldCdnToObject, quarantineSet);
    if (JSON.stringify(nextChanges) !== JSON.stringify(v.changes) || JSON.stringify(nextSnap) !== JSON.stringify(v.full_snapshot)) {
      const { error } = await sb
        .from("app_versions")
        .update({ changes: nextChanges, full_snapshot: nextSnap })
        .eq("id", v.id);
      if (error) throw new Error(`Failed updating app_version ${v.id}: ${error.message}`);
      updatedAppVersions++;
    }
  }

  // Final Verification: check R2 total objects, media_assets row count, Olive fallback, and zero placeholder URLs left
  const s3 = new S3Client({
    region: "auto",
    endpoint: `https://${config.r2.accountId}.r2.cloudflarestorage.com`,
    forcePathStyle: true,
    credentials: { accessKeyId: config.r2.accessKeyId, secretAccessKey: config.r2.secretAccessKey }
  });
  let r2TotalObjects = 0;
  let r2TotalBytes = 0;
  let continuationToken = undefined;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: config.r2.bucket, ContinuationToken: continuationToken }));
    for (const item of page.Contents || []) {
      r2TotalObjects++;
      r2TotalBytes += Number(item.Size || 0);
      assert.ok(!item.Key.includes("olive_1793646531586"), `Quarantined Olive file leaked to R2: ${item.Key}`);
    }
    continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (continuationToken);

  const { count: dbMediaAssetsCount } = await sb.from("media_assets").select("*", { count: "exact", head: true });
  assert.equal(dbMediaAssetsCount, 355, `Expected 355 rows in media_assets, got ${dbMediaAssetsCount}`);

  const { data: verifyApps } = await sb.from("apps").select("id, logo, screenshots");
  const { data: oliveCheck } = await sb.from("apps").select("id, logo").eq("id", "olive").single();
  assert.equal(oliveCheck.logo, "", "Olive logo must remain empty string (monogram fallback)");

  let migratedAppLogos = 0;
  let migratedAppShots = 0;
  let leftoverPlaceholders = 0;
  const unresolvedLocalPaths = [];
  for (const a of verifyApps) {
    if (a.logo && (a.logo.includes("cdn.openlib.online") || a.logo.includes("firebasestorage"))) leftoverPlaceholders++;
    if (a.logo && a.logo.startsWith("/api/media/file/")) {
      migratedAppLogos++;
      const key = decodeURIComponent(a.logo.replace(/^\/api\/media\/file\//, ""));
      if (!verifiedObjectKeys.has(key)) unresolvedLocalPaths.push({ appId: a.id, logo: a.logo });
    }
    for (const s of a.screenshots || []) {
      if (s.includes("cdn.openlib.online") || s.includes("firebasestorage")) leftoverPlaceholders++;
      if (s.startsWith("/api/media/file/")) {
        migratedAppShots++;
        const key = decodeURIComponent(s.replace(/^\/api\/media\/file\//, ""));
        if (!verifiedObjectKeys.has(key)) unresolvedLocalPaths.push({ appId: a.id, shot: s });
      }
    }
  }
  assert.equal(leftoverPlaceholders, 0, "Expected zero leftover Firebase/cdn.openlib.online placeholders on apps");
  assert.equal(unresolvedLocalPaths.length, 0, "All migrated /api/media/file/* URLs must resolve to verified R2 keys");

  return {
    status: "PHASE_17C_MEDIA_MIGRATION_VERIFIED",
    executedAt: new Date().toISOString(),
    assetsProcessed: migratedEntries.length,
    uploadedNowCount,
    resumedSkipCount,
    formatBreakdown,
    mediaAssetsTableCount: dbMediaAssetsCount,
    r2TotalObjects,
    r2TotalBytes,
    totalOriginalBytes,
    totalPrimaryOptimizedBytes,
    totalAllVariantsBytes,
    dbUpdates: { updatedApps, updatedSubmissions, updatedEditRequests, updatedAppVersions },
    appMediaReferences: { migratedAppLogos, migratedAppShots, oliveLogo: oliveCheck.logo, leftoverPlaceholders, unresolvedLocalPaths: unresolvedLocalPaths.length }
  };
}

if (require.main === module) {
  runPhase17CMigration()
    .then((res) => console.log(JSON.stringify(res, null, 2)))
    .catch((err) => {
      console.error("PHASE 17C ERROR:", err);
      process.exit(1);
    });
}

module.exports = { runPhase17CMigration };
