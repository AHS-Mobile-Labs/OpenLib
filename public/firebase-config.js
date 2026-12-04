// ── OpenLib Config & Supabase Backend Facade ───────────────────────────────────
// Fully backed by Supabase Auth/PostgreSQL + Cloudflare R2 via Node.js 22 APIs.
// Full original Firebase implementation preserved in firebase-config.rollback.js.

import { initSupabaseClient } from "./supabase-client.js";

const app = null;
const db = null;
const storage = null;
// Public app listings are safe to cache on the user's device. This keeps repeat
// homepage visits and route changes from re-reading the entire apps collection.
const APPS_CACHE_KEY = "openlib_apps_cache_v2";
const APPS_CACHE_TTL_MS = 30 * 60 * 1000;
const APPS_STALE_TTL_MS = 24 * 60 * 60 * 1000;
let appsMemoryCache = null;
let appsMemoryCacheAt = 0;
let appsFetchInFlight = null;

function canUseBrowserStorage() {
  return typeof window !== "undefined" && typeof localStorage !== "undefined";
}

function readAppsCache(maxAgeMs = APPS_CACHE_TTL_MS) {
  if (appsMemoryCache && Date.now() - appsMemoryCacheAt <= maxAgeMs) {
    return appsMemoryCache;
  }
  if (!canUseBrowserStorage()) return null;
  try {
    const raw = localStorage.getItem(APPS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.apps) || !parsed.savedAt) return null;
    if (Date.now() - parsed.savedAt > maxAgeMs) return null;
    appsMemoryCache = parsed.apps;
    appsMemoryCacheAt = parsed.savedAt;
    return parsed.apps;
  } catch (_) {
    return null;
  }
}

function writeAppsCache(nextApps) {
  appsMemoryCache = Array.isArray(nextApps) ? nextApps : [];
  appsMemoryCacheAt = Date.now();
  if (!canUseBrowserStorage()) return;
  try {
    localStorage.setItem(APPS_CACHE_KEY, JSON.stringify({
      savedAt: appsMemoryCacheAt,
      apps: appsMemoryCache
    }));
  } catch (_) {
    // Quota or private-mode storage failure: memory cache still helps this tab.
  }
}

export function getCachedAppsFromBrowser(maxAgeMs = APPS_STALE_TTL_MS) {
  return readAppsCache(maxAgeMs);
}

export function primeAppsCache(nextApps) {
  writeAppsCache(nextApps);
}

export function clearAppsCache() {
  appsMemoryCache = null;
  appsMemoryCacheAt = 0;
  if (!canUseBrowserStorage()) return;
  try { localStorage.removeItem(APPS_CACHE_KEY); } catch (_) {}
}

async function fetchAllAppsFromFirestore(options = {}) {
  const { bypassInflight = false } = options;
  if (appsFetchInFlight && !bypassInflight) return appsFetchInFlight;

  const headers = {};
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const request = fetch("/api/apps?limit=1000", {
    headers,
    credentials: "same-origin",
    cache: "no-store"
  })
    .then(async (res) => {
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || `Failed to load apps (${res.status})`);
      const nextApps = Array.isArray(payload.apps) ? payload.apps : [];
      writeAppsCache(nextApps);
      return nextApps;
    })
    .finally(() => {
      if (!bypassInflight) appsFetchInFlight = null;
    });

  if (bypassInflight) return request;
  appsFetchInFlight = request;
  return appsFetchInFlight;
}

export async function queryAppsCatalog(params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
  }
  const headers = {};
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`/api/apps?${qs.toString()}`, { headers, credentials: "same-origin", cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to query apps (${res.status})`);
  return data;
}

export function revalidateAppsCache() {
  return fetchAllAppsFromFirestore();
}

// ── Supabase Authentication Facade ──────────────────────────────────────────
const PENDING_LINK_KEY = "openlib_pending_account_link";
const POST_LOGIN_PATH_KEY = "openlib_post_login_path";
const GITHUB_OAUTH_UI_ENABLED = false;

let _clientOverride = null;
let _currentSession = null;
let _currentUser = null;
let _authSubscription = null;
const _authListeners = new Set();

export function isGitHubAuthEnabled() {
  return GITHUB_OAUTH_UI_ENABLED;
}

export function setSupabaseClientOverrideForTests(client) {
  _clientOverride = client;
  _currentSession = null;
  _currentUser = null;
  _authSubscription = null;
  _authListeners.clear();
}

async function getSupaClient() {
  if (_clientOverride) return _clientOverride;
  return await initSupabaseClient();
}

export function normalizeSupabaseUser(supaUser) {
  if (!supaUser || !supaUser.id) return null;
  const identities = Array.isArray(supaUser.identities) ? supaUser.identities : [];
  const providerData = identities
    .map((ident) => {
      const p = ident?.provider;
      if (p === "google") return { providerId: "google.com" };
      if (p === "github") return { providerId: "github.com" };
      return null;
    })
    .filter(Boolean);

  if (providerData.length === 0) {
    const fallback = supaUser.app_metadata?.providers || [];
    if (fallback.includes("google")) providerData.push({ providerId: "google.com" });
    if (fallback.includes("github")) providerData.push({ providerId: "github.com" });
  }

  return {
    id: supaUser.id,
    uid: supaUser.id,
    email: supaUser.email || "",
    emailVerified: Boolean(supaUser.email_confirmed_at),
    displayName: supaUser.user_metadata?.full_name || supaUser.user_metadata?.name || supaUser.email || "User",
    photoURL: supaUser.user_metadata?.avatar_url || supaUser.user_metadata?.picture || "",
    providerData,
    firebaseUid: supaUser.app_metadata?.firebase_uid || null
  };
}

function notifyAuthListeners(user) {
  for (const cb of _authListeners) {
    try {
      cb(user);
    } catch (err) {
      console.error("Auth state listener error:", err);
    }
  }
}

function setSessionState(session) {
  if (session?.expires_at && session.expires_at * 1000 <= Date.now()) {
    _currentSession = null;
    _currentUser = null;
    return null;
  }
  _currentSession = session || null;
  _currentUser = normalizeSupabaseUser(session?.user || null);
  return _currentUser;
}

export function getPendingLinkData() {
  return null;
}

export function clearPendingLinkData() {
  try {
    sessionStorage.removeItem(PENDING_LINK_KEY);
  } catch (_) {}
}

function buildOAuthRedirectUrl() {
  if (typeof window === "undefined") return "http://localhost:3000/auth/callback";
  const currentPath = window.location.pathname + window.location.search + window.location.hash;
  if (!currentPath.startsWith("/auth/callback")) {
    try {
      sessionStorage.setItem(POST_LOGIN_PATH_KEY, currentPath || "/");
    } catch (_) {}
  }
  return `${window.location.origin}/auth/callback`;
}

export function consumePostLoginPath() {
  if (typeof window === "undefined") return "/";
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
  if (typeof window === "undefined") return null;
  const url = new URL(window.location.href);
  const errorCode = url.searchParams.get("error");
  const errorDesc = url.searchParams.get("error_description");
  const isCallbackPath = url.pathname === "/auth/callback";
  const hasCode = url.searchParams.has("code");

  if (errorCode || errorDesc) {
    if (isCallbackPath) {
      window.history.replaceState(null, "", consumePostLoginPath());
    } else {
      url.searchParams.delete("error");
      url.searchParams.delete("error_description");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
    const err = new Error(errorDesc || errorCode || "OAuth sign-in failed");
    err.code = errorCode || "auth/oauth-callback-error";
    throw err;
  }

  const client = await getSupaClient();
  const { data, error } = await client.auth.getSession();

  if (isCallbackPath || hasCode) {
    window.history.replaceState(null, "", consumePostLoginPath());
  }

  if (error) {
    const err = new Error(error.message || "Failed to restore OAuth session");
    err.code = "auth/oauth-session-error";
    throw err;
  }

  const user = setSessionState(data?.session || null);
  if (hasCode && !user) {
    const err = new Error("OAuth callback completed without an active session.");
    err.code = "auth/oauth-no-session";
    throw err;
  }
  return user;
}

export async function signInWithGoogle() {
  const client = await getSupaClient();
  const redirectTo = buildOAuthRedirectUrl();
  const { error } = await client.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo,
      queryParams: { prompt: "select_account" }
    }
  });
  if (error) {
    const err = new Error(error.message || "Google sign-in failed");
    err.code = "auth/google-signin-failed";
    throw err;
  }
  return null;
}

export async function signInWithGitHub() {
  const err = new Error("GitHub OAuth is temporarily disabled pending identity-linking validation. Please sign in with Google.");
  err.code = "auth/provider-disabled";
  throw err;
}

export async function linkProviderToCurrentUser(providerId) {
  if (providerId === "github.com" && !GITHUB_OAUTH_UI_ENABLED) {
    const err = new Error("Connecting GitHub is temporarily disabled pending identity-linking validation.");
    err.code = "auth/provider-disabled";
    throw err;
  }
  const client = await getSupaClient();
  const { data } = await client.auth.getSession();
  const user = setSessionState(data?.session || null);
  if (!user) {
    const err = new Error("Sign in first before linking an additional provider.");
    err.code = "auth/requires-recent-login";
    throw err;
  }
  if (getLinkedProviders().includes(providerId)) {
    return user;
  }
  const { error } = await client.auth.linkIdentity({
    provider: providerId === "google.com" ? "google" : "github",
    options: { redirectTo: buildOAuthRedirectUrl() }
  });
  if (error) throw new Error(error.message);
  return user;
}

export function getLinkedProviders() {
  if (!_currentUser) return [];
  return (_currentUser.providerData || []).map((p) => p.providerId);
}

export async function signOutUser() {
  clearPendingLinkData();
  try {
    const client = await getSupaClient();
    const { error } = await client.auth.signOut();
    if (error) throw error;
  } catch (error) {
    console.error("Sign-out error:", error);
    throw new Error(error.message || "Sign-out failed");
  } finally {
    setSessionState(null);
    notifyAuthListeners(null);
  }
}

export function getCurrentUser() {
  return _currentUser;
}

export function getAccessToken() {
  if (!_currentSession) return null;
  if (_currentSession.expires_at && _currentSession.expires_at * 1000 <= Date.now()) {
    setSessionState(null);
    return null;
  }
  return _currentSession.access_token || null;
}

export async function refreshAccessToken() {
  const client = await getSupaClient();
  const { data, error } = await client.auth.getSession();
  if (error || !data?.session) {
    setSessionState(null);
    return null;
  }
  setSessionState(data.session);
  return data.session.access_token || null;
}

export function onUserAuthStateChanged(callback) {
  if (typeof callback !== "function") return () => {};
  _authListeners.add(callback);

  getSupaClient()
    .then(async (client) => {
      if (!_authSubscription) {
        const { data } = client.auth.onAuthStateChange((event, session) => {
          if (event === "SIGNED_OUT") {
            setSessionState(null);
            notifyAuthListeners(null);
            return;
          }
          const user = setSessionState(session);
          notifyAuthListeners(user);
        });
        _authSubscription = data?.subscription || null;
        return;
      }
      const { data } = await client.auth.getSession();
      callback(setSessionState(data?.session || null));
    })
    .catch((err) => {
      console.error("Supabase auth listener initialization failed:", err);
      callback(null);
    });

  return () => {
    _authListeners.delete(callback);
  };
}

const auth = {
  get currentUser() {
    return _currentUser;
  }
};

// ── Firestore Helpers ─────────────────────────────────────────────────────────

export async function submitReportToFirestore(appId, appName, reason, details, _userId) {
  const token = getAccessToken() || (await refreshAccessToken().catch(() => null));
  if (!token) throw new Error("Authentication required");
  const res = await fetch("/api/reports", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    credentials: "same-origin",
    body: JSON.stringify({ appId, appName, reason, details })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to submit report (${res.status})`);
  return data.report;
}

export async function submitAppToFirestore(payload, _userId) {
  const token = getAccessToken() || (await refreshAccessToken().catch(() => null));
  if (!token) throw new Error("Authentication required");
  const res = await fetch("/api/submissions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    credentials: "same-origin",
    body: JSON.stringify({ ...payload, ownerType: payload?.ownerType || "user" })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to submit app (${res.status})`);
  return data.submission;
}

// ── App CRUD ──────────────────────────────────────────────────────────────────

export async function getAllAppsFromFirestore(options = {}) {
  try {
    const {
      force = false,
      maxAgeMs = APPS_CACHE_TTL_MS,
      allowStale = true
    } = options;

    if (!force) {
      const fresh = readAppsCache(maxAgeMs);
      if (fresh) return fresh;

      const stale = allowStale ? readAppsCache(APPS_STALE_TTL_MS) : null;
      if (stale) {
        revalidateAppsCache().catch(() => {});
        return stale;
      }
    }

    return await fetchAllAppsFromFirestore({ bypassInflight: force });
  } catch (error) {
    console.error("Error getting apps:", error);
    return readAppsCache(APPS_STALE_TTL_MS) || [];
  }
}

export async function getAppFromFirestore(appId) {
  try {
    const cachedApps = readAppsCache(APPS_STALE_TTL_MS);
    const cachedApp = cachedApps?.find(app => app.id === appId);
    if (cachedApp) return cachedApp;

    const headers = {};
    const token = getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`/api/apps/${encodeURIComponent(appId)}`, {
      headers,
      credentials: "same-origin",
      cache: "no-store"
    });
    if (!res.ok) return null;
    const payload = await res.json().catch(() => ({}));
    const appData = payload.app || null;
    if (appData) {
      const existingApps = readAppsCache(APPS_STALE_TTL_MS);
      if (existingApps) {
        const idx = existingApps.findIndex(app => app.id === appId);
        const nextApps = idx >= 0
          ? existingApps.map(app => app.id === appId ? appData : app)
          : [appData, ...existingApps];
        writeAppsCache(nextApps);
      }
      return appData;
    }
    return null;
  } catch (error) {
    console.error("Error getting app:", error);
    return null;
  }
}

export async function updateAppCatalogEntry(appId, payload) {
  const token = getAccessToken() || (await refreshAccessToken().catch(() => null));
  if (!token) throw new Error("Authentication required");
  const res = await fetch(`/api/apps/${encodeURIComponent(appId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    credentials: "same-origin",
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to update app (${res.status})`);
  clearAppsCache();
  return data;
}

// ── Views ─────────────────────────────────────────────────────────────────────

export async function incrementAppViews(appId, userId) {
  if (!appId) return null;
  try {
    if (!userId) {
      const sessionKey = `view_${appId}`;
      try {
        if (sessionStorage.getItem(sessionKey)) return null;
        sessionStorage.setItem(sessionKey, "1");
      } catch (_) {}
    }

    const headers = {};
    const token = getAccessToken() || (await refreshAccessToken().catch(() => null));
    if (token) headers.Authorization = `Bearer ${token}`;

    await fetch(`/api/apps/${encodeURIComponent(appId)}/views`, {
      method: "POST",
      headers,
      credentials: "same-origin"
    });
    return null;
  } catch (error) {
    console.error("Error incrementing views:", error);
    return null;
  }
}

// ── Likes / Dislikes ──────────────────────────────────────────────────────────

export async function toggleVote(appId, userId, voteType) {
  if (!appId || !userId || !["like", "dislike"].includes(voteType)) {
    throw new Error("Invalid vote parameters");
  }
  try {
    const token = getAccessToken() || (await refreshAccessToken().catch(() => null));
    if (!token) throw new Error("Authentication required");
    const res = await fetch(`/api/apps/${encodeURIComponent(appId)}/vote`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      credentials: "same-origin",
      body: JSON.stringify({ type: voteType })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Failed to toggle vote (${res.status})`);
    clearAppsCache();
    return {
      action: data.action,
      type: data.action === "removed" ? voteType : data.type,
      likes: data.likes,
      dislikes: data.dislikes
    };
  } catch (error) {
    console.error("Error toggling vote:", error);
    throw error;
  }
}

export async function getUserVote(appId, userId) {
  if (!appId || !userId) return null;
  try {
    const token = getAccessToken() || (await refreshAccessToken().catch(() => null));
    if (!token) return null;
    const res = await fetch(`/api/apps/${encodeURIComponent(appId)}/vote`, {
      headers: { Authorization: `Bearer ${token}` },
      credentials: "same-origin",
      cache: "no-store"
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    return data.type || null;
  } catch (error) {
    console.error("Error getting user vote:", error);
    return null;
  }
}

// ── Seed Apps ─────────────────────────────────────────────────────────────────

export async function seedAppsToFirestore(appsArray) {
  let count = 0;
  const token = getAccessToken() || (await refreshAccessToken().catch(() => null));
  if (!token || !Array.isArray(appsArray)) return 0;
  for (const entry of appsArray) {
    try {
      const res = await fetch("/api/apps", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        credentials: "same-origin",
        body: JSON.stringify(entry)
      });
      if (res.ok) count += 1;
    } catch (_) {}
  }
  return count;
}

// ── Edit Requests (Pull-Request style) ────────────────────────────────────────

export async function submitEditRequest(appId, changes, _user) {
  const token = getAccessToken() || (await refreshAccessToken().catch(() => null));
  if (!token) throw new Error("Authentication required");
  const res = await fetch("/api/edit-requests", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    credentials: "same-origin",
    body: JSON.stringify({ appId, changes })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to submit edit request (${res.status})`);
  return data.editRequest?.id;
}

export async function getEditRequestsForApp(appId) {
  if (!appId) return [];
  try {
    const res = await fetch(`/api/apps/${encodeURIComponent(appId)}/edit-requests`, {
      credentials: "same-origin",
      cache: "no-store"
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => ({}));
    return data.editRequests || [];
  } catch (error) {
    console.error("Error getting edit requests:", error);
    return [];
  }
}

export async function getUserEditRequests(userId) {
  if (!userId) return [];
  try {
    const res = await fetch(`/api/users/${encodeURIComponent(userId)}/edit-requests`, {
      credentials: "same-origin",
      cache: "no-store"
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => ({}));
    return data.editRequests || [];
  } catch (error) {
    console.error("Error getting user edit requests:", error);
    return [];
  }
}

export { auth, db, app, storage };

// ── Storage: Cloudflare R2 + Sharp Upload Facade ─────────────────────────────
const LOGO_CONTENT_TYPES = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  avif: "image/avif"
};

async function assertSafeSvgLogo(file) {
  const svgText = await file.text();
  if (/<script\b|<foreignObject\b|<iframe\b|<embed\b|<object\b|\son[a-z]+\s*=|javascript:|vbscript:|data:text\/html/i.test(svgText)) {
    throw new Error("SVG logo contains active content. Remove scripts, event handlers, and embedded HTML.");
  }
}

async function uploadMediaToR2Backend(file, { category, appName = "", appId = "" } = {}) {
  const token = getAccessToken() || (await refreshAccessToken().catch(() => null));
  if (!token) throw new Error("Authentication required to upload media");

  const qs = new URLSearchParams({ category });
  if (appName) qs.set("appName", appName);
  if (appId) qs.set("appId", appId);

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
  return data.asset;
}

export async function uploadLogoToStorage(file, appName, opts = {}) {
  if (!file) throw new Error("Logo file is required");
  const ext = String(file.name || "").split(".").pop().toLowerCase();
  const contentType = LOGO_CONTENT_TYPES[ext];
  if (!contentType) throw new Error("Invalid file type. Use JPG, PNG, WebP, AVIF, ICO, or SVG.");
  if (file.size > 2 * 1024 * 1024) throw new Error("File too large. Max 2 MB.");
  if (ext === "svg") await assertSafeSvgLogo(file);
  const asset = await uploadMediaToR2Backend(file, {
    category: opts.category || "app_logo",
    appName,
    appId: opts.appId || ""
  });
  return opts.returnAsset ? asset : asset.publicUrl;
}

export async function uploadScreenshotToStorage(file, appName, index, opts = {}) {
  if (!file) throw new Error("Screenshot file is required");
  const allowed = ["image/jpeg", "image/png", "image/webp", "image/avif"];
  if (file.type && !allowed.includes(file.type)) {
    throw new Error(`Screenshot ${Number(index || 0) + 1}: Invalid file type. Use JPG, PNG, WebP, or AVIF.`);
  }
  if (file.size > 5 * 1024 * 1024) throw new Error(`Screenshot ${Number(index || 0) + 1}: File too large. Max 5 MB.`);
  const asset = await uploadMediaToR2Backend(file, {
    category: opts.category || "app_screenshot",
    appName,
    appId: opts.appId || ""
  });
  return opts.returnAsset ? asset : asset.publicUrl;
}

export async function replaceMediaAsset(mediaId, file, opts = {}) {
  const token = getAccessToken() || (await refreshAccessToken().catch(() => null));
  if (!token) throw new Error("Authentication required");
  const qs = new URLSearchParams();
  if (opts.category) qs.set("category", opts.category);
  const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}${qs.toString() ? `?${qs.toString()}` : ""}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": file.type || "application/octet-stream",
      "X-OpenLib-Filename": encodeURIComponent(file.name || "replacement.bin")
    },
    credentials: "same-origin",
    body: file
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Media replacement failed (${res.status})`);
  return data.asset;
}

export async function deleteMediaAsset(mediaId, { force = false } = {}) {
  const token = getAccessToken() || (await refreshAccessToken().catch(() => null));
  if (!token) throw new Error("Authentication required");
  const qs = force ? "?force=true" : "";
  const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}${qs}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
    credentials: "same-origin"
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Media deletion failed (${res.status})`);
  return data;
}

export async function resolveMediaUrl(url) {
  if (!url) return "";
  try {
    const res = await fetch(`/api/media/resolve?url=${encodeURIComponent(url)}`, {
      credentials: "same-origin",
      cache: "no-store"
    });
    if (!res.ok) return url;
    const data = await res.json().catch(() => ({}));
    if (data.quarantined) return "";
    return data.publicUrl || url;
  } catch (_) {
    return url;
  }
}
