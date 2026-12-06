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
      async getUser() {
        if (mode === "null") return { data: { user: null }, error: null };
        return { data: { user: session.user }, error: null };
      },
      async getSession() {
        if (mode === "error") return { data: { session }, error: null }; // stale prior session must not mask failed exchange
        if (mode === "null") return { data: { session: null }, error: null };
        return { data: { session }, error: null };
      },
      async signOut() { return { error: null }; },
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

    // Already-provisioned session does not re-provision when initAuth receives duplicate events.
    await auth.initAuth({ handleRedirect: false });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(typeof authCallback, "function");
    mode = "delayed";
    authCallback("SIGNED_IN", session);
    authCallback("TOKEN_REFRESHED", session);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(provisionCalls, 2);

    // After sign-out, multiple auth notifications for the same UUID share a single in-flight provision.
    await auth.handleSignOut();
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
        async getUser() {
          return { data: { user: persistedSession?.user || null }, error: null };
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
  assert.deepEqual(JSON.parse(browser.values.get(browser.marker)), { kind: "provision", uid: "11111111-2222-4333-8444-555555555555" });
  assert.deepEqual(browser.redirects, []);

  await browser.retry();
  assert.equal(browser.restoreCalls, 1);
  browser.assertProvisionAttempts(2);
  assert.deepEqual(browser.exchanges, ["single-use"]);
  assert.deepEqual(JSON.parse(browser.values.get(browser.marker)), { kind: "provision", uid: "11111111-2222-4333-8444-555555555555" });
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
  assert.deepEqual(JSON.parse(browser.values.get(browser.marker)), { kind: "provision", uid: "11111111-2222-4333-8444-555555555555" });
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

test("auth lifetime isolates sign-out/re-sign-in and deduplicates listener notifications", async (t) => {
  const keys = ["window", "document", "fetch", "sessionStorage", "localStorage"];
  const previous = keys.map((key) => Object.getOwnPropertyDescriptor(global, key));
  t.after(() => keys.forEach((key, i) => {
    if (previous[i]) Object.defineProperty(global, key, previous[i]);
    else delete global[key];
  }));

  const user = { id: "11111111-2222-4333-8444-555555555555", email: "test@example.com", identities: [{ provider: "google", id: "g1" }] };
  const session1 = { access_token: "token-1", expires_at: Math.floor(Date.now() / 1000) + 3600, user };
  const session2 = { access_token: "token-2", expires_at: Math.floor(Date.now() / 1000) + 3600, user };
  let activeSession = session1;
  let authCallback;
  const resolvers = [];
  const fetchCalls = [];
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };

  global.sessionStorage = storage;
  global.localStorage = storage;
  global.document = { getElementById: () => null, documentElement: { dataset: {} } };
  global.window = {
    location: { href: "https://www.openlib.online/profile", pathname: "/profile", origin: "https://www.openlib.online", search: "", hash: "" },
    history: { replaceState() {} },
    __OPENLIB_PUBLIC_CONFIG__: { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "test-public", githubOAuthEnabled: false },
    supabase: { createClient() { return { auth: {
      async getUser() { return { data: { user: activeSession?.user || null }, error: null }; },
      async getSession() { return { data: { session: activeSession }, error: null }; },
      async signOut() {
        activeSession = null;
        if (authCallback) authCallback("SIGNED_OUT", null);
        return { error: null };
      },
      onAuthStateChange(cb) { authCallback = cb; return { data: { subscription: { unsubscribe() {} } } }; }
    } }; } }
  };
  global.fetch = async (url, options) => {
    fetchCalls.push([url, options.headers.Authorization]);
    return new Promise((resolve) => {
      const idx = resolvers.length;
      resolvers.push((role) => resolve({
        ok: true,
        status: 200,
        async json() { return { user: { id: user.id }, userRecord: { uid: user.id, role: role || `role-${idx}` } }; }
      }));
    });
  };

  const authUrl = new URL("js/core/auth.js", publicUrl);
  authUrl.searchParams.set("testPage", "lifetime-dedup");
  const auth = await import(authUrl.href);

  const notifications = [];
  auth.onAuthChange((state) => {
    if (state.authReady) notifications.push(state);
  });

  await auth.initAuth({ handleRedirect: false });
  await new Promise((resolve) => setImmediate(resolve));

  // First sign-in starts pending request #0.
  authCallback("SIGNED_IN", session1);
  authCallback("TOKEN_REFRESHED", session1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetchCalls.length, 1);

  // Sign out via the real SDK SIGNED_OUT transition while request #0 is still pending.
  await auth.handleSignOut();
  assert.equal((await global.window.supabase.createClient().auth.getSession()).data.session, null);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].user, null);

  activeSession = session2;
  authCallback("SIGNED_IN", session2);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetchCalls.length, 2);

  // Concurrent duplicate event in the new lifetime shares request #1 instead of starting #2.
  authCallback("TOKEN_REFRESHED", session2);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetchCalls.length, 2);

  // Old request #0 completes: must not overwrite state or notify listeners.
  resolvers[0]("stale-role");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(auth.getAuthState().userRecord, null);
  assert.equal(notifications.length, 1);

  // New request #1 completes: publishes final auth state exactly once.
  resolvers[1]("fresh-role");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(auth.getAuthState().userRecord.role, "fresh-role");
  assert.equal(notifications.length, 2);

  // Subsequent TOKEN_REFRESHED in the same completed lifetime does not re-notify listeners.
  authCallback("TOKEN_REFRESHED", session2);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetchCalls.length, 2);
  assert.equal(notifications.length, 2);
});

test("direct OAuth callback provisioning publishes the required auth state once", async (t) => {
  const keys = ["window", "document", "fetch", "sessionStorage", "localStorage"];
  const previous = keys.map((key) => Object.getOwnPropertyDescriptor(global, key));
  t.after(() => keys.forEach((key, i) => {
    if (previous[i]) Object.defineProperty(global, key, previous[i]);
    else delete global[key];
  }));

  const user = { id: "11111111-2222-4333-8444-555555555555", email: "test@example.com", identities: [{ provider: "google", id: "g1" }] };
  const session = { access_token: "direct-token", expires_at: Math.floor(Date.now() / 1000) + 3600, user };
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  global.sessionStorage = storage;
  global.localStorage = storage;
  global.document = { getElementById: () => null, documentElement: { dataset: {} } };
  global.window = {
    location: { href: "https://www.openlib.online/auth/callback?code=direct-code", pathname: "/auth/callback", origin: "https://www.openlib.online", search: "?code=direct-code", hash: "" },
    history: { replaceState() {} },
    __OPENLIB_PUBLIC_CONFIG__: { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "test-public", githubOAuthEnabled: false },
    supabase: { createClient() { return { auth: {
      async exchangeCodeForSession() { return { data: { session }, error: null }; },
      async getUser() { return { data: { user }, error: null }; },
      async getSession() { return { data: { session }, error: null }; },
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; }
    } }; } }
  };
  global.fetch = async (url) => {
    if (url === "/api/auth/session") {
      return { ok: true, status: 200, async json() { return { user: { id: user.id }, userRecord: { uid: user.id, role: "user" } }; } };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const authUrl = new URL("js/core/auth.js", publicUrl);
  authUrl.searchParams.set("testPage", "direct-callback-notify");
  const auth = await import(authUrl.href);

  const states = [];
  auth.onAuthChange((s) => { if (s.authReady) states.push(s); });
  await auth.completeOAuthCallback();
  assert.equal(states.length, 1);
  assert.equal(states[0].user.id, user.id);
  assert.equal(states[0].userRecord.role, "user");
});

test("cross-tab account switch between getUser() and getSession() rejects mismatched identity", async (t) => {
  const keys = ["window", "document", "sessionStorage", "localStorage"];
  const previous = keys.map((key) => Object.getOwnPropertyDescriptor(global, key));
  t.after(() => keys.forEach((key, i) => {
    if (previous[i]) Object.defineProperty(global, key, previous[i]);
    else delete global[key];
  }));

  const userA = {
    id: "11111111-2222-4333-8444-555555555555",
    email: "a@example.com",
    identities: [{ provider: "google", id: "g-a" }, { provider: "github", id: "gh-a" }]
  };
  const userAVerifiedUnlinked = {
    id: "11111111-2222-4333-8444-555555555555",
    email: "a@example.com",
    identities: [{ provider: "google", id: "g-a" }]
  };
  const sessionB = {
    access_token: "secret-token-b",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: "99999999-2222-4333-8444-555555555555", email: "b@example.com", identities: [{ provider: "google", id: "g-b" }] }
  };

  const sessionA = {
    access_token: "token-a",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: userA
  };
  let currentSession = sessionA;
  let getUserCalls = 0;
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  global.sessionStorage = storage;
  global.localStorage = storage;
  global.document = { getElementById: () => null, documentElement: { dataset: {} } };
  global.window = {
    location: { href: "https://www.openlib.online/profile", pathname: "/profile", origin: "https://www.openlib.online", search: "", hash: "" },
    history: { replaceState() {} },
    __OPENLIB_PUBLIC_CONFIG__: { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "test-public", githubOAuthEnabled: true },
    supabase: { createClient() { return { auth: {
      async getUser() {
        getUserCalls += 1;
        // Calls 1-3 (restoreCurrentSession x3): userA; Call 4 (unlink precheck): userA; Call 5 (unlink postcheck): userAVerifiedUnlinked
        return { data: { user: getUserCalls === 5 ? userAVerifiedUnlinked : userA }, error: null };
      },
      async getSession() { return { data: { session: currentSession }, error: null }; },
      async unlinkIdentity() { return { error: null }; },
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; }
    } }; } }
  };

  const facadeUrl = new URL("js/core/supabase-facade.js", publicUrl);
  facadeUrl.searchParams.set("testPage", "cross-tab-mismatch");
  const facade = await import(facadeUrl.href);

  const listenerEvents = [];
  facade.onUserAuthStateChanged((u) => listenerEvents.push(u));
  await new Promise((resolve) => setImmediate(resolve));
  listenerEvents.length = 0;

  // Establish active account A session first and confirm its token is present.
  const valid = await facade.restoreCurrentSession();
  assert.equal(valid.user.id, userA.id);
  assert.equal(facade.getAccessToken(), "token-a");

  // Simulate cross-tab switch to B in persisted session.
  currentSession = sessionB;
  const restored = await facade.restoreCurrentSession();
  assert.equal(restored, null);
  assert.equal(facade.getAccessToken(), null);
  assert.equal(listenerEvents.at(-1), null);

  // Restore A, confirm A's token is active, then simulate cross-tab switch to B during unlink.
  currentSession = sessionA;
  await facade.restoreCurrentSession();
  assert.equal(facade.getAccessToken(), "token-a");
  listenerEvents.length = 0;
  currentSession = sessionB;

  await assert.rejects(
    () => facade.unlinkProviderFromCurrentUser("github.com"),
    (err) => err.code === "auth/session-changed"
  );
  assert.equal(facade.getAccessToken(), null);
  assert.equal(listenerEvents.at(-1), null);
});

test("profile isolates per-user pending unlink records and clears obsolete retry after relink", async (t) => {
  const keys = ["window", "document", "fetch", "sessionStorage", "localStorage"];
  const previous = keys.map((key) => Object.getOwnPropertyDescriptor(global, key));
  t.after(() => keys.forEach((key, i) => {
    if (previous[i]) Object.defineProperty(global, key, previous[i]);
    else delete global[key];
  }));

  const uidA = "11111111-2222-4333-8444-555555555555";
  const uidB = "22222222-3333-4444-8555-666666666666";
  const values = new Map();
  const storage = {
    getItem: (k) => values.get(k) ?? null,
    setItem: (k, v) => values.set(k, String(v)),
    removeItem: (k) => values.delete(k)
  };

  let authChangeCb;
  let domReadyCb;
  let identityMsgHtml = "";
  let identityMsgHidden = true;
  const rootEl = {
    innerHTML: "",
    querySelector(sel) {
      if (sel === "#profile-identities-msg") {
        return {
          get hidden() { return identityMsgHidden; },
          set hidden(v) { identityMsgHidden = v; },
          className: "",
          get innerHTML() { return identityMsgHtml; },
          set innerHTML(v) { identityMsgHtml = v; },
          querySelector() { return null; }
        };
      }
      return null;
    },
    querySelectorAll() { return []; }
  };

  global.sessionStorage = storage;
  global.localStorage = storage;
  global.document = {
    documentElement: { dataset: {} },
    addEventListener(event, cb) { if (event === "DOMContentLoaded") domReadyCb = cb; },
    getElementById(id) {
      if (id === "profile-root") return rootEl;
      if (id === "ol-profile-bootstrap") return { textContent: "{}" };
      return null;
    }
  };
  global.window = {
    location: { href: "https://www.openlib.online/profile", pathname: "/profile", origin: "https://www.openlib.online", search: "", hash: "" },
    history: { replaceState() {} },
    __OPENLIB_PUBLIC_CONFIG__: { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "test-public", githubOAuthEnabled: true },
    supabase: { createClient() { return { auth: {
      async getUser() { return { data: { user: null }, error: null }; },
      async getSession() { return { data: { session: null }, error: null }; },
      onAuthStateChange(cb) { authChangeCb = cb; return { data: { subscription: { unsubscribe() {} } } }; }
    } }; } }
  };
  global.fetch = async (url) => {
    if (url.startsWith("/api/organizations")) return { ok: true, status: 200, async json() { return { organizations: [] }; } };
    if (url.startsWith("/api/apps")) return { ok: true, status: 200, async json() { return { apps: [] }; } };
    if (url.includes("/edit-requests")) return { ok: true, status: 200, async json() { return { editRequests: [] }; } };
    if (url === "/api/bookmarks") return { ok: true, status: 200, async json() { return { bookmarks: [] }; } };
    if (url.includes("/submissions")) return { ok: true, status: 200, async json() { return { submissions: [] }; } };
    if (url === "/api/auth/session") return { ok: true, status: 200, async json() { return { user: { id: uidA }, userRecord: { uid: uidA, role: "user", linkedProviders: ["google.com", "github.com"] } }; } };
    throw new Error(`Unexpected URL: ${url}`);
  };

  // Pre-seed per-user pending unlink records for uidA (github.com) and uidB (google.com)
  // without any tokens.
  values.set("openlib_pending_unlink_reconciliation", JSON.stringify({
    [uidA]: "github.com",
    [uidB]: "google.com"
  }));

  const profileUrl = new URL("js/pages/profile-entry.js", publicUrl);
  profileUrl.searchParams.set("testPage", "per-user-unlink");
  await import(profileUrl.href);
  domReadyCb();
  await new Promise((resolve) => setImmediate(resolve));

  // Case 1: uidA signs in with github.com still absent in Supabase -> retry remains shown, uidB untouched.
  identityMsgHtml = "";
  identityMsgHidden = true;
  await authChangeCb("SIGNED_IN", {
    access_token: "token-a",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: uidA, identities: [{ provider: "google", id: "g-a" }] }
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(identityMsgHidden, false);
  assert.match(identityMsgHtml, /Retry account sync/);
  const storedAfterAbsent = JSON.parse(values.get("openlib_pending_unlink_reconciliation"));
  assert.equal(storedAfterAbsent[uidA], "github.com");
  assert.equal(storedAfterAbsent[uidB], "google.com");

  // Case 2: uidA signs out and signs back in after relinking github.com in Supabase -> uidA's obsolete retry is cleared, uidB's remains.
  await authChangeCb("SIGNED_OUT", null);
  await new Promise((resolve) => setTimeout(resolve, 20));
  identityMsgHtml = "";
  identityMsgHidden = true;
  await authChangeCb("SIGNED_IN", {
    access_token: "token-a2",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: uidA, identities: [{ provider: "google", id: "g-a" }, { provider: "github", id: "gh-a" }] }
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(identityMsgHidden, true);
  assert.equal(identityMsgHtml, "");
  const storedAfterRelink = JSON.parse(values.get("openlib_pending_unlink_reconciliation"));
  assert.equal(storedAfterRelink[uidA], undefined);
  assert.equal(storedAfterRelink[uidB], "google.com");
  assert.equal(values.get("openlib_pending_unlink_reconciliation").includes("token"), false);
});

test("stale 403 session GET after account switch never POSTs provision with the new account's token", async (t) => {
  const keys = ["window", "document", "fetch", "sessionStorage", "localStorage"];
  const previous = keys.map((key) => Object.getOwnPropertyDescriptor(global, key));
  t.after(() => keys.forEach((key, i) => {
    if (previous[i]) Object.defineProperty(global, key, previous[i]);
    else delete global[key];
  }));

  const userA = { id: "11111111-2222-4333-8444-555555555555", email: "a@example.com", identities: [{ provider: "google", id: "g-a" }] };
  const userB = { id: "22222222-3333-4444-8555-666666666666", email: "b@example.com", identities: [{ provider: "google", id: "g-b" }] };
  const sessionA = { access_token: "token-a", expires_at: Math.floor(Date.now() / 1000) + 3600, user: userA };
  const sessionB = { access_token: "token-b", expires_at: Math.floor(Date.now() / 1000) + 3600, user: userB };
  let authCallback;
  let resolveGetA;
  const calls = [];
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };

  global.sessionStorage = storage;
  global.localStorage = storage;
  global.document = { getElementById: () => null, documentElement: { dataset: {} } };
  global.window = {
    location: { href: "https://www.openlib.online/profile", pathname: "/profile", origin: "https://www.openlib.online", search: "", hash: "" },
    history: { replaceState() {} },
    __OPENLIB_PUBLIC_CONFIG__: { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "test-public", githubOAuthEnabled: false },
    supabase: { createClient() { return { auth: {
      async getUser() { return { data: { user: userB }, error: null }; },
      async getSession() { return { data: { session: sessionB }, error: null }; },
      onAuthStateChange(cb) { authCallback = cb; return { data: { subscription: { unsubscribe() {} } } }; }
    } }; } }
  };
  global.fetch = async (url, options) => {
    calls.push([url, options.method || "GET", options.headers.Authorization]);
    if (url === "/api/auth/session" && options.headers.Authorization === "Bearer token-a") {
      return new Promise((resolve) => {
        resolveGetA = () => resolve({ ok: false, status: 403, async json() { return { error: "Account is not provisioned" }; } });
      });
    }
    if (url === "/api/auth/session" && options.headers.Authorization === "Bearer token-b") {
      return { ok: true, status: 200, async json() { return { user: { id: userB.id }, userRecord: { uid: userB.id, role: "user" } }; } };
    }
    throw new Error(`Unexpected fetch ${url} with ${options.headers.Authorization}`);
  };

  const authUrl = new URL("js/core/auth.js", publicUrl);
  authUrl.searchParams.set("testPage", "stale-provision-token");
  const auth = await import(authUrl.href);
  await auth.initAuth({ handleRedirect: false });
  await new Promise((resolve) => setImmediate(resolve));

  // Start A's session load (holds token-a in flight), then switch to B before A's GET returns 403.
  authCallback("SIGNED_IN", sessionA);
  await new Promise((resolve) => setImmediate(resolve));
  authCallback("SIGNED_IN", sessionB);
  await new Promise((resolve) => setImmediate(resolve));

  // Now A's GET returns 403: A must NOT POST /api/auth/provision (especially not with B's token-b).
  resolveGetA();
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(calls, [
    ["/api/auth/session", "GET", "Bearer token-a"],
    ["/api/auth/session", "GET", "Bearer token-b"]
  ]);
  assert.equal(auth.getAuthState().user.id, userB.id);
  assert.equal(auth.getAuthState().authError, null);
});

test("callback recovery binds to original account, preserves destination on mismatch, and handles temporary verification outage", async (t) => {
  const keys = ["window", "document", "fetch", "sessionStorage", "localStorage"];
  const previous = keys.map((key) => Object.getOwnPropertyDescriptor(global, key));
  t.after(() => keys.forEach((key, i) => {
    if (previous[i]) Object.defineProperty(global, key, previous[i]);
    else delete global[key];
  }));

  const uidA = "11111111-2222-4333-8444-555555555555";
  const uidB = "22222222-3333-4444-8555-666666666666";
  const sessionA = { access_token: "token-a", expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uidA, identities: [{ provider: "google" }] } };
  const sessionB = { access_token: "token-b", expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uidB, identities: [{ provider: "google" }] } };

  const values = new Map([["openlib_post_login_path", "/profile?tab=saved"]]);
  const redirects = [];
  let activeSession = sessionA;
  let verifyMode = "ok";
  let provisionFail = true;
  let onLoad;
  let onRetry;
  let markup = "";
  const location = { origin: "https://www.openlib.online", href: "https://www.openlib.online/auth/callback?code=code-a", pathname: "/auth/callback", replace: (u) => redirects.push(u) };
  const status = {
    get innerHTML() { return markup; },
    set innerHTML(v) { markup = v; onRetry = undefined; },
    querySelectorAll() { return []; },
    querySelector(sel) {
      if (sel === "#auth-callback-retry" && markup.includes('id="auth-callback-retry"')) {
        return { addEventListener(_e, cb) { onRetry = cb; } };
      }
      return null;
    }
  };
  global.sessionStorage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: (k) => values.delete(k) };
  global.localStorage = global.sessionStorage;
  global.document = {
    documentElement: { dataset: {} },
    getElementById: (id) => id === "auth-callback-status" ? status : null,
    addEventListener(e, cb) { if (e === "DOMContentLoaded") onLoad = cb; }
  };
  global.window = {
    location,
    history: { replaceState(_s, _t, next) { location.href = new URL(next, location.origin).href; } },
    __OPENLIB_PUBLIC_CONFIG__: { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "test-public", githubOAuthEnabled: false },
    supabase: { createClient() { return { auth: {
      async exchangeCodeForSession() { return { data: { session: sessionA }, error: null }; },
      async getUser() {
        if (verifyMode === "outage") return { data: { user: null }, error: { status: 503, message: "Service temporarily unavailable" } };
        return { data: { user: activeSession?.user || null }, error: null };
      },
      async getSession() { return { data: { session: activeSession }, error: null }; },
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; }
    } }; } }
  };
  global.fetch = async (url, options) => {
    if (url === "/api/auth/session") return { ok: false, status: 403, async json() { return { error: "Account is not provisioned" }; } };
    if (url === "/api/auth/provision") {
      assert.equal(options.headers.Authorization, "Bearer token-a");
      if (provisionFail) return { ok: false, status: 503, async json() { return { error: "DB down" }; } };
      return { ok: true, status: 200, async json() { return { user: { id: uidA }, userRecord: { uid: uidA, role: "user" } }; } };
    }
    throw new Error(`Unexpected fetch ${url}`);
  };

  const entry = new URL("js/pages/auth-callback-entry.js", publicUrl);
  entry.searchParams.set("testPage", "callback-binding");
  await import(entry.href);
  onLoad();
  await new Promise((resolve) => setImmediate(resolve));

  // Failure marker stores { kind: "provision", uid: uidA } without tokens.
  const saved = JSON.parse(values.get("openlib_callback_failure"));
  assert.deepEqual(saved, { kind: "provision", uid: uidA });
  assert.equal(values.get("openlib_post_login_path"), "/profile?tab=saved");

  // Cross-tab switch to B: retry must NOT provision B or consume A's destination.
  activeSession = sessionB;
  provisionFail = false;
  onRetry();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(markup, /Different account active/);
  assert.equal(values.get("openlib_post_login_path"), "/profile?tab=saved");
  assert.deepEqual(JSON.parse(values.get("openlib_callback_failure")), { kind: "provision", uid: uidA });
  assert.deepEqual(redirects, []);

  // Temporary Supabase verification outage: retry stays available, not misclassified as expired.
  activeSession = sessionA;
  verifyMode = "outage";
  onRetry();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(markup, /Account setup needs another try/);
  assert.equal(typeof onRetry, "function");
  assert.deepEqual(redirects, []);

  // Recovery succeeds once A is active and verified.
  verifyMode = "ok";
  onRetry();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(values.has("openlib_callback_failure"), false);
  assert.equal(values.has("openlib_post_login_path"), false);
  assert.deepEqual(redirects, ["/profile?tab=saved"]);
});

test("shared failed provisioning publishes once, same-user provider changes propagate, and stale failure never overwrites B", async (t) => {
  const keys = ["window", "document", "fetch", "sessionStorage", "localStorage"];
  const previous = keys.map((key) => Object.getOwnPropertyDescriptor(global, key));
  t.after(() => keys.forEach((key, i) => {
    if (previous[i]) Object.defineProperty(global, key, previous[i]);
    else delete global[key];
  }));

  const uidA = "11111111-2222-4333-8444-555555555555";
  const uidB = "22222222-3333-4444-8555-666666666666";
  const userAGoogle = { id: uidA, email: "a@example.com", identities: [{ provider: "google", id: "g-a" }] };
  const userADual = { id: uidA, email: "a@example.com", identities: [{ provider: "google", id: "g-a" }, { provider: "github", id: "gh-a" }] };
  const userB = { id: uidB, email: "b@example.com", identities: [{ provider: "google", id: "g-b" }] };
  const sessionAGoogle = { access_token: "token-a", expires_at: Math.floor(Date.now() / 1000) + 3600, user: userAGoogle };
  const sessionADual = { access_token: "token-a", expires_at: Math.floor(Date.now() / 1000) + 3600, user: userADual };
  const sessionB = { access_token: "token-b", expires_at: Math.floor(Date.now() / 1000) + 3600, user: userB };

  let authCallback;
  let failA = true;
  let linkedProviders = ["google.com"];
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };

  global.sessionStorage = storage;
  global.localStorage = storage;
  global.document = { getElementById: () => null, documentElement: { dataset: {} } };
  global.window = {
    location: { href: "https://www.openlib.online/profile", pathname: "/profile", origin: "https://www.openlib.online", search: "", hash: "" },
    history: { replaceState() {} },
    __OPENLIB_PUBLIC_CONFIG__: { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "test-public", githubOAuthEnabled: true },
    supabase: { createClient() { return { auth: {
      async getUser() { return { data: { user: userAGoogle }, error: null }; },
      async getSession() { return { data: { session: sessionAGoogle }, error: null }; },
      onAuthStateChange(cb) { authCallback = cb; return { data: { subscription: { unsubscribe() {} } } }; }
    } }; } }
  };
  let resolveSlowFailA;
  global.fetch = async (url, options) => {
    if (url === "/api/auth/session" && options.headers.Authorization === "Bearer token-a") {
      if (failA === "delayed") {
        return new Promise((resolve) => {
          resolveSlowFailA = () => resolve({ ok: false, status: 503, async json() { return { error: "Delayed failure" }; } });
        });
      }
      if (failA) return { ok: false, status: 503, async json() { return { error: "Temporary failure" }; } };
      return { ok: true, status: 200, async json() { return { user: { id: uidA }, userRecord: { uid: uidA, role: "user", linkedProviders } }; } };
    }
    if (url === "/api/auth/session" && options.headers.Authorization === "Bearer token-b") {
      return { ok: true, status: 200, async json() { return { user: { id: uidB }, userRecord: { uid: uidB, role: "user", linkedProviders: ["google.com"] } }; } };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const authUrl = new URL("js/core/auth.js", publicUrl);
  authUrl.searchParams.set("testPage", "shared-fail-and-provider-change");
  const auth = await import(authUrl.href);

  const readyStates = [];
  auth.onAuthChange((s) => { if (s.authReady) readyStates.push(s); });
  await auth.initAuth({ handleRedirect: false });
  await new Promise((resolve) => setImmediate(resolve));

  // Two duplicate auth events sharing one failed load publish the failure state only once.
  authCallback("SIGNED_IN", sessionAGoogle);
  authCallback("TOKEN_REFRESHED", sessionAGoogle);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(readyStates.length, 1);
  assert.equal(readyStates[0].authError.kind, "provision");

  // Retry succeeds, then same-user provider identity change reaches subscribers.
  failA = false;
  authCallback("SIGNED_IN", sessionAGoogle);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(readyStates.length, 2);
  assert.deepEqual(readyStates[1].userRecord.linkedProviders, ["google.com"]);

  linkedProviders = ["google.com", "github.com"];
  authCallback("USER_UPDATED", sessionADual);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(readyStates.length, 3);
  assert.deepEqual(readyStates[2].userRecord.linkedProviders, ["google.com", "github.com"]);

  // Stale callback failure for A cannot overwrite B's successful auth state.
  failA = "delayed";
  const pendingA = auth.completeOAuthCallback().catch((e) => e);
  await new Promise((resolve) => setTimeout(resolve, 10));
  authCallback("SIGNED_IN", sessionB);
  await new Promise((resolve) => setTimeout(resolve, 10));
  resolveSlowFailA();
  const errA = await pendingA;
  assert.equal(errA.code, "auth/provision-failed");
  assert.equal(auth.getAuthState().user.id, uidB);
  assert.equal(auth.getAuthState().authError, null);
});

test("expired session after completed unlink produces recoverable reconciliation state", async (t) => {
  const keys = ["window", "document", "sessionStorage", "localStorage"];
  const previous = keys.map((key) => Object.getOwnPropertyDescriptor(global, key));
  t.after(() => keys.forEach((key, i) => {
    if (previous[i]) Object.defineProperty(global, key, previous[i]);
    else delete global[key];
  }));

  const uidA = "11111111-2222-4333-8444-555555555555";
  const userA = { id: uidA, email: "a@example.com", identities: [{ provider: "google", id: "g-a" }, { provider: "github", id: "gh-a" }] };
  const userAUnlinked = { id: uidA, email: "a@example.com", identities: [{ provider: "google", id: "g-a" }] };
  const expiredSession = { access_token: "expired-token", expires_at: 1, user: userAUnlinked };
  let getUserCalls = 0;

  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  global.sessionStorage = storage;
  global.localStorage = storage;
  global.document = { getElementById: () => null, documentElement: { dataset: {} } };
  global.window = {
    location: { href: "https://www.openlib.online/profile", pathname: "/profile", origin: "https://www.openlib.online", search: "", hash: "" },
    history: { replaceState() {} },
    __OPENLIB_PUBLIC_CONFIG__: { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "test-public", githubOAuthEnabled: true },
    supabase: { createClient() { return { auth: {
      async getUser() { getUserCalls += 1; return { data: { user: getUserCalls === 1 ? userA : userAUnlinked }, error: null }; },
      async getSession() { return { data: { session: expiredSession }, error: null }; },
      async unlinkIdentity() { return { error: null }; },
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; }
    } }; } }
  };

  const facadeUrl = new URL("js/core/supabase-facade.js", publicUrl);
  facadeUrl.searchParams.set("testPage", "unlink-expired-session");
  const facade = await import(facadeUrl.href);

  await assert.rejects(
    () => facade.unlinkProviderFromCurrentUser("github.com"),
    (err) => err.code === "auth/unlink-needs-reconciliation"
  );
  assert.equal(facade.getAccessToken(), null);
});

test("legacy pending unlink format migrates and stale profile load cannot erase fresh pending unlink", async (t) => {
  const keys = ["window", "document", "fetch", "sessionStorage", "localStorage"];
  const previous = keys.map((key) => Object.getOwnPropertyDescriptor(global, key));
  t.after(() => keys.forEach((key, i) => {
    if (previous[i]) Object.defineProperty(global, key, previous[i]);
    else delete global[key];
  }));

  const uidA = "11111111-2222-4333-8444-555555555555";
  const values = new Map([
    ["openlib_pending_unlink_reconciliation", JSON.stringify({ uid: uidA, provider: "github.com" })]
  ]);
  const storage = {
    getItem: (k) => values.get(k) ?? null,
    setItem: (k, v) => values.set(k, String(v)),
    removeItem: (k) => values.delete(k)
  };

  let authChangeCb;
  let domReadyCb;
  let resolveSlowOrgs;
  let identityMsgHtml = "";
  let identityMsgHidden = true;
  let unlinkClickHandler;
  const rootEl = {
    innerHTML: "",
    querySelector(sel) {
      if (sel === "#profile-identities-msg") {
        return {
          get hidden() { return identityMsgHidden; },
          set hidden(v) { identityMsgHidden = v; },
          className: "",
          get innerHTML() { return identityMsgHtml; },
          set innerHTML(v) { identityMsgHtml = v; },
          querySelector() { return null; }
        };
      }
      return null;
    },
    querySelectorAll(sel) {
      if (sel === ".profile-unlink-provider-btn") {
        return [{ dataset: { provider: "github.com" }, disabled: false, addEventListener(_e, cb) { unlinkClickHandler = cb; } }];
      }
      return [];
    }
  };

  let orgCallCount = 0;
  let confirmOkHandler;
  const modalBody = {
    innerHTML: "",
    querySelector(sel) {
      if (sel === "#ol-confirm-ok") {
        return { addEventListener(_e, cb) { confirmOkHandler = cb; } };
      }
      return null;
    }
  };
  const modalDialog = { open: false, dataset: {}, classList: { toggle() {} }, showModal() { this.open = true; }, close() { this.open = false; }, addEventListener() {} };
  const modalTitle = { textContent: "" };
  global.sessionStorage = storage;
  global.localStorage = storage;
  global.document = {
    documentElement: { dataset: {} },
    addEventListener(event, cb) { if (event === "DOMContentLoaded") domReadyCb = cb; },
    getElementById(id) {
      if (id === "profile-root") return rootEl;
      if (id === "ol-profile-bootstrap") return { textContent: "{}" };
      if (id === "ol-modal-dialog") return modalDialog;
      if (id === "ol-dialog-title") return modalTitle;
      if (id === "ol-dialog-body") return modalBody;
      return null;
    }
  };
  global.window = {
    location: { href: "https://www.openlib.online/profile", pathname: "/profile", origin: "https://www.openlib.online", search: "", hash: "" },
    history: { replaceState() {} },
    confirm: () => true,
    __OPENLIB_PUBLIC_CONFIG__: { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "test-public", githubOAuthEnabled: true },
    supabase: { createClient() { return { auth: {
      async getUser() { return { data: { user: { id: uidA, identities: [{ provider: "google", id: "g-a" }, { provider: "github", id: "gh-a" }] } }, error: null }; },
      async getSession() { return { data: { session: null }, error: null }; },
      async unlinkIdentity() { return { error: null }; },
      onAuthStateChange(cb) { authChangeCb = cb; return { data: { subscription: { unsubscribe() {} } } }; }
    } }; } }
  };
  global.fetch = async (url) => {
    if (url.startsWith("/api/organizations")) {
      orgCallCount += 1;
      if (orgCallCount === 3) {
        return new Promise((resolve) => { resolveSlowOrgs = () => resolve({ ok: true, status: 200, async json() { return { organizations: [] }; } }); });
      }
      return { ok: true, status: 200, async json() { return { organizations: [] }; } };
    }
    if (url.startsWith("/api/apps")) return { ok: true, status: 200, async json() { return { apps: [] }; } };
    if (url.includes("/edit-requests")) return { ok: true, status: 200, async json() { return { editRequests: [] }; } };
    if (url === "/api/bookmarks") return { ok: true, status: 200, async json() { return { bookmarks: [] }; } };
    if (url.includes("/submissions")) return { ok: true, status: 200, async json() { return { submissions: [] }; } };
    if (url === "/api/auth/session") return { ok: true, status: 200, async json() { return { user: { id: uidA }, userRecord: { uid: uidA, role: "user", linkedProviders: ["google.com", "github.com"] } }; } };
    throw new Error(`Unexpected URL: ${url}`);
  };

  const profileUrl = new URL("js/pages/profile-entry.js", publicUrl);
  profileUrl.searchParams.set("testPage", "legacy-migrate-and-stale-load");
  await import(profileUrl.href);
  domReadyCb();
  await new Promise((resolve) => setImmediate(resolve));

  // Legacy { uid, provider } migrates to { [uid]: provider } and keeps retry when github.com is absent.
  await authChangeCb("SIGNED_IN", {
    access_token: "token-a",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: uidA, identities: [{ provider: "google", id: "g-a" }] }
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(JSON.parse(values.get("openlib_pending_unlink_reconciliation")), { [uidA]: "github.com" });
  assert.equal(identityMsgHidden, false);

  // Now clear pending, sign in with dual providers (load #2 renders unlink button), then start a slow load #3 and click unlink before #3 finishes.
  values.delete("openlib_pending_unlink_reconciliation");
  await authChangeCb("SIGNED_OUT", null);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await authChangeCb("SIGNED_IN", {
    access_token: "token-a2",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: uidA, identities: [{ provider: "google", id: "g-a" }, { provider: "github", id: "gh-a" }] }
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(typeof unlinkClickHandler, "function");

  // Start slow profile load #3 (with stale dual-provider snapshot) via refreshAuthSession().
  const authUrl = new URL("js/core/auth.js", publicUrl);
  authUrl.searchParams.set("testPage", "legacy-migrate-and-stale-load");
  const authMod = await import(authUrl.href);
  await authMod.refreshAuthSession();
  await new Promise((resolve) => setTimeout(resolve, 10));

  // Click unlink while slow profile load #3 is still awaiting /api/organizations; unlink fails and saves pending.
  const unlinkPromise = unlinkClickHandler();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(typeof confirmOkHandler, "function");
  confirmOkHandler();
  await unlinkPromise;
  assert.deepEqual(JSON.parse(values.get("openlib_pending_unlink_reconciliation")), { [uidA]: "github.com" });

  // Stale profile load #3 finishes with its old dual-provider snapshot: must NOT clear the fresh pending unlink.
  resolveSlowOrgs();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(JSON.parse(values.get("openlib_pending_unlink_reconciliation"))[uidA], "github.com");
});
