const crypto = require("crypto");
const path = require("path");
const fs = require("fs");
const sharp = require("sharp");
const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectsCommand,
  HeadObjectCommand
} = require("@aws-sdk/client-s3");

const { createAnonClient, createUserClient, createServiceClient } = require("./supabase");
const { HttpError, extractBearerToken } = require("./auth-service");
const { validateConfig } = require("./config");
const {
  IMAGE_PROFILES,
  detectFormatFromMagicBytes
} = require("../migration/image-optimizer-service");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MODERATOR_ROLES = new Set(["maintainer", "openlib-team", "admin"]);
const QUARANTINE_PATH = path.resolve(__dirname, "..", "migration", "quarantined-media.json");

function loadQuarantineRegistry() {
  try {
    const raw = fs.readFileSync(QUARANTINE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    const items = Array.isArray(parsed?.items) ? parsed.items : [];
    const byObjectName = new Map();
    const bySha256 = new Map();
    for (const item of items) {
      if (item.objectName) byObjectName.set(item.objectName, item);
      if (item.sha256) bySha256.set(item.sha256.toLowerCase(), item);
    }
    return { items, byObjectName, bySha256 };
  } catch (_) {
    return { items: [], byObjectName: new Map(), bySha256: new Map() };
  }
}

function sanitizeSvgStrict(svgText) {
  if (!/<svg[\s>]/i.test(svgText)) {
    throw new HttpError(400, "Invalid SVG root element");
  }
  const forbidden = /(<script\b|<foreignObject\b|<iframe\b|<embed\b|<object\b|\son[a-z]+\s*=|javascript:|vbscript:|data:text\/html)/i;
  if (forbidden.test(svgText)) {
    throw new HttpError(422, "SVG contains disallowed active script, object, or event handler content");
  }
  return svgText.trim();
}

function parseIcoMetadata(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) {
    throw new HttpError(400, "Invalid or truncated ICO image");
  }
  const reserved = buf.readUInt16LE(0);
  const type = buf.readUInt16LE(2);
  const count = buf.readUInt16LE(4);
  if (reserved !== 0 || (type !== 1 && type !== 2) || count < 1 || count > 64) {
    throw new HttpError(400, "Corrupt ICO directory header");
  }
  if (6 + count * 16 > buf.length) {
    throw new HttpError(400, "Truncated ICO directory entries");
  }
  let maxW = 0;
  let maxH = 0;
  for (let i = 0; i < count; i++) {
    const off = 6 + i * 16;
    const w = buf[off] === 0 ? 256 : buf[off];
    const h = buf[off + 1] === 0 ? 256 : buf[off + 1];
    maxW = Math.max(maxW, w);
    maxH = Math.max(maxH, h);
  }
  return { width: maxW || null, height: maxH || null, count };
}

function isHtmlDisguisedPayload(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return false;
  const head = buf.subarray(0, Math.min(buf.length, 512)).toString("utf8").trimStart().toLowerCase();
  return head.startsWith("<!doctype html") || head.startsWith("<html") || head.startsWith("<head") || head.startsWith("<body");
}

function extractFirebaseStoragePath(inputUrl) {
  const s = String(inputUrl || "").trim();
  if (!s) return null;
  if (s.startsWith("gs://")) {
    const match = s.match(/^gs:\/\/[^/]+\/(.+)$/);
    return match ? match[1] : null;
  }
  if (!/^https?:\/\//i.test(s)) {
    return s.replace(/^\/+/, "");
  }
  try {
    const parsed = new URL(s);
    if (parsed.hostname === "firebasestorage.googleapis.com") {
      const m = parsed.pathname.match(/\/o\/(.+)$/);
      if (m) return decodeURIComponent(m[1]);
    }
    return null;
  } catch (_) {
    return null;
  }
}

function createR2Adapter(config) {
  validateConfig(config, { requireAnonKey: false, requireR2: true });
  const endpoint = `https://${config.r2.accountId}.r2.cloudflarestorage.com`;
  const bucket = config.r2.bucket;
  const client = new S3Client({
    region: "auto",
    endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.r2.accessKeyId,
      secretAccessKey: config.r2.secretAccessKey
    }
  });

  return {
    endpoint,
    bucket,
    async putObject(key, body, contentType, cacheControl = "public, max-age=31536000, immutable") {
      await client.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: cacheControl
      }));
    },
    async getObject(key) {
      const resp = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      const chunks = [];
      for await (const chunk of resp.Body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return {
        body: Buffer.concat(chunks),
        contentType: resp.ContentType || "application/octet-stream",
        cacheControl: resp.CacheControl || "public, max-age=31536000, immutable",
        etag: resp.ETag || null
      };
    },
    async headObject(key) {
      const resp = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      return {
        contentType: resp.ContentType || "application/octet-stream",
        contentLength: Number(resp.ContentLength || 0),
        etag: resp.ETag || null
      };
    },
    async deleteObjects(keys) {
      const cleanKeys = [...new Set((keys || []).filter(Boolean))];
      if (!cleanKeys.length) return { deleted: [] };
      await client.send(new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: {
          Objects: cleanKeys.map((Key) => ({ Key })),
          Quiet: true
        }
      }));
      return { deleted: cleanKeys };
    }
  };
}

function buildPublicAssetUrl(config, r2Key) {
  if (!r2Key) return "";
  const encodedPath = r2Key.split("/").map((seg) => encodeURIComponent(seg)).join("/");
  if (config?.r2?.publicBaseUrl) {
    return `${config.r2.publicBaseUrl}/${encodedPath}`;
  }
  return `/api/media/file/${encodedPath}`;
}

function mapDbMediaAssetToClient(row, config) {
  if (!row) return null;
  const variants = {};
  if (row.variants && typeof row.variants === "object") {
    for (const [sizeName, entry] of Object.entries(row.variants)) {
      if (!entry || typeof entry !== "object") continue;
      if (entry.key) {
        variants[sizeName] = { ...entry, url: buildPublicAssetUrl(config, entry.key) };
      } else {
        const mappedSize = {};
        for (const [fmt, meta] of Object.entries(entry)) {
          if (meta && meta.key) {
            mappedSize[fmt] = { ...meta, url: buildPublicAssetUrl(config, meta.key) };
          }
        }
        variants[sizeName] = mappedSize;
      }
    }
  }

  return {
    id: row.id,
    category: row.category,
    appId: row.app_id || null,
    ownerProfileId: row.owner_profile_id || null,
    legacyFirebasePath: row.legacy_firebase_path || null,
    legacyDownloadUrl: row.legacy_download_url || null,
    originalFilename: row.original_filename,
    originalMimeType: row.original_mime_type,
    originalByteSize: Number(row.original_byte_size || 0),
    originalSha256: row.original_sha256,
    r2ObjectKey: row.r2_object_key,
    outputFormat: row.output_format,
    variants,
    width: row.width || null,
    height: row.height || null,
    processingStatus: row.processing_status,
    publicUrl: buildPublicAssetUrl(config, row.r2_object_key),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

function collectAllVariantKeys(assetRow) {
  const keys = new Set();
  if (assetRow?.r2_object_key) keys.add(assetRow.r2_object_key);
  if (assetRow?.variants && typeof assetRow.variants === "object") {
    for (const entry of Object.values(assetRow.variants)) {
      if (!entry || typeof entry !== "object") continue;
      if (entry.key) keys.add(entry.key);
      for (const sub of Object.values(entry)) {
        if (sub && typeof sub === "object" && sub.key) keys.add(sub.key);
      }
    }
  }
  return [...keys];
}

function createMediaService(deps = {}) {
  const makeAnonClient = deps.createAnonClient || createAnonClient;
  const makeUserClient = deps.createUserClient || createUserClient;
  const makeServiceClient = deps.createServiceClient || createServiceClient;
  const makeR2Adapter = deps.createR2Adapter || createR2Adapter;
  const authService = deps.authService;
  const sharpLib = deps.sharp || sharp;
  const quarantine = loadQuarantineRegistry();

  const rateWindowMs = Number(deps.rateWindowMs || 60_000);
  const maxUploadsPerWindow = Number(deps.maxUploadsPerWindow || 30);
  const uploadBuckets = new Map();

  function enforceRateLimit(callerKey) {
    const now = Date.now();
    const cutoff = now - rateWindowMs;
    const history = (uploadBuckets.get(callerKey) || []).filter((ts) => ts > cutoff);
    if (history.length >= maxUploadsPerWindow) {
      const retryAfterSec = Math.max(1, Math.ceil((history[0] + rateWindowMs - now) / 1000));
      const err = new HttpError(429, `Upload rate limit exceeded. Try again in ${retryAfterSec}s.`);
      err.retryAfterSec = retryAfterSec;
      throw err;
    }
    history.push(now);
    uploadBuckets.set(callerKey, history);
  }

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

  async function loadCallerRole(serviceClient, userId) {
    const { data: ur } = await serviceClient
      .from("user_records")
      .select("role")
      .eq("profile_id", userId)
      .maybeSingle();
    return ur?.role || "user";
  }

  async function optimizeAndStoreVariants(config, {
    buffer,
    originalFilename,
    declaredMime,
    category,
    legacyFirebasePath = null,
    deterministicKey = false
  }) {
    const profile = IMAGE_PROFILES[category];
    if (!profile) {
      throw new HttpError(400, `Unsupported media category: ${category}`);
    }
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new HttpError(400, "Empty image payload");
    }
    if (buffer.length > profile.maxBytes) {
      throw new HttpError(413, `File exceeds maximum size of ${profile.maxBytes} bytes for ${category}`);
    }

    const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");

    if (legacyFirebasePath && quarantine.byObjectName.has(legacyFirebasePath)) {
      throw new HttpError(422, `Quarantined legacy file blocked: ${legacyFirebasePath}`);
    }
    if (quarantine.bySha256.has(sha256)) {
      throw new HttpError(422, "Quarantined corrupt asset digest blocked");
    }
    if (isHtmlDisguisedPayload(buffer)) {
      throw new HttpError(422, "Invalid image: HTML document disguised as an image");
    }

    const detected = detectFormatFromMagicBytes(buffer);
    if (!detected) {
      throw new HttpError(415, "Unsupported or unrecognized image signature");
    }

    // Strict extension-vs-signature mismatch guard for binary HTML/executables is already above;
    // for declared MIME, allow ICO even if filename ends with .png (6 legacy OpenLib icons),
    // but block explicitly deceptive non-image declared MIME types.
    if (declaredMime && !declaredMime.startsWith("image/") && declaredMime !== "application/octet-stream") {
      throw new HttpError(415, `Disallowed Content-Type: ${declaredMime}`);
    }

    const r2 = makeR2Adapter(config);
    const safeExtName = path.basename(String(originalFilename || "upload"), path.extname(String(originalFilename || "")));
    const baseSlug = safeExtName.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 60) || "asset";
    const uniquePrefix = deterministicKey
      ? `${profile.r2Prefix}/${baseSlug}-${sha256.slice(0, 12)}`
      : `${profile.r2Prefix}/${baseSlug}-${sha256.slice(0, 12)}-${crypto.randomBytes(4).toString("hex")}`;

    if (detected.format === "svg") {
      if (!profile.allowSvg) {
        throw new HttpError(415, `SVG format is not allowed for ${category}`);
      }
      const cleanSvgText = sanitizeSvgStrict(buffer.toString("utf8"));
      const cleanSvgBuf = Buffer.from(cleanSvgText, "utf8");
      const objectKey = `${uniquePrefix}.svg`;
      await r2.putObject(objectKey, cleanSvgBuf, "image/svg+xml; charset=utf-8");
      return {
        detected,
        sha256,
        r2ObjectKey: objectKey,
        outputFormat: "svg",
        width: null,
        height: null,
        variants: {
          original: { key: objectKey, format: "svg", bytes: cleanSvgBuf.length }
        }
      };
    }

    if (detected.format === "ico") {
      if (!profile.allowIco) {
        throw new HttpError(415, `ICO format is not allowed for ${category}`);
      }
      const icoMeta = parseIcoMetadata(buffer);
      const objectKey = `${uniquePrefix}.ico`;
      await r2.putObject(objectKey, buffer, "image/x-icon");
      return {
        detected,
        sha256,
        r2ObjectKey: objectKey,
        outputFormat: "ico",
        width: icoMeta.width,
        height: icoMeta.height,
        variants: {
          original: {
            key: objectKey,
            format: "ico",
            bytes: buffer.length,
            width: icoMeta.width,
            height: icoMeta.height
          }
        }
      };
    }

    // Raster optimization via Sharp:
    // - limitInputPixels prevents decompression bombs
    // - .rotate() applies EXIF orientation and Sharp strips EXIF/GPS/IPTC/XMP metadata automatically
    let meta;
    try {
      meta = await sharpLib(buffer, { limitInputPixels: profile.maxPixels, failOn: "error" }).metadata();
    } catch (err) {
      throw new HttpError(400, `Corrupt or unreadable raster image: ${err.message}`);
    }

    if (!meta?.width || !meta?.height || meta.width <= 0 || meta.height <= 0) {
      throw new HttpError(400, "Failed to decode valid image dimensions");
    }

    const basePipeline = sharpLib(buffer, { limitInputPixels: profile.maxPixels, failOn: "error" }).rotate();
    const variants = {};
    const uploadedKeys = [];

    try {
      for (const v of profile.variants) {
        const resizeOpts = {
          width: v.width || v.maxWidth,
          height: v.height || v.maxHeight,
          fit: v.fit || "inside",
          withoutEnlargement: true
        };
        if (v.fit === "contain" && profile.preserveTransparency) {
          resizeOpts.background = { r: 0, g: 0, b: 0, alpha: 0 };
        }

        const resized = basePipeline.clone().resize(resizeOpts);
        const avifResult = await resized.clone().avif({ quality: 62, effort: 4 }).toBuffer({ resolveWithObject: true });
        const webpResult = await resized.clone().webp({ quality: 82, alphaQuality: 90 }).toBuffer({ resolveWithObject: true });

        const avifKey = `${uniquePrefix}-${v.name}.avif`;
        const webpKey = `${uniquePrefix}-${v.name}.webp`;

        await Promise.all([
          r2.putObject(avifKey, avifResult.data, "image/avif"),
          r2.putObject(webpKey, webpResult.data, "image/webp")
        ]);
        uploadedKeys.push(avifKey, webpKey);

        variants[v.name] = {
          avif: {
            key: avifKey,
            bytes: avifResult.data.length,
            width: avifResult.info.width,
            height: avifResult.info.height
          },
          webp: {
            key: webpKey,
            bytes: webpResult.data.length,
            width: webpResult.info.width,
            height: webpResult.info.height
          }
        };
      }
    } catch (err) {
      if (uploadedKeys.length) {
        await r2.deleteObjects(uploadedKeys).catch(() => {});
      }
      throw err instanceof HttpError ? err : new HttpError(500, `Image processing/upload failed: ${err.message}`);
    }

    const primaryVariant = variants.original || variants.large || variants.medium || Object.values(variants)[0];
    return {
      detected,
      sha256,
      r2ObjectKey: primaryVariant.avif.key,
      outputFormat: "avif",
      width: meta.width,
      height: meta.height,
      variants
    };
  }

  async function uploadMedia(req, config, {
    buffer,
    filename = "upload.png",
    declaredMime = "",
    category = "app_logo",
    appId = null,
    appName = "",
    legacyFirebasePath = null,
    legacyDownloadUrl = null
  }) {
    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerRole = await loadCallerRole(serviceClient, authUser.id);

    if (category === "admin_upload" && !MODERATOR_ROLES.has(callerRole)) {
      throw new HttpError(403, "Forbidden: admin_upload requires moderator or admin role");
    }

    enforceRateLimit(authUser.id);

    let resolvedAppId = appId ? String(appId).trim() : null;
    if (resolvedAppId) {
      const { data: appRow } = await serviceClient.from("apps").select("id").eq("id", resolvedAppId).maybeSingle();
      if (!appRow) {
        // Upload can happen before submission approval (using draft name/slug), so omit missing FK safely
        resolvedAppId = null;
      }
    }

    const processed = await optimizeAndStoreVariants(config, {
      buffer,
      originalFilename: appName ? `${appName}-${filename}` : filename,
      declaredMime,
      category,
      legacyFirebasePath
    });

    const publicUrl = buildPublicAssetUrl(config, processed.r2ObjectKey);
    const { data: inserted, error } = await serviceClient
      .from("media_assets")
      .insert({
        category,
        app_id: resolvedAppId,
        owner_profile_id: authUser.id,
        legacy_firebase_path: legacyFirebasePath || null,
        legacy_download_url: legacyDownloadUrl || null,
        original_filename: String(filename || "upload").slice(0, 240),
        original_mime_type: processed.detected.mime,
        original_byte_size: buffer.length,
        original_sha256: processed.sha256,
        r2_object_key: processed.r2ObjectKey,
        output_format: processed.outputFormat,
        variants: processed.variants,
        width: processed.width,
        height: processed.height,
        processing_status: "processed",
        public_url: publicUrl
      })
      .select("*")
      .single();

    if (error) {
      // Roll back R2 objects if Postgres metadata insert fails
      const r2 = makeR2Adapter(config);
      await r2.deleteObjects(collectAllVariantKeys({ r2_object_key: processed.r2ObjectKey, variants: processed.variants })).catch(() => {});
      throw new HttpError(500, `Failed to record media asset metadata: ${error.message}`);
    }

    return { asset: mapDbMediaAssetToClient(inserted, config) };
  }

  async function replaceMedia(req, config, mediaId, payload) {
    const cleanId = String(mediaId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid mediaId UUID is required");

    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerRole = await loadCallerRole(serviceClient, authUser.id);

    const { data: existing } = await serviceClient.from("media_assets").select("*").eq("id", cleanId).maybeSingle();
    if (!existing) throw new HttpError(404, "Media asset not found");
    if (existing.owner_profile_id !== authUser.id && !MODERATOR_ROLES.has(callerRole)) {
      throw new HttpError(403, "Forbidden: you can only replace your own media assets");
    }

    enforceRateLimit(authUser.id);

    const category = payload.category || existing.category;
    const processed = await optimizeAndStoreVariants(config, {
      buffer: payload.buffer,
      originalFilename: payload.filename || existing.original_filename,
      declaredMime: payload.declaredMime || "",
      category
    });

    const publicUrl = buildPublicAssetUrl(config, processed.r2ObjectKey);
    const { data: updated, error } = await serviceClient
      .from("media_assets")
      .update({
        original_filename: String(payload.filename || existing.original_filename).slice(0, 240),
        original_mime_type: processed.detected.mime,
        original_byte_size: payload.buffer.length,
        original_sha256: processed.sha256,
        r2_object_key: processed.r2ObjectKey,
        output_format: processed.outputFormat,
        variants: processed.variants,
        width: processed.width,
        height: processed.height,
        processing_status: "processed",
        public_url: publicUrl,
        updated_at: new Date().toISOString()
      })
      .eq("id", cleanId)
      .select("*")
      .single();

    if (error) {
      const r2 = makeR2Adapter(config);
      await r2.deleteObjects(collectAllVariantKeys({ r2_object_key: processed.r2ObjectKey, variants: processed.variants })).catch(() => {});
      throw new HttpError(500, `Failed to update media asset: ${error.message}`);
    }

    // Delete replaced R2 objects after DB row commits
    const oldKeys = collectAllVariantKeys(existing);
    const newKeys = new Set(collectAllVariantKeys(updated));
    const obsoleteKeys = oldKeys.filter((k) => !newKeys.has(k));
    if (obsoleteKeys.length) {
      const r2 = makeR2Adapter(config);
      await r2.deleteObjects(obsoleteKeys).catch(() => {});
    }

    return { asset: mapDbMediaAssetToClient(updated, config) };
  }

  async function deleteMedia(req, config, mediaId, { force = false } = {}) {
    const cleanId = String(mediaId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid mediaId UUID is required");

    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerRole = await loadCallerRole(serviceClient, authUser.id);

    const { data: existing } = await serviceClient.from("media_assets").select("*").eq("id", cleanId).maybeSingle();
    if (!existing) throw new HttpError(404, "Media asset not found");
    if (existing.owner_profile_id !== authUser.id && !MODERATOR_ROLES.has(callerRole)) {
      throw new HttpError(403, "Forbidden: you can only delete your own media assets");
    }

    if (force && callerRole !== "admin") {
      throw new HttpError(403, "Only admins can force-delete referenced media assets");
    }

    // Safe deletion check: prevent deleting an asset still referenced by active apps
    const candidateUrls = new Set([existing.public_url, buildPublicAssetUrl(config, existing.r2_object_key)].filter(Boolean));
    if (!force && candidateUrls.size) {
      const { data: appRows } = await serviceClient.from("apps").select("id, logo, screenshots");
      for (const appRow of appRows || []) {
        const shots = Array.isArray(appRow.screenshots) ? appRow.screenshots : [];
        if (candidateUrls.has(appRow.logo) || shots.some((u) => candidateUrls.has(u))) {
          throw new HttpError(409, `Media asset is still referenced by app "${appRow.id}"`);
        }
      }
    }

    const r2 = makeR2Adapter(config);
    const keysToDelete = collectAllVariantKeys(existing);
    await r2.deleteObjects(keysToDelete);

    const { error } = await serviceClient.from("media_assets").delete().eq("id", cleanId);
    if (error) throw new HttpError(500, error.message);

    return { deleted: true, mediaId: cleanId, deletedKeys: keysToDelete };
  }

  async function getMediaById(req, config, mediaId) {
    const cleanId = String(mediaId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid mediaId UUID is required");

    const { client } = await resolveOptionalAuth(req, config);
    const { data, error } = await client.from("media_assets").select("*").eq("id", cleanId).maybeSingle();
    if (error) throw new HttpError(500, error.message);
    if (!data) throw new HttpError(404, "Media asset not found");
    return { asset: mapDbMediaAssetToClient(data, config) };
  }

  async function listMedia(req, config, searchParams = new URLSearchParams()) {
    const { client, authUser } = await resolveOptionalAuth(req, config);
    const appId = String(searchParams.get("appId") || "").trim();
    const category = String(searchParams.get("category") || "").trim();
    const owner = String(searchParams.get("owner") || "").trim();
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") || "50", 10) || 50));

    let q = client.from("media_assets").select("*").order("created_at", { ascending: false }).limit(limit);
    if (appId) q = q.eq("app_id", appId);
    if (category) q = q.eq("category", category);
    if (owner === "mine") {
      if (!authUser?.id) throw new HttpError(401, "Authentication required for owner=mine");
      q = q.eq("owner_profile_id", authUser.id);
    } else if (owner && UUID_RE.test(owner)) {
      q = q.eq("owner_profile_id", owner);
    }

    const { data, error } = await q;
    if (error) throw new HttpError(500, error.message);
    return { assets: (data || []).map((row) => mapDbMediaAssetToClient(row, config)) };
  }

  async function resolveLegacyUrl(req, config, { url = "", legacyPath = "" } = {}) {
    const extracted = legacyPath ? String(legacyPath).trim().replace(/^\/+/, "") : extractFirebaseStoragePath(url);
    if (extracted && quarantine.byObjectName.has(extracted)) {
      const qEntry = quarantine.byObjectName.get(extracted);
      return {
        mapped: false,
        quarantined: true,
        reason: qEntry.reason,
        legacyPath: extracted,
        publicUrl: "",
        originalUrl: url || ""
      };
    }

    const { client } = await resolveOptionalAuth(req, config);
    if (extracted) {
      const { data } = await client
        .from("media_assets")
        .select("*")
        .eq("legacy_firebase_path", extracted)
        .maybeSingle();
      if (data) {
        const asset = mapDbMediaAssetToClient(data, config);
        return {
          mapped: true,
          quarantined: false,
          legacyPath: extracted,
          publicUrl: asset.publicUrl,
          variants: asset.variants,
          asset
        };
      }
    }

    return {
      mapped: false,
      quarantined: false,
      legacyPath: extracted || null,
      publicUrl: url || "",
      originalUrl: url || ""
    };
  }

  async function getR2File(config, rawKeyPath) {
    const cleanKey = decodeURIComponent(String(rawKeyPath || "")).replace(/^\/+/, "");
    if (!cleanKey || cleanKey.includes("..") || cleanKey.includes("\\")) {
      throw new HttpError(400, "Invalid media object key");
    }
    const r2 = makeR2Adapter(config);
    try {
      const obj = await r2.getObject(cleanKey);
      return { key: cleanKey, ...obj };
    } catch (err) {
      if (err?.name === "NoSuchKey" || err?.$metadata?.httpStatusCode === 404) {
        throw new HttpError(404, "Media object not found");
      }
      throw new HttpError(502, `R2 retrieval failed: ${err.message}`);
    }
  }

  async function listQuarantined(req, config) {
    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const role = await loadCallerRole(serviceClient, authUser.id);
    if (!MODERATOR_ROLES.has(role)) {
      throw new HttpError(403, "Forbidden: moderator or admin privileges required");
    }
    return { items: quarantine.items };
  }

  return {
    uploadMedia,
    replaceMedia,
    deleteMedia,
    getMediaById,
    listMedia,
    resolveLegacyUrl,
    getR2File,
    listQuarantined,
    optimizeAndStoreVariants
  };
}

module.exports = {
  IMAGE_PROFILES,
  detectFormatFromMagicBytes,
  sanitizeSvgStrict,
  parseIcoMetadata,
  isHtmlDisguisedPayload,
  extractFirebaseStoragePath,
  buildPublicAssetUrl,
  createR2Adapter,
  mapDbMediaAssetToClient,
  collectAllVariantKeys,
  createMediaService
};
