const { createClient } = require("@supabase/supabase-js");
const { validateConfig } = require("./config");

const SERVER_CLIENT_AUTH_OPTS = {
  persistSession: false,
  autoRefreshToken: false,
  detectSessionInUrl: false
};

/**
 * Create an anonymous Supabase client (subject to `anon` RLS and grants).
 */
function createAnonClient(config) {
  validateConfig(config, { requireAnonKey: true });
  return createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: SERVER_CLIENT_AUTH_OPTS
  });
}

/**
 * Create a request-scoped Supabase client executing under the caller's JWT (RLS enforced).
 */
function createUserClient(config, accessToken) {
  validateConfig(config, { requireAnonKey: true });
  if (!accessToken || typeof accessToken !== "string" || !accessToken.trim()) {
    throw new Error("Bearer accessToken is required for createUserClient");
  }
  return createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: SERVER_CLIENT_AUTH_OPTS,
    global: {
      headers: {
        Authorization: `Bearer ${accessToken.trim()}`
      }
    }
  });
}

/**
 * Create a server-only privileged Supabase client using `service_role`.
 * Never pass this client or its key to browser code.
 */
function createServiceClient(config) {
  validateConfig(config, { requireAnonKey: false, requireServiceRole: true });
  return createClient(config.supabaseUrl, config.serviceRoleKey, {
    auth: SERVER_CLIENT_AUTH_OPTS
  });
}

module.exports = {
  createAnonClient,
  createUserClient,
  createServiceClient
};
