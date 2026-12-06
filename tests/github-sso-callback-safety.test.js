const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { register } = require("node:module");

const publicUrl = pathToFileURL(path.join(process.cwd(), "public") + path.sep).href;
register(`data:text/javascript;base64,${Buffer.from(`
  export async function resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("/")) return nextResolve(new URL(specifier.slice(1), ${JSON.stringify(publicUrl)}).href, context);
    return nextResolve(specifier, context);
  }
`).toString("base64")}`);

test("OAuth callback requires exchange and provisioning, retains recovery context, and deduplicates provisioning", async () => {
  const old = { window: global.window, document: global.document, fetch: global.fetch, sessionStorage: global.sessionStorage, localStorage: global.localStorage };
  const values = new Map([["openlib_post_login_path", "/profile"]]);
  let mode = "error";
  let provisionCalls = 0;
  let exchangeCalls = 0;
  let authCallback;
  let resolveProvision;
  const user = { id: "11111111-2222-4333-8444-555555555555", email: "test@example.com", identities: [{ provider: "google", id: "g1" }] };
  const session = { access_token: "test-token", expires_at: Math.floor(Date.now() / 1000) + 3600, user };
  const urlState = { href: "https://www.openlib.online/auth/callback?code=single-use", pathname: "/auth/callback", origin: "https://www.openlib.online", search: "?code=single-use", hash: "" };
  const storage = {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); }
  };
  const response = (status, body) => ({ ok: status < 400, status, async json() { return body; } });

  global.sessionStorage = storage;
  global.localStorage = storage;
  global.document = { getElementById() { return null; }, documentElement: { dataset: {} } };
  global.window = {
    location: urlState,
    history: { replaceState(_state, _title, next) { urlState.href = `${urlState.origin}${next}`; urlState.search = new URL(urlState.href).search; } },
    __OPENLIB_PUBLIC_CONFIG__: { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "test-public", githubOAuthEnabled: false },
    supabase: { createClient() { return { auth: {
      async exchangeCodeForSession(code) {
        exchangeCalls += 1;
        assert.equal(code, "single-use");
        if (mode === "error") return { data: { session: null }, error: { message: "PKCE verifier missing" } };
        if (mode === "null") return { data: { session: null }, error: null };
        return { data: { session }, error: null };
      },
      async getSession() {
        if (mode === "error") return { data: { session }, error: null }; // stale prior session must not mask failed exchange
        if (mode === "null") return { data: { session: null }, error: null };
        return { data: { session }, error: null };
      },
      onAuthStateChange(cb) { authCallback = cb; return { data: { subscription: { unsubscribe() {} } } }; }
    } }; } }
  };
  global.fetch = async (url) => {
    if (url === "/api/auth/session") return response(403, { error: "Account is not provisioned for OpenLib access" });
    if (url === "/api/auth/provision") {
      provisionCalls += 1;
      if (mode === "provision-error") return response(503, { error: "database unavailable" });
      if (mode === "delayed") return new Promise((resolve) => { resolveProvision = () => resolve(response(200, { user: { id: user.id }, userRecord: { uid: user.id, role: "user" } })); });
      return response(200, { user: { id: user.id }, userRecord: { uid: user.id, role: "user" } });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const auth = await import(pathToFileURL(path.join(process.cwd(), "public/js/core/auth.js")).href);
    await assert.rejects(() => auth.completeOAuthCallback(), (err) => err.code === "auth/code-exchange");
    assert.equal(exchangeCalls, 1);
    assert.equal(values.get("openlib_post_login_path"), "/profile");
    assert.equal(urlState.search, "");

    mode = "null";
    await assert.rejects(() => auth.completeOAuthCallback(), (err) => err.code === "auth/code-exchange");
    assert.equal(values.get("openlib_post_login_path"), "/profile");

    mode = "provision-error";
    urlState.href = `${urlState.origin}/auth/callback?code=single-use`;
    urlState.search = "?code=single-use";
    await assert.rejects(() => auth.completeOAuthCallback(), (err) => err.code === "auth/provision-failed");
    assert.equal(exchangeCalls, 2);
    assert.equal(values.get("openlib_post_login_path"), "/profile");
    assert.equal(auth.getAuthState().userRecord, null);

    mode = "success";
    assert.equal(await auth.completeOAuthCallback(), "/profile");
    assert.equal(values.has("openlib_post_login_path"), false);
    assert.equal(auth.getAuthState().userRecord.role, "user");

    // Multiple auth notifications for the same UUID share a single in-flight provision.
    await auth.initAuth({ handleRedirect: false });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(typeof authCallback, "function");
    mode = "delayed";
    authCallback("SIGNED_IN", session);
    authCallback("TOKEN_REFRESHED", session);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(provisionCalls, 3); // failed attempt, successful retry, one shared attempt
    resolveProvision();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(provisionCalls, 3);
  } finally {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete global[key]; else global[key] = value;
    }
  }
});

test("callback failure screen survives a reload and does not redirect", async () => {
  const old = { window: global.window, document: global.document, fetch: global.fetch, sessionStorage: global.sessionStorage, localStorage: global.localStorage };
  const values = new Map([["openlib_callback_failure", "exchange"], ["openlib_post_login_path", "/profile"]]);
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
  const statusBox = { innerHTML: "", querySelectorAll() { return []; }, querySelector() { return null; } };
  let onLoad;
  let redirects = 0;
  global.sessionStorage = storage;
  global.localStorage = storage;
  global.document = {
    documentElement: { dataset: {} },
    addEventListener(event, cb) { if (event === "DOMContentLoaded") onLoad = cb; },
    getElementById(id) { return id === "auth-callback-status" ? statusBox : null; }
  };
  global.window = {
    location: { href: "https://www.openlib.online/auth/callback", pathname: "/auth/callback", origin: "https://www.openlib.online", replace() { redirects++; } },
    __OPENLIB_PUBLIC_CONFIG__: { githubOAuthEnabled: false }
  };
  global.fetch = async () => ({ ok: true, status: 200, async json() { return { user: { id: "11111111-2222-4333-8444-555555555555" }, userRecord: { role: "user" } }; } });
  try {
    await import(pathToFileURL(path.join(process.cwd(), "public/js/pages/auth-callback-entry.js")).href);
    onLoad();
    assert.match(statusBox.innerHTML, /Sign-in could not be completed/);
    assert.match(statusBox.innerHTML, /Start a new sign-in/);
    assert.equal(redirects, 0);
    onLoad();
    assert.match(statusBox.innerHTML, /Sign-in could not be completed/);
    assert.equal(values.get("openlib_post_login_path"), "/profile");
    assert.equal(redirects, 0);
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete global[key]; else global[key] = value;
    }
  }
});
