import { initSupabaseClient } from "/supabase-client.js";

const POST_LOGIN_PATH_KEY = "openlib_post_login_path";
const CALLBACK_FAILURE_KEY = "openlib_callback_failure";
const LOGO_TYPES = new Set(["jpg", "jpeg", "png", "webp", "avif", "ico", "svg"]);

let _currentSession = null;
let _currentUser = null;
let _authSubscription = null;
const _authListeners = new Set();

function normalizeUser(supaUser) {
  if (!supaUser || !supaUser.id) return null;
  const rawIdentities = Array.isArray(supaUser.identities) ? supaUser.identities : [];
  const providerData = rawIdentities
    .map((ident) => {
      if (ident?.provider === "google") return { providerId: "google.com", id: ident.id || ident.identity_id };
      if (ident?.provider === "github") return { providerId: "github.com", id: ident.id || ident.identity_id };
      return null;
    })
    .filter(Boolean);
  if (!providerData.length) {
    const fallback = Array.isArray(supaUser.app_metadata?.providers) ? supaUser.app_metadata.providers : [];
    if (fallback.includes("google")) providerData.push({ providerId: "google.com" });
    if (fallback.includes("github")) providerData.push({ providerId: "github.com" });
  }
  return {
    id: supaUser.id,
    uid: supaUser.id,
    email: supaUser.email || "",
    emailVerified: Boolean(supaUser.email_confirmed_at),
    displayName: supaUser.user_metadata?.full_name || supaUser.user_metadata?.name || supaUser.user_metadata?.user_name || supaUser.email || "User",
    photoURL: supaUser.user_metadata?.avatar_url || supaUser.user_metadata?.picture || "",
    providerData,
    rawIdentities
  };
}

export function isGitHubAuthEnabled() {
  return Boolean(typeof window !== "undefined" && window.__OPENLIB_PUBLIC_CONFIG__?.githubOAuthEnabled === true);
}

function setSessionState(session) {
  if (session?.expires_at && session.expires_at * 1000 <= Date.now()) {
    _currentSession = null;
    _currentUser = null;
    return null;
  }
  _currentSession = session || null;
  _currentUser = normalizeUser(session?.user || null);
  return _currentUser;
}

function notifyAuthListeners(user) {
  for (const cb of _authListeners) {
    try { cb(user); } catch (_) {}
  }
}

function isRetryableAuthError(err) {
  if (!err) return false;
  const status = Number(err.status);
  if (status === 429 || status >= 500 || status === 0) return true;
  if (err.name === "AuthRetryableFetchError") return true;
  return /network|fetch|timeout|temporar|unavailable|502|503|504/i.test(err.message || "");
}

function clearAndNotifySignedOut() {
  setSessionState(null);
  notifyAuthListeners(null);
}

function buildRedirectUrl() {
  try { sessionStorage.removeItem(CALLBACK_FAILURE_KEY); } catch (_) {}
  const currentPath = window.location.pathname + window.location.search + window.location.hash;
  if (!currentPath.startsWith("/auth/callback")) {
    try { sessionStorage.setItem(POST_LOGIN_PATH_KEY, currentPath || "/"); } catch (_) {}
  }
  return `${window.location.origin}/auth/callback`;
}

export function consumePostLoginPath() {
  try {
    const next = sessionStorage.getItem(POST_LOGIN_PATH_KEY);
    sessionStorage.removeItem(POST_LOGIN_PATH_KEY);
    if (next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/auth/callback")) {
      return next;
    }
  } catch (_) {}
  return "/";
}

export async function completeRedirectSignIn() {
  const url = new URL(window.location.href);
  const errorCode = url.searchParams.get("error");
  const errorDesc = url.searchParams.get("error_description");
  const isCallbackPath = url.pathname === "/auth/callback";
  const hasCode = url.searchParams.has("code");

  if (errorCode || errorDesc) {
    if (isCallbackPath) {
      window.history.replaceState(null, "", url.pathname);
    } else {
      url.searchParams.delete("error");
      url.searchParams.delete("error_description");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
    const err = new Error(errorCode === "access_denied" ? "Sign-in was cancelled. You can try again." : "The identity provider could not complete sign-in. Please start again.");
    err.code = "auth/code-exchange";
    throw err;
  }

  try {
    const client = await initSupabaseClient();
    const { data, error } = hasCode
      ? await client.auth.exchangeCodeForSession(url.searchParams.get("code"))
      : await client.auth.getSession();
    if (!error && !data?.session && !isCallbackPath && !hasCode) return setSessionState(null);
    if (error || !data?.session || !data.session.access_token || !data.session.user?.id) {
      throw new Error("No valid Supabase session was returned");
    }
    const user = setSessionState(data.session);
    if (!user) throw new Error("The Supabase session has expired");
    return user;
  } catch (_) {
    const err = new Error("Sign-in could not be completed. Please start a new sign-in.");
    err.code = "auth/code-exchange";
    throw err;
  } finally {
    // An OAuth code is single-use. Remove it without consuming the intended destination.
    if (isCallbackPath || hasCode) {
      url.searchParams.delete("code");
      url.searchParams.delete("error");
      url.searchParams.delete("error_description");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
  }
}

export async function signInWithGoogle() {
  const client = await initSupabaseClient();
  const { error } = await client.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: buildRedirectUrl(),
      queryParams: { prompt: "select_account" }
    }
  });
  if (error) throw new Error(error.message || "Google sign-in failed");
}

export async function signInWithGitHub() {
  if (!isGitHubAuthEnabled()) {
    const err = new Error("GitHub sign-in is disabled on this environment.");
    err.code = "auth/provider-disabled";
    throw err;
  }
  const client = await initSupabaseClient();
  const { error } = await client.auth.signInWithOAuth({
    provider: "github",
    options: {
      redirectTo: buildRedirectUrl(),
      scopes: "read:user user:email"
    }
  });
  if (error) throw new Error(error.message || "GitHub sign-in failed");
}

export async function linkProviderToCurrentUser(providerId) {
  if (providerId === "github.com" && !isGitHubAuthEnabled()) {
    const err = new Error("GitHub linking is disabled on this environment.");
    err.code = "auth/provider-disabled";
    throw err;
  }
  const client = await initSupabaseClient();
  const { data } = await client.auth.getSession();
  const user = setSessionState(data?.session || null);
  if (!user) {
    const err = new Error("Sign in first before linking an additional provider.");
    err.code = "auth/requires-recent-login";
    throw err;
  }
  const provider = providerId === "google.com" ? "google" : "github";
  const { error } = await client.auth.linkIdentity({
    provider,
    options: {
      redirectTo: buildRedirectUrl(),
      ...(provider === "github" ? { scopes: "read:user user:email" } : {})
    }
  });
  if (error) {
    const msg = /already exists|already linked|conflict/i.test(error.message || "")
      ? `This ${provider === "github" ? "GitHub" : "Google"} identity is already linked to another OpenLib account.`
      : (error.message || `Could not link ${provider}`);
    throw new Error(msg);
  }
  return user;
}

export async function unlinkProviderFromCurrentUser(providerId) {
  const client = await initSupabaseClient();
  const { data, error: userError } = await client.auth.getUser();
  if (userError || !data?.user?.id || !Array.isArray(data.user.identities)) {
    throw new Error("Could not verify current sign-in methods. Please try again.");
  }
  const originalUid = data.user.id;
  const identities = data.user.identities;
  if (identities.length <= 1) {
    throw new Error("Cannot unlink your only remaining sign-in method.");
  }
  if (providerId !== "google.com" && providerId !== "github.com") throw new Error("Unsupported identity provider.");
  const targetName = providerId === "google.com" ? "google" : "github";
  const match = identities.find((i) => i.provider === targetName);
  if (!match) {
    throw new Error("That provider is not linked on the active Supabase session.");
  }
  const remaining = identities.filter((i) => i !== match);
  if (!isGitHubAuthEnabled() && remaining.every((i) => i.provider === "github")) {
    throw new Error("Keep Google connected while GitHub sign-in is disabled.");
  }
  const { error } = await client.auth.unlinkIdentity(match);
  if (error) throw new Error(error.message || "Could not unlink provider");
  try {
    const { data: verified, error: verifyError } = await client.auth.getUser();
    if (!verifyError && verified?.user?.id && verified.user.id !== originalUid) {
      clearAndNotifySignedOut();
      const mismatchErr = new Error("Your active session changed in another tab. Sign back into that account and retry account sync.");
      mismatchErr.code = "auth/session-changed";
      throw mismatchErr;
    }
    if (verifyError || verified?.user?.id !== originalUid || !Array.isArray(verified.user.identities)) {
      throw new Error("Could not verify remaining sign-in methods");
    }
    if (verified.user.identities.some((i) => i.provider === targetName) || verified.user.identities.length < 1) {
      throw new Error("The provider change could not be verified");
    }
    const { data: refreshed, error: sessionError } = await client.auth.getSession();
    if (!sessionError && refreshed?.session?.user?.id && refreshed.session.user.id !== originalUid) {
      clearAndNotifySignedOut();
      const mismatchErr = new Error("Your active session changed in another tab. Sign back into that account and retry account sync.");
      mismatchErr.code = "auth/session-changed";
      throw mismatchErr;
    }
    if (
      sessionError ||
      !refreshed?.session?.access_token ||
      !refreshed.session.user?.id ||
      (refreshed.session.expires_at && refreshed.session.expires_at * 1000 <= Date.now())
    ) {
      clearAndNotifySignedOut();
      throw new Error("The provider was removed, but your session expired or could not be refreshed.");
    }
    const updatedUser = setSessionState({ ...refreshed.session, user: verified.user });
    if (!updatedUser) {
      notifyAuthListeners(null);
      throw new Error("Could not refresh the session");
    }
    return updatedUser;
  } catch (innerErr) {
    if (innerErr?.code === "auth/session-changed") throw innerErr;
    const err = new Error("The provider may have been removed, but account verification did not finish. Retry account sync without unlinking again.");
    err.code = "auth/unlink-needs-reconciliation";
    throw err;
  }
}

export async function signOutUser() {
  try {
    const client = await initSupabaseClient();
    const { error } = await client.auth.signOut();
    if (error) throw error;
  } finally {
    setSessionState(null);
    notifyAuthListeners(null);
  }
}

export function getAccessToken() {
  if (!_currentSession) return null;
  if (_currentSession.expires_at && _currentSession.expires_at * 1000 <= Date.now()) {
    clearAndNotifySignedOut();
    return null;
  }
  return _currentSession.access_token || null;
}

export async function restoreCurrentSession() {
  const client = await initSupabaseClient();
  let userRes;
  let sessionRes;
  try {
    [userRes, sessionRes] = await Promise.all([
      client.auth.getUser(),
      client.auth.getSession()
    ]);
  } catch (err) {
    if (isRetryableAuthError(err)) {
      const tempErr = new Error("Could not verify your session right now. Please retry.");
      tempErr.code = "auth/verification-unavailable";
      throw tempErr;
    }
    clearAndNotifySignedOut();
    return null;
  }
  const { data: userData, error: userError } = userRes || {};
  const { data, error } = sessionRes || {};
  if (userError && isRetryableAuthError(userError)) {
    const tempErr = new Error("Could not verify your session right now. Please retry.");
    tempErr.code = "auth/verification-unavailable";
    throw tempErr;
  }
  if (userError || !userData?.user?.id || error || !data?.session?.access_token || !data.session.user?.id) {
    clearAndNotifySignedOut();
    return null;
  }
  if (data.session.user.id !== userData.user.id) {
    clearAndNotifySignedOut();
    return null;
  }
  const session = { ...data.session, user: userData.user };
  const user = setSessionState(session);
  if (!user) {
    notifyAuthListeners(null);
    return null;
  }
  return { user, session };
}

export async function refreshAccessToken() {
  const client = await initSupabaseClient();
  const { data, error } = await client.auth.getSession();
  if (error || !data?.session) {
    clearAndNotifySignedOut();
    return null;
  }
  const user = setSessionState(data.session);
  if (!user) {
    notifyAuthListeners(null);
    return null;
  }
  return data.session.access_token || null;
}

export function onUserAuthStateChanged(callback) {
  if (typeof callback !== "function") return () => {};
  _authListeners.add(callback);

  initSupabaseClient()
    .then(async (client) => {
      if (!_authSubscription) {
        const { data } = client.auth.onAuthStateChange((event, session) => {
          if (event === "SIGNED_OUT") {
            setSessionState(null);
            notifyAuthListeners(null);
            return;
          }
          notifyAuthListeners(setSessionState(session));
        });
        _authSubscription = data?.subscription || null;
        return;
      }
      const { data } = await client.auth.getSession();
      callback(setSessionState(data?.session || null));
    })
    .catch(() => {
      callback(null);
    });

  return () => _authListeners.delete(callback);
}

async function uploadMedia(file, { category, appName = "" }) {
  const token = getAccessToken() || (await refreshAccessToken().catch(() => null));
  if (!token) throw new Error("Authentication required to upload media");

  const qs = new URLSearchParams({ category });
  if (appName) qs.set("appName", appName);

  const res = await fetch(`/api/media/upload?${qs.toString()}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": file.type || "application/octet-stream",
      "X-OpenLib-Filename": encodeURIComponent(file.name || "upload.bin")
    },
    credentials: "same-origin",
    body: file
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Media upload failed (${res.status})`);
  return data.asset.publicUrl;
}

export async function uploadLogoToStorage(file, appName) {
  const ext = String(file?.name || "").split(".").pop().toLowerCase();
  if (!LOGO_TYPES.has(ext)) throw new Error("Invalid logo file type. Use JPG, PNG, WebP, AVIF, ICO, or SVG.");
  if (file.size > 2 * 1024 * 1024) throw new Error("Logo file too large (max 2 MB).");
  if (ext === "svg") {
    const svgText = await file.text();
    if (/<script\b|<foreignObject\b|<iframe\b|<embed\b|<object\b|\son[a-z]+\s*=|javascript:|vbscript:|data:text\/html/i.test(svgText)) {
      throw new Error("SVG logo contains active content.");
    }
  }
  return uploadMedia(file, { category: "app_logo", appName });
}

export async function uploadScreenshotToStorage(file, appName, index) {
  const allowed = ["image/jpeg", "image/png", "image/webp", "image/avif"];
  if (file.type && !allowed.includes(file.type)) {
    throw new Error(`Screenshot ${Number(index || 0) + 1}: Invalid type. Use JPG, PNG, WebP, or AVIF.`);
  }
  if (file.size > 5 * 1024 * 1024) throw new Error(`Screenshot ${Number(index || 0) + 1}: File too large (max 5 MB).`);
  return uploadMedia(file, { category: "app_screenshot", appName });
}
