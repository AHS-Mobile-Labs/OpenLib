const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const { loadDotEnvFile, loadConfig, validateConfig, getPublicConfig } = require("../server/config");
const { createAnonClient, createUserClient, createServiceClient } = require("../server/supabase");
const { createApp, resolvePublicFile } = require("../server/app");

const SYNTHETIC_ANON_KEY = "sb_anon_synthetic_test_key_value";
const SYNTHETIC_SERVICE_KEY = "sb_service_role_synthetic_secret_value";

test("loadConfig validates ports, backends, and isolates public config from secrets", () => {
  const cfg = loadConfig({
    SUPABASE_URL: "https://example.supabase.co/",
    SUPABASE_ANON_KEY: SYNTHETIC_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: SYNTHETIC_SERVICE_KEY,
    OPENLIB_BACKEND_PORT: "4100",
    OPENLIB_AUTH_BACKEND: "supabase",
    R2_SECRET_ACCESS_KEY: "r2_synthetic_secret"
  }, { allowProjectRefFallback: false });

  assert.equal(cfg.supabaseUrl, "https://example.supabase.co");
  assert.equal(cfg.port, 4100);
  assert.equal(validateConfig(cfg, { requireAnonKey: true, requireServiceRole: true }), true);

  const pub = getPublicConfig(cfg);
  const serialized = JSON.stringify(pub);
  assert.equal(pub.supabaseUrl, "https://example.supabase.co");
  assert.equal(pub.supabaseAnonKey, SYNTHETIC_ANON_KEY);
  assert.ok(!serialized.includes(SYNTHETIC_SERVICE_KEY));
  assert.ok(!serialized.includes("r2_synthetic_secret"));
  assert.equal("serviceRoleKey" in pub, false);
  assert.equal("r2" in pub, false);

  assert.throws(() => loadConfig({ OPENLIB_AUTH_BACKEND: "invalid" }), /Unsupported OPENLIB_AUTH_BACKEND/);
  assert.throws(() => loadConfig({ OPENLIB_BACKEND_PORT: "abc" }), /Invalid OPENLIB_BACKEND_PORT/);
});

test("loadDotEnvFile parses env files without overriding existing variables", () => {
  const tmpEnv = path.join("/tmp", `openlib-test-${process.pid}.env`);
  fs.writeFileSync(tmpEnv, "SUPABASE_URL='https://from-file.supabase.co'\nSUPABASE_ANON_KEY=file-anon\n");
  try {
    const target = { SUPABASE_URL: "https://already-set.supabase.co" };
    assert.equal(loadDotEnvFile(tmpEnv, target), true);
    assert.equal(target.SUPABASE_URL, "https://already-set.supabase.co");
    assert.equal(target.SUPABASE_ANON_KEY, "file-anon");
  } finally {
    fs.unlinkSync(tmpEnv);
  }
});

test("Supabase client factories enforce required credentials and role boundaries", () => {
  const cfg = loadConfig({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: SYNTHETIC_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: SYNTHETIC_SERVICE_KEY
  }, { allowProjectRefFallback: false });

  const anon = createAnonClient(cfg);
  const user = createUserClient(cfg, "synthetic.jwt.token");
  const service = createServiceClient(cfg);

  assert.ok(anon);
  assert.ok(user);
  assert.ok(service);
  assert.throws(() => createUserClient(cfg, ""), /Bearer accessToken is required/);
  assert.throws(
    () => createServiceClient({ ...cfg, serviceRoleKey: "" }),
    /Missing SUPABASE_SERVICE_ROLE_KEY/
  );
});

test("Node.js 22 HTTP server exposes safe config/health, vendor bundle, and blocks traversal/dotfiles", async () => {
  const cfg = loadConfig({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: SYNTHETIC_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: SYNTHETIC_SERVICE_KEY
  }, { allowProjectRefFallback: false });

  const server = createApp({ config: cfg });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.authBackend, "supabase");

    const pubRes = await fetch(`${baseUrl}/api/public-config`);
    assert.equal(pubRes.status, 200);
    const pubText = await pubRes.text();
    assert.ok(!pubText.includes(SYNTHETIC_SERVICE_KEY));
    const pubJson = JSON.parse(pubText);
    assert.equal(pubJson.supabaseAnonKey, SYNTHETIC_ANON_KEY);

    const vendorRes = await fetch(`${baseUrl}/vendor/supabase.js`);
    assert.equal(vendorRes.status, 200);
    assert.match(vendorRes.headers.get("content-type"), /javascript/);

    const clientModuleRes = await fetch(`${baseUrl}/supabase-client.js`);
    assert.equal(clientModuleRes.status, 200);

    const spaRes = await fetch(`${baseUrl}/app/bitwarden`);
    assert.equal(spaRes.status, 200);
    assert.match(spaRes.headers.get("content-type"), /text\/html/);

    const dotfileRes = await fetch(`${baseUrl}/.env`);
    assert.equal(dotfileRes.status, 403);

    const traversalRes = await fetch(`${baseUrl}/%2e%2e/server/config.js`);
    assert.ok([403, 404].includes(traversalRes.status));
    assert.equal(resolvePublicFile(path.resolve(__dirname, "..", "public"), "/../server/config.js").status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Node.js 22 HTTP server returns 503 for /api/public-config when anon key is unset", async () => {
  const cfg = loadConfig({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: ""
  }, { allowProjectRefFallback: false });

  const server = createApp({ config: cfg });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/public-config`);
    assert.equal(res.status, 503);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("public/supabase-client.js initializes PKCE browser client and public/ contains zero service_role references", async () => {
  const mod = await import("../public/supabase-client.js");
  mod.resetSupabaseClientForTests();

  let capturedArgs = null;
  const fakeSdk = {
    createClient(url, key, opts) {
      capturedArgs = { url, key, opts };
      return { auth: { getSession: async () => ({ data: { session: null } }) } };
    }
  };

  const client = await mod.initSupabaseClient({
    config: { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: SYNTHETIC_ANON_KEY },
    sdk: fakeSdk
  });

  assert.ok(client);
  assert.equal(capturedArgs.url, "https://example.supabase.co");
  assert.equal(capturedArgs.key, SYNTHETIC_ANON_KEY);
  assert.equal(capturedArgs.opts.auth.flowType, "pkce");
  assert.equal(capturedArgs.opts.auth.persistSession, true);

  // Verify no service_role key or secret references exist in public/
  const publicDir = path.resolve(__dirname, "..", "public");
  for (const name of ["supabase-client.js", "firebase-config.js", "firebase-db.js", "script.js"]) {
    const p = path.join(publicDir, name);
    if (!fs.existsSync(p)) continue;
    const text = fs.readFileSync(p, "utf8");
    assert.ok(!/service_role|SUPABASE_SERVICE_ROLE_KEY/i.test(text), `Unexpected service_role reference in public/${name}`);
  }
});
