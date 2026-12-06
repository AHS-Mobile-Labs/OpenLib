import {
  isGitHubAuthEnabled,
  signInWithGoogle,
  signInWithGitHub,
  signOutUser,
  onUserAuthStateChanged,
  completeRedirectSignIn,
  restoreCurrentSession,
  consumePostLoginPath,
  getAccessToken,
  refreshAccessToken
} from "/js/core/supabase-facade.js";
import { escHtml, escUrl, showToast } from "/js/core/utils.js";

const GITHUB_SVG = `<svg class="ui-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 19c-4.3 1.4 -4.3 -2.5 -6 -3m12 5v-3.5c0 -1 .1 -1.4 -.5 -2c2.8 -.3 5.5 -1.4 5.5 -6a4.6 4.6 0 0 0 -1.3 -3.2a4.2 4.2 0 0 0 -.1 -3.2s-1.1 -.3 -3.5 1.3a12.3 12.3 0 0 0 -6.2 0c-2.4 -1.6 -3.5 -1.3 -3.5 -1.3a4.2 4.2 0 0 0 -.1 3.2a4.6 4.6 0 0 0 -1.3 3.2c0 4.6 2.7 5.7 5.5 6c-.6 .6 -.6 1.2 -.5 2v3.5"/></svg>`;

export function isGitHubOAuthEnabled() {
  return isGitHubAuthEnabled();
}

export function renderSignInButtonsHtml({ sizeClass = "" } = {}) {
  const cls = sizeClass ? ` ${sizeClass}` : "";
  const ghBtn = isGitHubAuthEnabled()
    ? `<button type="button" class="btn btn-secondary${cls} ol-github-signin-trigger">${GITHUB_SVG} Continue with GitHub</button>`
    : "";
  return `
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button type="button" class="btn btn-primary${cls} ol-google-signin-trigger">Continue with Google</button>
      ${ghBtn}
    </div>`;
}

export function bindSignInButtons(root = document) {
  root?.querySelectorAll(".ol-google-signin-trigger").forEach((btn) => {
    btn.addEventListener("click", () => handleGoogleSignIn(btn));
  });
  root?.querySelectorAll(".ol-github-signin-trigger").forEach((btn) => {
    btn.addEventListener("click", () => handleGitHubSignIn(btn));
  });
}

let _currentUser = null;
let _userRecord = null;
let _permissions = null;
let _authFlags = {};
let _authReady = false;
let _authError = null;
let _authLifetime = 0;
const _sessionLoads = new Map();
const _publishedFailureLoads = new WeakSet();
const _listeners = new Set();

function invalidateAuthLifetime() {
  _authLifetime += 1;
  _sessionLoads.clear();
}

function providerSignature(user) {
  if (!user) return "";
  const providers = (user.providerData || [])
    .map((p) => `${p?.providerId || ""}:${p?.id || ""}`)
    .filter(Boolean)
    .sort();
  return providers.join("|");
}

export function getAuthState() {
  return {
    user: _currentUser,
    userRecord: _userRecord,
    permissions: _permissions,
    authFlags: _authFlags,
    authReady: _authReady,
    authError: _authError
  };
}

export async function refreshAuthSession() {
  if (!_currentUser) {
    _userRecord = null;
    _permissions = null;
    _authFlags = {};
    return getAuthState();
  }
  const res = await apiFetch("/api/auth/session", { requireAuth: true });
  if (!res?.userRecord || res?.user?.id !== _currentUser.id) throw new Error("OpenLib session could not be verified.");
  _userRecord = res?.userRecord || null;
  _permissions = res?.permissions || null;
  _authFlags = res?.authFlags || {};
  renderAuthUI();
  for (const cb of _listeners) cb(getAuthState());
  return getAuthState();
}

export function onAuthChange(cb) {
  _listeners.add(cb);
  cb(getAuthState());
  return () => _listeners.delete(cb);
}

export async function getBearerToken() {
  return getAccessToken() || (await refreshAccessToken().catch(() => null));
}

export async function apiFetch(url, { method = "GET", body, requireAuth = false, token: explicitToken } = {}) {
  const token = explicitToken !== undefined ? explicitToken : await getBearerToken();
  if (requireAuth && !token) {
    const err = new Error("Please sign in to continue.");
    err.code = "auth/required";
    throw err;
  }
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url, {
    method,
    headers,
    credentials: "same-origin",
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function renderAuthUI() {
  const trigger = document.getElementById("auth-trigger");
  const iconWrap = document.getElementById("auth-icon");
  const label = document.getElementById("auth-label");
  const content = document.getElementById("auth-content");

  const drawerSignIn = document.getElementById("drawer-google-signin-btn");
  const drawerGithubSignIn = document.getElementById("drawer-github-signin-btn");
  const drawerSignOut = document.getElementById("drawer-signout-btn");
  const drawerProfile = document.getElementById("drawer-profile-link");
  const drawerAdmin = document.getElementById("drawer-admin-link");

  const role = _userRecord?.role || "user";
  const canModerate = ["maintainer", "openlib-team", "admin"].includes(role);

  if (_currentUser && _userRecord) {
    if (trigger) trigger.dataset.authState = "signed-in";
    if (label) label.textContent = _currentUser.displayName?.split(" ")[0] || "Account";
    if (iconWrap) {
      iconWrap.innerHTML = _currentUser.photoURL
        ? `<img class="auth-avatar" src="${escUrl(_currentUser.photoURL)}" alt="" width="22" height="22" referrerpolicy="no-referrer">`
        : `<img class="ui-icon" src="/assets/tabler-icons-3.44.0/icons/outline/user.svg" alt="" width="16" height="16" aria-hidden="true">`;
    }
    if (content) {
      content.innerHTML = `
        <div class="auth-dropdown-meta">
          <span class="auth-dropdown-name">${escHtml(_currentUser.displayName || "OpenLib User")}</span>
          <span class="auth-dropdown-email">${escHtml(_currentUser.email || "")}</span>
        </div>
        <a href="/profile" class="auth-dropdown-item" role="menuitem">
          <img class="ui-icon" src="/assets/tabler-icons-3.44.0/icons/outline/user.svg" alt="" width="16" height="16" aria-hidden="true"> Profile
        </a>
        ${canModerate ? `<a href="/admin" class="auth-dropdown-item" role="menuitem"><img class="ui-icon" src="/assets/tabler-icons-3.44.0/icons/outline/settings.svg" alt="" width="16" height="16" aria-hidden="true"> Admin Dashboard</a>` : ""}
        <button type="button" class="auth-dropdown-item" id="signout-btn" role="menuitem">
          <img class="ui-icon" src="/assets/tabler-icons-3.44.0/icons/outline/logout.svg" alt="" width="16" height="16" aria-hidden="true"> Sign out
        </button>`;
      document.getElementById("signout-btn")?.addEventListener("click", handleSignOut);
    }
    if (drawerSignIn) drawerSignIn.hidden = true;
    if (drawerGithubSignIn) drawerGithubSignIn.hidden = true;
    if (drawerSignOut) drawerSignOut.hidden = false;
    if (drawerProfile) drawerProfile.hidden = false;
    if (drawerAdmin) drawerAdmin.hidden = !canModerate;
  } else {
    const githubEnabled = isGitHubAuthEnabled();
    if (trigger) trigger.dataset.authState = "signed-out";
    if (label) label.textContent = "Account";
    if (iconWrap) {
      iconWrap.innerHTML = `<img class="ui-icon" src="/assets/tabler-icons-3.44.0/icons/outline/user.svg" alt="" width="16" height="16" aria-hidden="true">`;
    }
    if (content) {
      content.innerHTML = `
        <button type="button" class="auth-dropdown-item" id="google-signin-btn" role="menuitem">
          <img class="ui-icon" src="/assets/tabler-icons-3.44.0/icons/outline/user.svg" alt="" width="16" height="16" aria-hidden="true"> Continue with Google
        </button>
        ${githubEnabled ? `<button type="button" class="auth-dropdown-item" id="github-signin-btn" role="menuitem">${GITHUB_SVG} Continue with GitHub</button>` : ""}`;
      document.getElementById("google-signin-btn")?.addEventListener("click", (e) => handleGoogleSignIn(e.currentTarget));
      document.getElementById("github-signin-btn")?.addEventListener("click", (e) => handleGitHubSignIn(e.currentTarget));
    }
    if (drawerSignIn) drawerSignIn.hidden = false;
    if (drawerGithubSignIn) drawerGithubSignIn.hidden = !githubEnabled;
    if (drawerSignOut) drawerSignOut.hidden = true;
    if (drawerProfile) drawerProfile.hidden = true;
    if (drawerAdmin) drawerAdmin.hidden = true;
  }
}

async function startOAuthSignIn(providerLabel, signInFn, triggerBtn) {
  const btn = triggerBtn instanceof HTMLElement ? triggerBtn : null;
  const originalHtml = btn ? btn.innerHTML : null;
  if (btn) {
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    btn.textContent = `Connecting to ${providerLabel}...`;
  }
  try {
    await signInFn();
  } catch (err) {
    if (btn && originalHtml !== null) {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      btn.innerHTML = originalHtml;
    }
    showToast(err?.message || `Could not start ${providerLabel} sign-in.`);
  }
}

export async function handleGoogleSignIn(triggerBtn) {
  return startOAuthSignIn("Google", signInWithGoogle, triggerBtn);
}

export async function handleGitHubSignIn(triggerBtn) {
  return startOAuthSignIn("GitHub", signInWithGitHub, triggerBtn);
}

export async function handleSignOut() {
  try {
    await signOutUser();
    const alreadyCleared = _currentUser === null && _userRecord === null && _authReady && _authError === null;
    invalidateAuthLifetime();
    _currentUser = null;
    _userRecord = null;
    _permissions = null;
    _authFlags = {};
    _authError = null;
    if (!alreadyCleared) {
      _authReady = true;
      renderAuthUI();
      for (const cb of _listeners) cb(getAuthState());
    }
    showToast("Signed out");
  } catch (err) {
    showToast(err?.message || "Sign out failed.");
  }
}

function loadOpenLibSession(user) {
  if (!user?.id) return Promise.reject(new Error("A Supabase session is required."));
  const lifetime = _authLifetime;
  const loadKey = `${lifetime}:${user.id}`;
  if (_sessionLoads.has(loadKey)) return _sessionLoads.get(loadKey);
  const pending = (async () => {
    const attemptToken = await getBearerToken();
    if (!attemptToken) {
      const err = new Error("Please sign in to continue.");
      err.code = "auth/required";
      throw err;
    }
    let res;
    try {
      res = await apiFetch("/api/auth/session", { requireAuth: true, token: attemptToken });
    } catch (sessionErr) {
      if (sessionErr?.status === 403 && /not provisioned/i.test(sessionErr.message || "")) {
        if (_authLifetime !== lifetime || _currentUser?.id !== user.id) {
          const staleErr = new Error("The authenticated session changed during account setup.");
          staleErr.code = "auth/stale-session";
          throw staleErr;
        }
        res = await apiFetch("/api/auth/provision", { method: "POST", requireAuth: true, token: attemptToken });
      } else {
        throw sessionErr;
      }
    }
    if (!res?.userRecord || res?.user?.id !== user.id) throw new Error("OpenLib session could not be verified.");
    if (_authLifetime === lifetime && _currentUser?.id === user.id) {
      _userRecord = res.userRecord;
      _permissions = res.permissions || null;
      _authFlags = res.authFlags || {};
      _authError = null;
      _authReady = true;
      renderAuthUI();
      for (const cb of _listeners) cb(getAuthState());
    }
    return res;
  })().finally(() => {
    if (_sessionLoads.get(loadKey) === pending) {
      _sessionLoads.delete(loadKey);
    }
  });
  _sessionLoads.set(loadKey, pending);
  return pending;
}

function setActiveSessionUser(user) {
  if (_currentUser?.id !== user.id) {
    invalidateAuthLifetime();
    _userRecord = null;
    _permissions = null;
    _authFlags = {};
    _authReady = false;
  }
  _currentUser = user;
}

export async function completeOAuthCallback() {
  let user;
  try {
    user = await completeRedirectSignIn();
    if (!user || !getAccessToken()) throw new Error("A valid Supabase session is required.");
  } catch (err) {
    _authError = { kind: "exchange", message: err?.message || "Sign-in failed. Please start again." };
    throw Object.assign(new Error(_authError.message), { code: "auth/code-exchange" });
  }
  setActiveSessionUser(user);
  return finishOAuthProvisioning(user);
}

export async function retryOAuthProvisioning({ expectedUid } = {}) {
  let user;
  try {
    const restored = await restoreCurrentSession();
    user = restored?.user;
    if (!user || !getAccessToken()) throw new Error("No active Supabase session");
  } catch (err) {
    if (err?.code === "auth/verification-unavailable") {
      throw Object.assign(new Error(err.message), { code: "auth/provision-failed", uid: expectedUid || null });
    }
    throw Object.assign(new Error("Your sign-in session is missing or expired. Start a new sign-in."), { code: "auth/session-missing" });
  }
  if (expectedUid && user.id !== expectedUid) {
    throw Object.assign(
      new Error("A different account is signed in on this browser. Switch back to the original account to retry setup, or start a new sign-in."),
      { code: "auth/account-mismatch", expectedUid, actualUid: user.id }
    );
  }
  setActiveSessionUser(user);
  return finishOAuthProvisioning(user);
}

async function finishOAuthProvisioning(user) {
  const lifetime = _authLifetime;
  try {
    await loadOpenLibSession(user);
    if (_authLifetime !== lifetime || _currentUser?.id !== user.id || !_userRecord || !getAccessToken()) {
      throw new Error("The authenticated session changed during account setup.");
    }
    return consumePostLoginPath();
  } catch (_) {
    const message = "Your identity connected, but OpenLib could not finish account setup. Retry account setup using this session.";
    if (_authLifetime === lifetime && _currentUser?.id === user.id) {
      _authError = { kind: "provision", message };
    }
    throw Object.assign(new Error(message), { code: "auth/provision-failed", uid: user.id });
  }
}

export async function initAuth({ handleRedirect = true } = {}) {
  document.getElementById("google-signin-btn")?.addEventListener("click", (e) => handleGoogleSignIn(e.currentTarget));
  document.getElementById("github-signin-btn")?.addEventListener("click", (e) => handleGitHubSignIn(e.currentTarget));
  document.getElementById("drawer-google-signin-btn")?.addEventListener("click", (e) => handleGoogleSignIn(e.currentTarget));
  document.getElementById("drawer-github-signin-btn")?.addEventListener("click", (e) => handleGitHubSignIn(e.currentTarget));
  document.getElementById("drawer-signout-btn")?.addEventListener("click", handleSignOut);

  if (handleRedirect) completeRedirectSignIn().catch((err) => showToast(err?.message || "Authentication could not be completed."));

  onUserAuthStateChanged(async (user) => {
    const nextUserId = user?.id || null;
    const prevUserId = _currentUser?.id || null;
    const userChanged = prevUserId !== nextUserId;
    const providersChanged = !userChanged && providerSignature(_currentUser) !== providerSignature(user);
    if (userChanged || providersChanged) {
      invalidateAuthLifetime();
      _userRecord = null;
      _permissions = null;
      _authFlags = {};
      _authReady = false;
    } else if (!user && _authReady && _authError === null) {
      return;
    }
    const lifetime = _authLifetime;
    _currentUser = user;
    if (user) {
      if (!userChanged && !providersChanged && _authReady && _userRecord && _authError === null) {
        return;
      }
      const loadPromise = loadOpenLibSession(user);
      try {
        await loadPromise;
        return;
      } catch (err) {
        if (_authLifetime !== lifetime || _currentUser?.id !== user.id) return;
        if (_publishedFailureLoads.has(loadPromise)) return;
        _publishedFailureLoads.add(loadPromise);
        _userRecord = null;
        _permissions = null;
        _authFlags = {};
        _authError = { kind: "provision", message: "OpenLib could not verify account setup. Please retry." };
        if (window.location.pathname !== "/auth/callback") showToast(_authError.message);
      }
    } else {
      _userRecord = null;
      _permissions = null;
      _authFlags = {};
      _authError = null;
    }
    if (_authLifetime !== lifetime || (_currentUser?.id || null) !== nextUserId) return;
    _authReady = true;
    renderAuthUI();
    for (const cb of _listeners) cb(getAuthState());
  });
}
