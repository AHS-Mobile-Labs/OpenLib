import {
  signInWithGoogle,
  signOutUser,
  onUserAuthStateChanged,
  completeRedirectSignIn,
  getAccessToken,
  refreshAccessToken
} from "/js/core/supabase-facade.js";
import { escHtml, escUrl, showToast } from "/js/core/utils.js";

let _currentUser = null;
let _userRecord = null;
let _permissions = null;
let _authFlags = {};
let _authReady = false;
const _listeners = new Set();

export function getAuthState() {
  return {
    user: _currentUser,
    userRecord: _userRecord,
    permissions: _permissions,
    authFlags: _authFlags,
    authReady: _authReady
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

export async function apiFetch(url, { method = "GET", body, requireAuth = false } = {}) {
  const token = await getBearerToken();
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
  const drawerSignOut = document.getElementById("drawer-signout-btn");
  const drawerProfile = document.getElementById("drawer-profile-link");
  const drawerAdmin = document.getElementById("drawer-admin-link");

  const role = _userRecord?.role || "user";
  const canModerate = ["maintainer", "openlib-team", "admin"].includes(role);

  if (_currentUser) {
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
    if (drawerSignOut) drawerSignOut.hidden = false;
    if (drawerProfile) drawerProfile.hidden = false;
    if (drawerAdmin) drawerAdmin.hidden = !canModerate;
  } else {
    if (trigger) trigger.dataset.authState = "signed-out";
    if (label) label.textContent = "Account";
    if (iconWrap) {
      iconWrap.innerHTML = `<img class="ui-icon" src="/assets/tabler-icons-3.44.0/icons/outline/user.svg" alt="" width="16" height="16" aria-hidden="true">`;
    }
    if (content) {
      content.innerHTML = `
        <button type="button" class="auth-dropdown-item" id="google-signin-btn" role="menuitem">
          <img class="ui-icon" src="/assets/tabler-icons-3.44.0/icons/outline/user.svg" alt="" width="16" height="16" aria-hidden="true"> Sign in with Google
        </button>`;
      document.getElementById("google-signin-btn")?.addEventListener("click", handleGoogleSignIn);
    }
    if (drawerSignIn) drawerSignIn.hidden = false;
    if (drawerSignOut) drawerSignOut.hidden = true;
    if (drawerProfile) drawerProfile.hidden = true;
    if (drawerAdmin) drawerAdmin.hidden = true;
  }
}

export async function handleGoogleSignIn() {
  try {
    await signInWithGoogle();
  } catch (err) {
    showToast(err?.message || "Could not start Google sign-in.");
  }
}

export async function handleSignOut() {
  try {
    await signOutUser();
    _currentUser = null;
    _userRecord = null;
    _permissions = null;
    _authFlags = {};
    renderAuthUI();
    for (const cb of _listeners) cb(getAuthState());
    showToast("Signed out");
  } catch (err) {
    showToast(err?.message || "Sign out failed.");
  }
}

export async function initAuth() {
  document.getElementById("google-signin-btn")?.addEventListener("click", handleGoogleSignIn);
  document.getElementById("drawer-google-signin-btn")?.addEventListener("click", handleGoogleSignIn);
  document.getElementById("drawer-signout-btn")?.addEventListener("click", handleSignOut);

  completeRedirectSignIn().catch((err) => {
    showToast(err?.message || "Authentication could not be completed.");
  });

  onUserAuthStateChanged(async (user) => {
    _currentUser = user;
    if (user) {
      try {
        const res = await apiFetch("/api/auth/session", { requireAuth: true });
        _userRecord = res?.userRecord || null;
        _permissions = res?.permissions || null;
        _authFlags = res?.authFlags || {};
      } catch (_) {
        _userRecord = null;
        _permissions = null;
        _authFlags = {};
      }
    } else {
      _userRecord = null;
      _permissions = null;
      _authFlags = {};
    }
    _authReady = true;
    renderAuthUI();
    for (const cb of _listeners) cb(getAuthState());
  });
}
