const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");

const { loadConfig, validateConfig, getPublicConfig } = require("../server/config");
const { createApp } = require("../server/app");
const { createAuthService } = require("../server/auth-service");
const { createMediaService, extractFirebaseStoragePath } = require("../server/media-service");

const ADMIN_UUID = "0afd76cd-547d-4344-b0a4-a4e38429aa03";
const USER_UUID = "e57004dd-c4c5-43b5-887a-65313b9bdeae";
const OTHER_UUID = "458b8352-5e3a-4eda-b611-c2481ae302c1";

function makeValidIcoBuffer(width = 32, height = 32) {
  const buf = Buffer.alloc(22 + 64, 0);
  buf.writeUInt16LE(0, 0); // reserved
  buf.writeUInt16LE(1, 2); // icon type
  buf.writeUInt16LE(1, 4); // image count
  buf[6] = width;
  buf[7] = height;
  buf[10] = 1;
  buf[12] = 32;
  buf.writeUInt32LE(64, 14);
  buf.writeUInt32LE(22, 18);
  return buf;
}

function makeMockR2Adapter() {
  const objects = new Map();
  return {
    objects,
    async putObject(key, body, contentType, cacheControl) {
      objects.set(key, {
        body: Buffer.from(body),
        contentType,
        cacheControl
      });
    },
    async getObject(key) {
      const obj = objects.get(key);
      if (!obj) {
        const err = new Error("NoSuchKey");
        err.name = "NoSuchKey";
        throw err;
      }
      return { ...obj };
    },
    async headObject(key) {
      const obj = objects.get(key);
      if (!obj) {
        const err = new Error("NotFound");
        err.name = "NotFound";
        throw err;
      }
      return { contentType: obj.contentType, contentLength: obj.body.length };
    },
    async deleteObjects(keys) {
      for (const k of keys) objects.delete(k);
      return { deleted: keys };
    }
  };
}

function makeMockMediaPlatform() {
  const mediaAssets = new Map();
  const apps = new Map();
  const r2 = makeMockR2Adapter();
  const profiles = new Map([
    [ADMIN_UUID, { id: ADMIN_UUID, display_name: "Javed Saifi", email: "admin@openlib.test" }],
    [USER_UUID, { id: USER_UUID, display_name: "Ameer Hamza", email: "user@openlib.test" }],
    [OTHER_UUID, { id: OTHER_UUID, display_name: "Other User", email: "other@openlib.test" }]
  ]);
  const userRecords = new Map([
    [ADMIN_UUID, { profile_id: ADMIN_UUID, role: "admin" }],
    [USER_UUID, { profile_id: USER_UUID, role: "user" }],
    [OTHER_UUID, { profile_id: OTHER_UUID, role: "user" }]
  ]);

  function rowsFor(table) {
    if (table === "media_assets") return Array.from(mediaAssets.values());
    if (table === "apps") return Array.from(apps.values());
    if (table === "user_records") return Array.from(userRecords.values());
    if (table === "profiles") return Array.from(profiles.values());
    return [];
  }

  function buildQuery(table, callerId, isService) {
    const state = { filters: [], orders: [], limitN: null, op: "select", payload: null, singleMode: null };
    const b = {
      select() { return b; },
      eq(col, val) { state.filters.push((r) => r[col] === val); return b; },
      order(col, { ascending = true } = {}) { state.orders.push({ col, ascending }); return b; },
      limit(n) { state.limitN = n; return b; },
      insert(payload) { state.op = "insert"; state.payload = payload; return b; },
      update(payload) { state.op = "update"; state.payload = payload; return b; },
      delete() { state.op = "delete"; return b; },
      single() { state.singleMode = "single"; return exec(); },
      maybeSingle() { state.singleMode = "maybeSingle"; return exec(); },
      then(res, rej) { return exec().then(res, rej); }
    };

    function visible(row) {
      if (isService) return true;
      if (table === "media_assets") {
        return ["processed", "migrated"].includes(row.processing_status) || row.owner_profile_id === callerId || userRecords.get(callerId)?.role === "admin";
      }
      return true;
    }

    async function exec() {
      if (state.op === "select") {
        let rows = rowsFor(table).filter((r) => visible(r) && state.filters.every((fn) => fn(r))).map((r) => ({ ...r }));
        if (state.orders.length) {
          rows.sort((a, bRow) => {
            for (const { col, ascending } of state.orders) {
              if (a[col] === bRow[col]) continue;
              return (a[col] < bRow[col] ? -1 : 1) * (ascending ? 1 : -1);
            }
            return 0;
          });
        }
        if (state.limitN !== null) rows = rows.slice(0, state.limitN);
        if (state.singleMode === "single") return rows.length ? { data: rows[0], error: null } : { data: null, error: { message: "Not found" } };
        if (state.singleMode === "maybeSingle") return { data: rows[0] || null, error: null };
        return { data: rows, error: null };
      }

      if (state.op === "insert" && table === "media_assets") {
        const now = new Date().toISOString();
        const row = { id: crypto.randomUUID(), created_at: now, updated_at: now, ...state.payload };
        mediaAssets.set(row.id, row);
        return { data: { ...row }, error: null };
      }

      if (state.op === "update" && table === "media_assets") {
        const matched = rowsFor(table).filter((r) => state.filters.every((fn) => fn(r)));
        const out = [];
        for (const r of matched) {
          Object.assign(r, state.payload);
          out.push({ ...r });
        }
        return { data: out[0] || null, error: null };
      }

      if (state.op === "delete" && table === "media_assets") {
        const matched = rowsFor(table).filter((r) => state.filters.every((fn) => fn(r)));
        for (const r of matched) mediaAssets.delete(r.id);
        return { data: matched, error: null };
      }

      return { data: [], error: null };
    }

    return b;
  }

  function makeClient(callerId, isService) {
    return {
      auth: {
        async getUser() {
          if (!callerId) return { data: { user: null }, error: { message: "Invalid" } };
          const p = profiles.get(callerId);
          return { data: { user: { id: callerId, email: p?.email || "" } }, error: null };
        }
      },
      from(table) {
        return buildQuery(table, callerId, isService);
      }
    };
  }

  return {
    mediaAssets,
    apps,
    r2,
    createAnonClient: () => makeClient(null, false),
    createUserClient: (_cfg, tok) => makeClient(tok === "admin-token" ? ADMIN_UUID : tok === "user-token" ? USER_UUID : tok === "other-token" ? OTHER_UUID : null, false),
    createServiceClient: () => makeClient(null, true)
  };
}

async function startServer(platform, mediaOpts = {}) {
  const config = loadConfig({
    PORT: "0",
    AUTH_BACKEND: "supabase",
    SUPABASE_URL: "https://pozsmrjgphqjtlvxwkjd.supabase.co",
    SUPABASE_ANON_KEY: "anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
    R2_ACCOUNT_ID: "test-r2-account",
    R2_ACCESS_KEY_ID: "test-r2-access-key",
    R2_SECRET_ACCESS_KEY: "test-r2-secret-key",
    R2_BUCKET: "openlib-media-test"
  });
  assert.equal(validateConfig(config, { requireAnonKey: true, requireR2: true }), true);
  assert.equal("r2" in getPublicConfig(config), false);

  const authService = createAuthService({
    createUserClient: platform.createUserClient,
    createServiceClient: platform.createServiceClient
  });
  const mediaService = createMediaService({
    createAnonClient: platform.createAnonClient,
    createUserClient: platform.createUserClient,
    createServiceClient: platform.createServiceClient,
    createR2Adapter: () => platform.r2,
    authService,
    ...mediaOpts
  });
  const server = createApp({ config, authService, mediaService });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test("Stage G Sharp converts raster JPEG -> AVIF/WebP variants and strips EXIF/GPS metadata", async () => {
  const platform = makeMockMediaPlatform();
  const srv = await startServer(platform);
  try {
    // Build synthetic JPEG WITH embedded EXIF + GPS metadata
    const jpegWithExif = await sharp({
      create: { width: 900, height: 600, channels: 3, background: { r: 24, g: 120, b: 220 } }
    })
      .jpeg({ quality: 90 })
      .withExif({
        IFD0: { Make: "SyntheticTestCam", Model: "OpenLibCam1" },
        IFD3: { GPSLatitudeRef: "N", GPSLatitude: "37/1 46/1 0/1" }
      })
      .toBuffer();

    const inMeta = await sharp(jpegWithExif).metadata();
    assert.ok(inMeta.exif && inMeta.exif.length > 0, "Expected synthetic input to have EXIF metadata");

    const uploadRes = await fetch(`${srv.baseUrl}/api/media/upload?category=app_screenshot&appName=test-app`, {
      method: "POST",
      headers: {
        Authorization: "Bearer user-token",
        "Content-Type": "image/jpeg",
        "X-OpenLib-Filename": "screen1.jpg"
      },
      body: jpegWithExif
    });
    assert.equal(uploadRes.status, 201);
    const { asset } = await uploadRes.json();
    assert.equal(asset.outputFormat, "avif");
    assert.equal(asset.width, 900);
    assert.equal(asset.height, 600);
    assert.match(asset.publicUrl, /^\/api\/media\/file\/apps\/screenshots\/.*\.avif$/);
    assert.ok(asset.variants.thumb.avif.url && asset.variants.thumb.webp.url);
    assert.ok(asset.variants.medium.avif.url && asset.variants.medium.webp.url);
    assert.ok(asset.variants.large.avif.url && asset.variants.large.webp.url);

    // Fetch stored AVIF and WebP objects via API proxy and confirm EXIF/GPS is completely stripped
    const avifFetch = await fetch(`${srv.baseUrl}${asset.variants.large.avif.url}`);
    assert.equal(avifFetch.status, 200);
    assert.equal(avifFetch.headers.get("content-type"), "image/avif");
    const avifBuf = Buffer.from(await avifFetch.arrayBuffer());
    const avifMeta = await sharp(avifBuf).metadata();
    assert.equal(avifMeta.format, "heif");
    assert.equal(avifMeta.exif, undefined);

    const webpFetch = await fetch(`${srv.baseUrl}${asset.variants.large.webp.url}`);
    assert.equal(webpFetch.status, 200);
    assert.equal(webpFetch.headers.get("content-type"), "image/webp");
    const webpBuf = Buffer.from(await webpFetch.arrayBuffer());
    const webpMeta = await sharp(webpBuf).metadata();
    assert.equal(webpMeta.format, "webp");
    assert.equal(webpMeta.exif, undefined);
  } finally {
    await srv.close();
  }
});

test("Stage G SVG sanitization, ICO preservation, quarantine & corrupt HTML-PNG blocking", async () => {
  const platform = makeMockMediaPlatform();
  const srv = await startServer(platform);
  try {
    // 1. Clean SVG passes and serves with CSP sandbox header
    const cleanSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="24" fill="#2563eb"/></svg>`;
    const svgRes = await fetch(`${srv.baseUrl}/api/media/upload?category=app_logo&appName=vector-app`, {
      method: "POST",
      headers: {
        Authorization: "Bearer user-token",
        "Content-Type": "image/svg+xml",
        "X-OpenLib-Filename": "logo.svg"
      },
      body: cleanSvg
    });
    assert.equal(svgRes.status, 201);
    const svgAsset = (await svgRes.json()).asset;
    assert.equal(svgAsset.outputFormat, "svg");

    const svgDownload = await fetch(`${srv.baseUrl}${svgAsset.publicUrl}`);
    assert.equal(svgDownload.status, 200);
    assert.match(svgDownload.headers.get("content-security-policy") || "", /sandbox/);

    // 2. Malicious SVG rejected (422)
    const badSvg = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>fetch('evil')</script></svg>`;
    const badSvgRes = await fetch(`${srv.baseUrl}/api/media/upload?category=app_logo`, {
      method: "POST",
      headers: {
        Authorization: "Bearer user-token",
        "Content-Type": "image/svg+xml",
        "X-OpenLib-Filename": "xss.svg"
      },
      body: badSvg
    });
    assert.equal(badSvgRes.status, 422);

    // 3. ICO preserved cleanly even with .png filename mismatch
    const icoBuf = makeValidIcoBuffer(48, 48);
    const icoRes = await fetch(`${srv.baseUrl}/api/media/upload?category=app_logo`, {
      method: "POST",
      headers: {
        Authorization: "Bearer user-token",
        "Content-Type": "image/png",
        "X-OpenLib-Filename": "legacy.png"
      },
      body: icoBuf
    });
    assert.equal(icoRes.status, 201);
    const icoAsset = (await icoRes.json()).asset;
    assert.equal(icoAsset.outputFormat, "ico");
    assert.equal(icoAsset.width, 48);
    assert.equal(icoAsset.height, 48);

    // 4. Corrupt HTML disguised as PNG is blocked (422)
    const fakePngHtml = Buffer.from("<html><head><title>404 Not Found</title></head><body>Oops</body></html>", "utf8");
    const fakeRes = await fetch(`${srv.baseUrl}/api/media/upload?category=app_logo`, {
      method: "POST",
      headers: {
        Authorization: "Bearer user-token",
        "Content-Type": "image/png",
        "X-OpenLib-Filename": "olive.png"
      },
      body: fakePngHtml
    });
    assert.equal(fakeRes.status, 422);

    // 5. Quarantined Firebase Storage URL resolves safely as quarantined
    const oliveFirebaseUrl = "https://firebasestorage.googleapis.com/v0/b/openlib-f7bf1.firebasestorage.app/o/logos%2Folive_1793646531586.png?alt=media";
    assert.equal(extractFirebaseStoragePath(oliveFirebaseUrl), "logos/olive_1793646531586.png");
    const resolveRes = await fetch(`${srv.baseUrl}/api/media/resolve?url=${encodeURIComponent(oliveFirebaseUrl)}`);
    assert.equal(resolveRes.status, 200);
    const resolveData = await resolveRes.json();
    assert.equal(resolveData.quarantined, true);
    assert.equal(resolveData.mapped, false);
    assert.equal(resolveData.publicUrl, "");

    // 6. Quarantine list restricted to moderators/admins
    const qUser = await fetch(`${srv.baseUrl}/api/media/quarantine`, { headers: { Authorization: "Bearer user-token" } });
    assert.equal(qUser.status, 403);
    const qAdmin = await fetch(`${srv.baseUrl}/api/media/quarantine`, { headers: { Authorization: "Bearer admin-token" } });
    assert.equal(qAdmin.status, 200);
    const qData = await qAdmin.json();
    assert.equal(qData.items[0].objectName, "logos/olive_1793646531586.png");
  } finally {
    await srv.close();
  }
});

test("Stage G authorization, replacement, safe deletion, legacy URL mapping, and rate limiting", async () => {
  const platform = makeMockMediaPlatform();
  const srv = await startServer(platform, { maxUploadsPerWindow: 3, rateWindowMs: 60_000 });
  try {
    const pngBuf = await sharp({
      create: { width: 256, height: 256, channels: 4, background: { r: 10, g: 180, b: 100, alpha: 1 } }
    }).png().toBuffer();

    // Anonymous rejected (401)
    const anonUp = await fetch(`${srv.baseUrl}/api/media/upload?category=app_logo`, { method: "POST", body: pngBuf });
    assert.equal(anonUp.status, 401);

    // Non-moderator rejected for admin_upload (403)
    const modOnlyUp = await fetch(`${srv.baseUrl}/api/media/upload?category=admin_upload`, {
      method: "POST",
      headers: { Authorization: "Bearer user-token", "Content-Type": "image/png" },
      body: pngBuf
    });
    assert.equal(modOnlyUp.status, 403);

    // JSON base64 upload with legacyFirebasePath
    const legacyPath = "logos/sample_app_123.png";
    const upRes = await fetch(`${srv.baseUrl}/api/media/upload`, {
      method: "POST",
      headers: { Authorization: "Bearer user-token", "Content-Type": "application/json" },
      body: JSON.stringify({
        category: "app_logo",
        filename: "sample.png",
        mimeType: "image/png",
        legacyFirebasePath: legacyPath,
        dataBase64: pngBuf.toString("base64")
      })
    });
    assert.equal(upRes.status, 201);
    const { asset } = await upRes.json();
    const initialObjectCount = platform.r2.objects.size;
    assert.ok(initialObjectCount >= 6); // thumb/medium/original x avif/webp

    // Resolve legacy URL -> returns mapped R2 asset URL
    const legacyUrl = "https://firebasestorage.googleapis.com/v0/b/openlib-f7bf1.firebasestorage.app/o/logos%2Fsample_app_123.png?alt=media&token=abc";
    const mapRes = await fetch(`${srv.baseUrl}/api/media/resolve?url=${encodeURIComponent(legacyUrl)}`);
    const mapJson = await mapRes.json();
    assert.equal(mapJson.mapped, true);
    assert.equal(mapJson.publicUrl, asset.publicUrl);

    // Other user cannot replace or delete (403)
    const forbiddenReplace = await fetch(`${srv.baseUrl}/api/media/${asset.id}`, {
      method: "PUT",
      headers: { Authorization: "Bearer other-token", "Content-Type": "image/png" },
      body: pngBuf
    });
    assert.equal(forbiddenReplace.status, 403);

    const forbiddenDelete = await fetch(`${srv.baseUrl}/api/media/${asset.id}`, {
      method: "DELETE",
      headers: { Authorization: "Bearer other-token" }
    });
    assert.equal(forbiddenDelete.status, 403);

    // Replace media cleanly -> cleans obsolete R2 keys
    const pngBuf2 = await sharp({
      create: { width: 300, height: 300, channels: 4, background: { r: 220, g: 50, b: 80, alpha: 1 } }
    }).png().toBuffer();
    const repRes = await fetch(`${srv.baseUrl}/api/media/${asset.id}`, {
      method: "PUT",
      headers: { Authorization: "Bearer user-token", "Content-Type": "image/png", "X-OpenLib-Filename": "sample-v2.png" },
      body: pngBuf2
    });
    assert.equal(repRes.status, 200);
    const replacedAsset = (await repRes.json()).asset;
    assert.notEqual(replacedAsset.r2ObjectKey, asset.r2ObjectKey);
    assert.equal(platform.r2.objects.has(asset.r2ObjectKey), false);
    assert.equal(platform.r2.objects.has(replacedAsset.r2ObjectKey), true);

    // Safe deletion blocks when app references URL (409)
    platform.apps.set("app-ref-test", { id: "app-ref-test", logo: replacedAsset.publicUrl, screenshots: [] });
    const blockedDel = await fetch(`${srv.baseUrl}/api/media/${asset.id}`, {
      method: "DELETE",
      headers: { Authorization: "Bearer user-token" }
    });
    assert.equal(blockedDel.status, 409);

    // Remove app reference -> deletion succeeds and cleans all R2 objects + media_assets row
    platform.apps.delete("app-ref-test");
    const okDel = await fetch(`${srv.baseUrl}/api/media/${asset.id}`, {
      method: "DELETE",
      headers: { Authorization: "Bearer user-token" }
    });
    assert.equal(okDel.status, 200);
    assert.equal(platform.r2.objects.size, 0);
    assert.equal(platform.mediaAssets.size, 0);

    // Rate limit enforcement (3 uploads already performed in window -> 4th triggers 429)
    const up3 = await fetch(`${srv.baseUrl}/api/media/upload?category=app_logo`, {
      method: "POST",
      headers: { Authorization: "Bearer user-token", "Content-Type": "image/png" },
      body: pngBuf
    });
    assert.equal(up3.status, 201);

    const rateLimited = await fetch(`${srv.baseUrl}/api/media/upload?category=app_logo`, {
      method: "POST",
      headers: { Authorization: "Bearer user-token", "Content-Type": "image/png" },
      body: pngBuf
    });
    assert.equal(rateLimited.status, 429);
    assert.ok(rateLimited.headers.get("retry-after"));
  } finally {
    await srv.close();
  }
});

test("Stage G frontend compatibility facades route storage through backend and expose zero secrets", () => {
  const fbConfig = fs.readFileSync(path.resolve(__dirname, "..", "public", "firebase-config.js"), "utf8");
  const scriptJs = fs.readFileSync(path.resolve(__dirname, "..", "public", "script.js"), "utf8");

  assert.match(fbConfig, /\/api\/media\/upload/);
  assert.match(fbConfig, /\/api\/media\/resolve/);
  assert.match(fbConfig, /export async function uploadLogoToStorage/);
  assert.match(fbConfig, /export async function uploadScreenshotToStorage/);
  assert.match(fbConfig, /export async function replaceMediaAsset/);
  assert.match(fbConfig, /export async function deleteMediaAsset/);
  assert.match(fbConfig, /export async function resolveMediaUrl/);

  assert.doesNotMatch(fbConfig, /R2_ACCESS_KEY_ID|R2_SECRET_ACCESS_KEY|SUPABASE_SERVICE_ROLE_KEY|service_role/);
  assert.doesNotMatch(scriptJs, /R2_ACCESS_KEY_ID|R2_SECRET_ACCESS_KEY|SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(scriptJs, /\/api\/media\/file\//);
  assert.ok(fs.existsSync(path.resolve(__dirname, "..", "migration", "quarantined-media.json")));
});
