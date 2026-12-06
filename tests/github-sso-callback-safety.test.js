const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { register } = require("node:module");

const publicUrl = pathToFileURL(path.join(process.cwd(), "public") + path.sep).href;
register(`data:text/javascript;base64,${Buffer.from(`
  export async function resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("/")) {
      const target = new URL(specifier.slice(1), ${JSON.stringify(publicUrl)});
      const page = context.parentURL && new URL(context.parentURL).searchParams.get("testPage");
      if (page) target.searchParams.set("testPage", page);
      return nextResolve(target.href, context);
    }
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
    assert.equal(await auth.retryOAuthProvisioning(), "/profile");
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

function mockCallbackBrowser(t) {
  const keys = ["window", "document", "fetch", "sessionStorage", "localStorage"];
  const previous = keys.map((key) => Object.getOwnPropertyDescriptor(global, key));
  t.after(() => keys.forEach((key, i) => {
    if (previous[i]) Object.defineProperty(global, key, previous[i]);
    else delete global[key];
  }));

  const destination = "/profile?tab=connections#providers";
  const marker = "openlib_callback_failure";
  const pathKey = "openlib_post_login_path";
  const values = new Map([[pathKey, destination]]);
  const origin = "https://www.openlib.online";
  const session = {
    access_token: "callback-test-token",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: "11111111-2222-4333-8444-555555555555", identities: [{ provider: "google" }] }
  };
  const redirects = [];
  const exchanges = [];
  const calls = [];
  let persistedSession = null;
  let restoreCalls = 0;
  let clients = 0;
  let failure = true;
  let repeatAuthEvents = false;
  let authListener;
  let onLoad;
  let onRetry;
  let markup = "";
  const location = { origin, href: origin + "/auth/callback?code=single-use", pathname: "/auth/callback", replace: (next) => redirects.push(next) };
  const status = {
    get innerHTML() { return markup; },
    set innerHTML(value) { markup = value; onRetry = undefined; },
    querySelectorAll() { return []; },
    querySelector(selector) {
      if (selector !== "#auth-callback-retry" || !markup.includes('id="auth-callback-retry"')) return null;
      return { addEventListener(event, callback) { assert.equal(event, "click"); onRetry = callback; } };
    }
  };
  global.sessionStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key)
  };
  global.document = {
    documentElement: { dataset: {} },
    getElementById: (id) => id === "auth-callback-status" ? status : null,
    addEventListener(event, callback) { if (event === "DOMContentLoaded") onLoad = callback; }
  };
  global.window = {
    location,
    history: { replaceState(_state, _title, next) { location.href = new URL(next, origin).href; } },
    __OPENLIB_PUBLIC_CONFIG__: { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "test-public", githubOAuthEnabled: false },
    supabase: { createClient() {
      clients++;
      return { auth: {
        async exchangeCodeForSession(code) {
          exchanges.push(code);
          persistedSession = session;
          return { data: { session }, error: null };
        },
        async getSession() {
          restoreCalls++;
          if (repeatAuthEvents) {
            authListener("SIGNED_IN", persistedSession);
            authListener("TOKEN_REFRESHED", persistedSession);
          }
          return { data: { session: persistedSession }, error: null };
        },
        onAuthStateChange(callback) {
          authListener = callback;
          return { data: { subscription: { unsubscribe() {} } } };
        }
      } };
    } }
  };
  function response(statusCode, body) {
    return { ok: statusCode < 400, status: statusCode, async json() { return body; } };
  }
  global.fetch = async (url, options) => {
    calls.push([url, options.method, options.headers.Authorization]);
    if (url === "/api/auth/session") return response(403, { error: "Account is not provisioned for OpenLib access" });
    assert.equal(url, "/api/auth/provision");
    if (failure) return response(503, { error: "Provisioning unavailable" });
    return response(200, { user: { id: session.user.id }, userRecord: { uid: session.user.id, role: "user" } });
  };
  const finish = () => new Promise((resolve) => setImmediate(resolve));
  return {
    values, marker, pathKey, destination, location, status, redirects, exchanges, calls,
    get restoreCalls() { return restoreCalls; },
    get clients() { return clients; },
    set failure(value) { failure = value; },
    set persistedSession(value) { persistedSession = value === "expired" ? { ...session, expires_at: 1 } : value; },
    async load(page) {
      markup = "";
      onRetry = undefined;
      const entry = new URL("js/pages/auth-callback-entry.js", publicUrl);
      entry.searchParams.set("testPage", page);
      await import(entry.href);
      onLoad();
      await finish();
    },
    async retry() {
      assert.equal(typeof onRetry, "function");
      onRetry();
      await finish();
    },
    repeatAuthEventsOnRestore() { repeatAuthEvents = true; },
    assertProvisionAttempts(count) {
      const attempt = [
        ["/api/auth/session", "GET", "Bearer callback-test-token"],
        ["/api/auth/provision", "POST", "Bearer callback-test-token"]
      ];
      assert.deepEqual(calls, Array.from({ length: count }, () => attempt).flat());
    }
  };
}

test("callback Retry restores the session after code removal and preserves recovery until provisioning succeeds", async (t) => {
  const browser = mockCallbackBrowser(t);
  await browser.load("click");
  assert.equal(new URL(browser.location.href).searchParams.has("code"), false);
  browser.assertProvisionAttempts(1);
  assert.deepEqual(browser.exchanges, ["single-use"]);
  assert.equal(browser.values.get(browser.marker), "provision");
  assert.deepEqual(browser.redirects, []);

  await browser.retry();
  assert.equal(browser.restoreCalls, 1);
  browser.assertProvisionAttempts(2);
  assert.deepEqual(browser.exchanges, ["single-use"]);
  assert.equal(browser.values.get(browser.marker), "provision");
  assert.equal(browser.values.get(browser.pathKey), browser.destination);
  assert.deepEqual(browser.redirects, []);

  browser.failure = false;
  await browser.retry();
  assert.equal(browser.restoreCalls, 2);
  browser.assertProvisionAttempts(3);
  assert.deepEqual(browser.exchanges, ["single-use"]);
  assert.equal(browser.values.has(browser.marker), false);
  assert.equal(browser.values.has(browser.pathKey), false);
  assert.deepEqual(browser.redirects, [browser.destination]);
});

test("callback reload restores the persisted session and provisions despite duplicate auth events", async (t) => {
  const browser = mockCallbackBrowser(t);
  await browser.load("reload-initial");
  assert.equal(browser.values.get(browser.marker), "provision");
  assert.equal(new URL(browser.location.href).search, "");
  assert.equal(browser.restoreCalls, 0);
  browser.assertProvisionAttempts(1);

  browser.failure = false;
  browser.repeatAuthEventsOnRestore();
  await browser.load("reload-restored");
  assert.equal(browser.clients, 2);
  assert.equal(browser.restoreCalls, 1);
  browser.assertProvisionAttempts(2);
  assert.deepEqual(browser.exchanges, ["single-use"]);
  assert.equal(browser.values.has(browser.marker), false);
  assert.equal(browser.values.has(browser.pathKey), false);
  assert.deepEqual(browser.redirects, [browser.destination]);
});

for (const state of ["missing", "expired"]) {
  test(`callback reload offers fresh sign-in when the session is ${state}`, async (t) => {
    const browser = mockCallbackBrowser(t);
    await browser.load(`${state}-initial`);
    browser.persistedSession = state === "missing" ? null : "expired";
    await browser.load(`${state}-reload`);
    assert.equal(browser.clients, 2);
    assert.equal(browser.restoreCalls, 1);
    browser.assertProvisionAttempts(1);
    assert.deepEqual(browser.exchanges, ["single-use"]);
    assert.match(browser.status.innerHTML, /Start a new sign-in/);
    assert.match(browser.status.innerHTML, /Continue with Google/);
    assert.equal(browser.values.get(browser.pathKey), browser.destination);
    assert.deepEqual(browser.redirects, []);
  });
}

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
