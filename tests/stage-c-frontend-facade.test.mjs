import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";

// Stub external Firebase CDN ESM imports (Firestore/Storage used until Stages D/G) so Node can execute public/firebase-config.js directly
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("https://www.gstatic.com/firebasejs/")) {
      return { shortCircuit: true, url: `data:text/javascript,export function initializeApp(){return {};} export function getFirestore(){return {};} export function getStorage(){return {};} export const collection=()=>{}; export const addDoc=()=>{}; export const query=()=>{}; export const where=()=>{}; export const getDocs=()=>{}; export const updateDoc=()=>{}; export const doc=()=>{}; export const setDoc=()=>{}; export const getDoc=()=>{}; export const orderBy=()=>{}; export const limit=()=>{}; export const increment=()=>{}; export const runTransaction=()=>{}; export const ref=()=>{}; export const uploadBytes=()=>{}; export const getDownloadURL=()=>{};` };
    }
    return nextResolve(specifier, context);
  }
});

test("public/firebase-config.js Supabase Auth facade executes PKCE login, GitHub disable, callback errors, session restore, and signOut", async () => {
  const storageMap = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => storageMap.get(k) ?? null,
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k)
  };
  let replacedUrl = null;
  globalThis.window = {
    location: { origin: "http://localhost:3000", href: "http://localhost:3000/app/bitwarden", pathname: "/app/bitwarden", search: "", hash: "" },
    history: { replaceState: (_s, _t, next) => { replacedUrl = next; } }
  };

  const mod = await import("../public/firebase-config.js");

  let authChangeHandler = null;
  let oauthCall = null;
  let signOutCalled = 0;
  let activeSession = {
    access_token: "supa-jwt-token",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: {
      id: "0afd76cd-547d-4344-b0a4-a4e38429aa03",
      email: "ja***@gmail.com",
      email_confirmed_at: "2026-11-29T19:52:24Z",
      identities: [{ provider: "google" }],
      user_metadata: { full_name: "Javed Saifi" },
      app_metadata: { firebase_uid: "p7ku3FYRMIbKjjgF0B9v12V609p1" }
    }
  };

  mod.setSupabaseClientOverrideForTests({
    auth: {
      async signInWithOAuth(args) {
        oauthCall = args;
        return { data: { url: "https://pozsmrjgphqjtlvxwkjd.supabase.co/auth/v1/authorize" }, error: null };
      },
      async getSession() {
        return { data: { session: activeSession }, error: null };
      },
      async signOut() {
        signOutCalled += 1;
        activeSession = null;
        return { error: null };
      },
      onAuthStateChange(cb) {
        authChangeHandler = cb;
        setTimeout(() => cb("INITIAL_SESSION", activeSession), 0);
        return { data: { subscription: { unsubscribe() {} } } };
      },
      async linkIdentity() {
        return { error: null };
      }
    }
  });

  // 1. GitHub sign-in & linking must stay disabled
  await assert.rejects(() => mod.signInWithGitHub(), /temporarily disabled/i);
  await assert.rejects(() => mod.linkProviderToCurrentUser("github.com"), /temporarily disabled/i);
  assert.equal(mod.isGitHubAuthEnabled(), false);

  // 2. Google PKCE login sets callback URL and prompt=select_account
  await mod.signInWithGoogle();
  assert.equal(oauthCall.provider, "google");
  assert.equal(oauthCall.options.redirectTo, "http://localhost:3000/auth/callback");
  assert.equal(oauthCall.options.queryParams.prompt, "select_account");
  assert.equal(storageMap.get("openlib_post_login_path"), "/app/bitwarden");

  // 3. Session restoration via onUserAuthStateChanged
  const seenUsers = [];
  await new Promise((resolve) => {
    const unsub = mod.onUserAuthStateChanged((u) => {
      seenUsers.push(u);
      unsub();
      resolve();
    });
  });
  assert.equal(seenUsers[0].uid, "0afd76cd-547d-4344-b0a4-a4e38429aa03");
  assert.equal(seenUsers[0].providerData[0].providerId, "google.com");
  assert.equal(mod.getAccessToken(), "supa-jwt-token");
  assert.deepEqual(mod.getLinkedProviders(), ["google.com"]);

  // 4. Sign-out clears state and access token
  await mod.signOutUser();
  assert.equal(signOutCalled, 1);
  assert.equal(mod.getCurrentUser(), null);
  assert.equal(mod.getAccessToken(), null);

  // 5. OAuth callback error handling cleans URL and throws descriptive error
  globalThis.window.location = {
    origin: "http://localhost:3000",
    href: "http://localhost:3000/auth/callback?error=access_denied&error_description=User%20cancelled",
    pathname: "/auth/callback",
    search: "?error=access_denied&error_description=User%20cancelled",
    hash: ""
  };
  await assert.rejects(() => mod.completeRedirectSignIn(), /User cancelled/);
  assert.equal(replacedUrl, "/app/bitwarden");

  // 6. Expired session is rejected cleanly
  activeSession = {
    access_token: "expired-token",
    expires_at: Math.floor(Date.now() / 1000) - 60,
    user: { id: "0afd76cd-547d-4344-b0a4-a4e38429aa03" }
  };
  authChangeHandler("TOKEN_REFRESHED", activeSession);
  assert.equal(mod.getCurrentUser(), null);
  assert.equal(mod.getAccessToken(), null);

  delete globalThis.window;
  delete globalThis.sessionStorage;
});
