// ── OpenLib Supabase Browser Client Bootstrap ────────────────────────────────
// Non-destructive Stage B client module. Preserves firebase-config.js for rollback.

const DEFAULT_PUBLIC_CONFIG_ENDPOINT = "/api/public-config";
const DEFAULT_VENDOR_BUNDLE_PATH = "/vendor/supabase.js";

let _publicConfigPromise = null;
let _supabaseClientPromise = null;
let _vendorLoadPromise = null;

function loadScriptOnce(src) {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Supabase browser bootstrap requires a browser environment"));
  }
  if (window.supabase?.createClient) {
    return Promise.resolve(window.supabase);
  }
  if (_vendorLoadPromise) return _vendorLoadPromise;

  _vendorLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => {
      if (window.supabase?.createClient) {
        resolve(window.supabase);
      } else {
        reject(new Error("Supabase browser bundle loaded without global createClient"));
      }
    };
    script.onerror = () => reject(new Error(`Failed to load Supabase bundle from ${src}`));
    document.head.appendChild(script);
  });
  return _vendorLoadPromise;
}

/**
 * Fetch public Supabase client configuration (strictly public anon settings only).
 */
export async function getPublicRuntimeConfig({ endpoint = DEFAULT_PUBLIC_CONFIG_ENDPOINT } = {}) {
  if (typeof window !== "undefined" && window.__OPENLIB_PUBLIC_CONFIG__) {
    return window.__OPENLIB_PUBLIC_CONFIG__;
  }
  if (_publicConfigPromise) return _publicConfigPromise;

  _publicConfigPromise = fetch(endpoint, {
    cache: "no-store",
    credentials: "same-origin"
  }).then(async (res) => {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Failed to load public Supabase config (${res.status})`);
    }
    if (!data.supabaseUrl || !data.supabaseAnonKey) {
      throw new Error("Incomplete Supabase public configuration");
    }
    return data;
  }).catch((err) => {
    _publicConfigPromise = null;
    throw err;
  });

  return _publicConfigPromise;
}

/**
 * Initialize singleton browser Supabase client using PKCE OAuth flow.
 */
export async function initSupabaseClient(options = {}) {
  if (_supabaseClientPromise) return _supabaseClientPromise;

  _supabaseClientPromise = (async () => {
    const cfg = options.config || await getPublicRuntimeConfig(options);
    const sdk = options.sdk || await loadScriptOnce(options.vendorUrl || DEFAULT_VENDOR_BUNDLE_PATH);
    return sdk.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: {
        flowType: "pkce",
        persistSession: true,
        autoRefreshToken: true,
        // The callback exchanges its single-use PKCE code explicitly so an old
        // cached session cannot be mistaken for a successful new sign-in.
        detectSessionInUrl: false
      }
    });
  })().catch((err) => {
    _supabaseClientPromise = null;
    throw err;
  });

  return _supabaseClientPromise;
}

export function resetSupabaseClientForTests() {
  _publicConfigPromise = null;
  _supabaseClientPromise = null;
  _vendorLoadPromise = null;
}
