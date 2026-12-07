const { createUserClient, createServiceClient } = require("./supabase");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ADMIN_ROLES = new Set(["admin"]);
const TEAM_ROLES = new Set(["admin", "openlib-team"]);
const MODERATOR_ROLES = new Set(["maintainer", "openlib-team", "admin"]);

const DEFAULT_TEAM_PERMISSIONS = {
  canAddApps: false,
  canEditApps: false,
  canDeleteApps: false,
  canApproveSubmissions: false,
  canRejectSubmissions: false,
  canRequestChanges: false,
  canMergeEditRequests: false,
  canViewReports: false,
  canManageUsers: false,
  canManageOrgs: false,
  canManageTeam: false
};

const ADMIN_PERMISSIONS = {
  canAddApps: true,
  canEditApps: true,
  canDeleteApps: true,
  canApproveSubmissions: true,
  canRejectSubmissions: true,
  canRequestChanges: true,
  canMergeEditRequests: true,
  canViewReports: true,
  canManageUsers: true,
  canManageOrgs: true,
  canManageTeam: true
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function extractBearerToken(req) {
  const header = req.headers?.authorization || req.headers?.Authorization || "";
  if (typeof header !== "string") return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function mapTeamPermissions(row, role) {
  if (ADMIN_ROLES.has(role)) return { ...ADMIN_PERMISSIONS };
  if (role !== "openlib-team") return null;
  if (!row) return { ...DEFAULT_TEAM_PERMISSIONS };
  return {
    canAddApps: Boolean(row.can_add_apps),
    canEditApps: Boolean(row.can_edit_apps),
    canDeleteApps: Boolean(row.can_delete_apps),
    canApproveSubmissions: Boolean(row.can_approve_submissions),
    canRejectSubmissions: Boolean(row.can_reject_submissions),
    canRequestChanges: Boolean(row.can_request_changes),
    canMergeEditRequests: Boolean(row.can_merge_edit_requests),
    canViewReports: Boolean(row.can_view_reports),
    canManageUsers: Boolean(row.can_manage_users),
    canManageOrgs: Boolean(row.can_manage_orgs),
    canManageTeam: Boolean(row.can_manage_team)
  };
}

function mapReputation(userRecord) {
  const b = userRecord?.reputation_breakdown || {};
  return {
    score: Number(userRecord?.reputation_score || 0),
    appApproved: Number(b.appApproved || 0),
    helpfulReviewUpvotes: Number(b.helpfulReviewUpvotes || 0),
    confirmedBugReports: Number(b.confirmedBugReports || 0),
    confirmedSpamReports: Number(b.confirmedSpamReports || 0),
    rejectedSpamApps: Number(b.rejectedSpamApps || 0),
    removedReviews: Number(b.removedReviews || 0),
    accountSuspensions: Number(b.accountSuspensions || 0)
  };
}

function formatNormalizedAuthUser(authUser, profile, userRecord) {
  const providers = (authUser?.identities || [])
    .map((i) => (i.provider === "google" ? "google.com" : i.provider === "github" ? "github.com" : i.provider))
    .filter((p) => p === "google.com" || p === "github.com");

  const fallbackProviders = Array.isArray(userRecord?.linked_providers) ? userRecord.linked_providers : [];
  const providerIds = [...new Set(providers.length ? providers : fallbackProviders)];

  return {
    id: authUser.id,
    uid: authUser.id,
    email: profile?.email || authUser.email || "",
    emailVerified: Boolean(authUser.email_confirmed_at) && Boolean(profile?.email_verified ?? true),
    displayName: profile?.display_name || authUser.user_metadata?.full_name || "Anonymous",
    photoURL: profile?.photo_url || authUser.user_metadata?.avatar_url || "",
    providerData: providerIds.map((providerId) => ({ providerId })),
    firebaseUid: userRecord?.legacy_firebase_uid || authUser.app_metadata?.firebase_uid || null
  };
}

function formatPublicUserRecord({
  profile,
  userRecord,
  followersCount = 0,
  followingCount = 0
}) {
  return {
    id: userRecord.profile_id,
    uid: userRecord.profile_id,
    displayName: profile?.display_name || userRecord.display_name || "Anonymous",
    photoURL: profile?.photo_url || userRecord.photo_url || "",
    bio: profile?.bio ?? userRecord.bio ?? "",
    website: profile?.website ?? userRecord.website ?? "",
    role: userRecord?.role || "user",
    verified: Boolean(userRecord.verified),
    teamAccount: Boolean(userRecord.team_account),
    reputation: {
      score: Number(userRecord?.reputation_score || 0)
    },
    approvedAppSubmissions: Number(userRecord.approved_app_submissions || 0),
    createdAt: userRecord.created_at || profile?.created_at || null,
    followersCount: Number(followersCount || 0),
    followingCount: Number(followingCount || 0)
  };
}

function formatPrivateUserRecord({
  profile,
  userRecord,
  aliases = [],
  includePrivateEmail = false,
  followersCount = 0,
  followingCount = 0
}) {
  const role = userRecord?.role || "user";
  const linkedProviders = Array.isArray(userRecord?.linked_providers) && userRecord.linked_providers.length
    ? userRecord.linked_providers
    : [userRecord?.primary_provider].filter(Boolean);

  return {
    id: userRecord.profile_id,
    uid: userRecord.profile_id,
    legacyFirebaseUid: userRecord.legacy_firebase_uid || null,
    displayName: profile?.display_name || userRecord.display_name || "Anonymous",
    email: includePrivateEmail ? (profile?.email || "") : "",
    emailVerified: includePrivateEmail ? Boolean(profile?.email_verified) : undefined,
    photoURL: profile?.photo_url || userRecord.photo_url || "",
    provider: userRecord.primary_provider || "unknown",
    linkedProviders,
    role,
    verified: Boolean(userRecord.verified),
    teamAccount: Boolean(userRecord.team_account),
    reputation: mapReputation(userRecord),
    approvedAppSubmissions: Number(userRecord.approved_app_submissions || 0),
    moderationActions: Number(userRecord.moderation_actions || 0),
    bio: profile?.bio ?? userRecord.bio ?? "",
    website: profile?.website ?? userRecord.website ?? "",
    preferences: profile?.preferences || { categories: [], platforms: [] },
    activity: userRecord.activity || {
      appsSubmitted: 0,
      editsProposed: 0,
      ratingsGiven: 0,
      reviewsDone: 0,
      appsAdded: 0
    },
    contributorSince: userRecord.contributor_since || null,
    maintainerSince: userRecord.maintainer_since || null,
    lastRoleChangeAt: userRecord.last_role_change_at || null,
    lastLoginAt: userRecord.last_login_at || null,
    createdAt: userRecord.created_at || profile?.created_at || null,
    updatedAt: userRecord.updated_at || profile?.updated_at || null,
    followersCount: Number(followersCount || 0),
    followingCount: Number(followingCount || 0),
    aliases: aliases.map((a) => ({
      firebase_uid: a.firebase_uid,
      supabase_user_id: a.supabase_user_id,
      alias_type: a.alias_type
    }))
  };
}

const formatUserRecord = formatPrivateUserRecord;

function createAuthService(deps = {}) {
  const makeUserClient = deps.createUserClient || createUserClient;
  const makeServiceClient = deps.createServiceClient || createServiceClient;

  async function authenticateRequest(req, config) {
    const accessToken = extractBearerToken(req);
    if (!accessToken) {
      throw new HttpError(401, "Authentication required");
    }
    const userClient = makeUserClient(config, accessToken);
    const { data, error } = await userClient.auth.getUser();
    if (error || !data?.user?.id) {
      throw new HttpError(401, "Invalid or expired Supabase session");
    }
    return { authUser: data.user, accessToken, userClient };
  }

  async function loadServerIdentityBundle(serviceClient, userId) {
    const [{ data: profile, error: pErr }, { data: userRecord, error: urErr }, { data: aliases, error: aErr }] =
      await Promise.all([
        serviceClient.from("profiles").select("*").eq("id", userId).maybeSingle(),
        serviceClient.from("user_records").select("*").eq("profile_id", userId).maybeSingle(),
        serviceClient
          .from("firebase_uid_aliases")
          .select("firebase_uid, supabase_user_id, alias_type")
          .eq("supabase_user_id", userId)
          .order("alias_type", { ascending: true })
      ]);

    if (pErr) throw new HttpError(500, `Failed to load profile: ${pErr.message}`);
    if (urErr) throw new HttpError(500, `Failed to load user record: ${urErr.message}`);
    if (aErr) throw new HttpError(500, `Failed to load UID aliases: ${aErr.message}`);

    let teamPermsRow = null;
    if (userRecord?.role === "openlib-team") {
      const { data: tpData } = await serviceClient
        .from("team_permissions")
        .select("*")
        .eq("profile_id", userId)
        .maybeSingle();
      teamPermsRow = tpData || null;
    }

    return {
      profile,
      userRecord,
      aliases: aliases || [],
      teamPermsRow
    };
  }

  async function loadFollowCounts(serviceClient, userId) {
    try {
      const [{ count: followersCount }, { count: followingCount }] = await Promise.all([
        serviceClient.from("follows").select("follower_id", { count: "exact", head: true }).eq("followee_id", userId),
        serviceClient.from("follows").select("followee_id", { count: "exact", head: true }).eq("follower_id", userId)
      ]);
      return {
        followersCount: Number(followersCount || 0),
        followingCount: Number(followingCount || 0)
      };
    } catch (_) {
      return { followersCount: 0, followingCount: 0 };
    }
  }

  async function getAuthenticatedSession(req, config) {
    const { authUser } = await authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const [bundle, followCounts] = await Promise.all([
      loadServerIdentityBundle(serviceClient, authUser.id),
      loadFollowCounts(serviceClient, authUser.id)
    ]);

    const authProviders = (authUser?.identities || [])
      .map((i) => (i.provider === "google" ? "google.com" : i.provider === "github" ? "github.com" : null))
      .filter(Boolean);

    if (authProviders.length === 1 && authProviders[0] === "github.com" && !config?.githubOAuthEnabled) {
      throw new HttpError(403, "GitHub authentication is currently disabled");
    }

    if (!bundle.profile || !bundle.userRecord) {
      throw new HttpError(403, "Account is not provisioned for OpenLib access");
    }

    const nowIso = new Date().toISOString();
    const updateFields = { last_login_at: nowIso, updated_at: nowIso };
    // Preserve primary_provider & legacy aliases; only expand/sync linked_providers from verified authUser.identities on this UUID
    if (authProviders.length > 0) {
      const mergedProviders = [...new Set(authProviders)];
      const existingProviders = Array.isArray(bundle.userRecord.linked_providers) ? bundle.userRecord.linked_providers : [];
      if (JSON.stringify(mergedProviders) !== JSON.stringify(existingProviders)) {
        updateFields.linked_providers = mergedProviders;
        bundle.userRecord.linked_providers = mergedProviders;
      }
    }

    const { data: updatedRows, error: updateError } = await serviceClient
      .from("user_records")
      .update(updateFields)
      .eq("profile_id", authUser.id)
      .select("profile_id");
    if (updateError || !updatedRows?.length) {
      throw new HttpError(503, "OpenLib session metadata could not be saved. Please retry.");
    }

    bundle.userRecord.last_login_at = nowIso;
    bundle.userRecord.updated_at = nowIso;

    const role = bundle.userRecord.role || "user";
    const permissions = mapTeamPermissions(bundle.teamPermsRow, role);
    const authFlags = {
      isAdmin: TEAM_ROLES.has(role),
      isSiteAdmin: ADMIN_ROLES.has(role),
      canModerateContent: MODERATOR_ROLES.has(role)
    };

    return {
      user: formatNormalizedAuthUser(authUser, bundle.profile, bundle.userRecord),
      userRecord: formatUserRecord({
        profile: bundle.profile,
        userRecord: bundle.userRecord,
        aliases: bundle.aliases,
        includePrivateEmail: true,
        followersCount: followCounts.followersCount,
        followingCount: followCounts.followingCount
      }),
      aliases: bundle.aliases,
      permissions,
      authFlags
    };
  }

  async function resolveUidProfile(req, config, rawUid) {
    const targetUid = String(rawUid || "").trim();
    if (!targetUid || targetUid.length > 128) {
      throw new HttpError(400, "Valid uid parameter is required");
    }

    let caller = null;
    if (extractBearerToken(req)) {
      try {
        caller = await authenticateRequest(req, config);
      } catch (_) {
        caller = null;
      }
    }

    const serviceClient = makeServiceClient(config);
    let resolvedUuid = UUID_RE.test(targetUid) ? targetUid : null;
    let matchedAlias = null;

    if (!resolvedUuid) {
      const { data: aliasRow, error: aliasErr } = await serviceClient
        .from("firebase_uid_aliases")
        .select("firebase_uid, supabase_user_id, alias_type")
        .eq("firebase_uid", targetUid)
        .maybeSingle();
      if (aliasErr) throw new HttpError(500, `Alias lookup failed: ${aliasErr.message}`);
      if (!aliasRow) throw new HttpError(404, "User profile not found");
      resolvedUuid = aliasRow.supabase_user_id;
      matchedAlias = aliasRow;
    }

    const { data: targetUserRecord, error: urErr } = await serviceClient
      .from("user_records")
      .select("*")
      .eq("profile_id", resolvedUuid)
      .maybeSingle();
    if (urErr) throw new HttpError(500, `User record lookup failed: ${urErr.message}`);
    if (!targetUserRecord) throw new HttpError(404, "User profile not found");

    let isCallerAdmin = false;
    if (caller?.authUser?.id) {
      const { data: callerUr } = await serviceClient
        .from("user_records")
        .select("role")
        .eq("profile_id", caller.authUser.id)
        .maybeSingle();
      isCallerAdmin = ADMIN_ROLES.has(callerUr?.role);
    }

    const canViewPrivate = Boolean(
      caller?.authUser?.id && (caller.authUser.id === resolvedUuid || isCallerAdmin)
    );

    let profile = null;
    let aliases = [];
    if (canViewPrivate) {
      const [{ data: fullProfile }, { data: allAliases }] = await Promise.all([
        serviceClient.from("profiles").select("*").eq("id", resolvedUuid).maybeSingle(),
        serviceClient
          .from("firebase_uid_aliases")
          .select("firebase_uid, supabase_user_id, alias_type")
          .eq("supabase_user_id", resolvedUuid)
      ]);
      profile = fullProfile || null;
      aliases = allAliases || [];
    } else if (matchedAlias) {
      aliases = [matchedAlias];
    }

    const followCounts = await loadFollowCounts(serviceClient, resolvedUuid);

    return {
      resolvedUuid,
      requestedUid: targetUid,
      resolvedViaAlias: Boolean(matchedAlias),
      userRecord: canViewPrivate
        ? formatPrivateUserRecord({
            profile,
            userRecord: targetUserRecord,
            aliases,
            includePrivateEmail: true,
            followersCount: followCounts.followersCount,
            followingCount: followCounts.followingCount
          })
        : formatPublicUserRecord({
            profile,
            userRecord: targetUserRecord,
            followersCount: followCounts.followersCount,
            followingCount: followCounts.followingCount
          })
    };
  }

  async function checkAdminAuthorization(req, config, { requireSiteAdmin = false } = {}) {
    const { authUser } = await authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const bundle = await loadServerIdentityBundle(serviceClient, authUser.id);
    if (!bundle.userRecord) {
      throw new HttpError(403, "Account not provisioned");
    }

    const role = bundle.userRecord.role || "user";
    const authorized = requireSiteAdmin ? ADMIN_ROLES.has(role) : MODERATOR_ROLES.has(role);
    if (!authorized) {
      throw new HttpError(403, "Forbidden: insufficient role");
    }

    return {
      authorized: true,
      userId: authUser.id,
      role,
      isAdmin: TEAM_ROLES.has(role),
      isSiteAdmin: ADMIN_ROLES.has(role),
      canModerateContent: MODERATOR_ROLES.has(role),
      permissions: mapTeamPermissions(bundle.teamPermsRow, role)
    };
  }

  async function listAdminUsers(req, config) {
    await checkAdminAuthorization(req, config, { requireSiteAdmin: true });
    const serviceClient = makeServiceClient(config);
    const [{ data: records, error: rErr }, { data: profiles, error: pErr }, { data: aliases, error: aErr }] =
      await Promise.all([
        serviceClient.from("user_records").select("*").order("created_at", { ascending: false }).limit(200),
        serviceClient.from("profiles").select("*").limit(200),
        serviceClient.from("firebase_uid_aliases").select("firebase_uid, supabase_user_id, alias_type")
      ]);

    if (rErr || pErr || aErr) {
      throw new HttpError(500, "Failed to query user directory");
    }

    const profileById = new Map((profiles || []).map((p) => [p.id, p]));
    const aliasesByUser = new Map();
    for (const a of aliases || []) {
      if (!aliasesByUser.has(a.supabase_user_id)) aliasesByUser.set(a.supabase_user_id, []);
      aliasesByUser.get(a.supabase_user_id).push(a);
    }

    return (records || []).map((rec) =>
      formatUserRecord({
        profile: profileById.get(rec.profile_id) || null,
        userRecord: rec,
        aliases: aliasesByUser.get(rec.profile_id) || [],
        includePrivateEmail: true
      })
    );
  }

  async function updateOwnProfile(req, config, body = {}) {
    const { authUser, userClient } = await authenticateRequest(req, config);
    const update = {};
    if (typeof body.bio === "string") update.bio = body.bio.trim().slice(0, 200);
    if (typeof body.website === "string") {
      const w = body.website.trim().slice(0, 300);
      if (w && !/^https?:\/\//i.test(w)) {
        throw new HttpError(400, "Website must begin with http:// or https://");
      }
      update.website = w;
    }
    if (typeof body.displayName === "string" && body.displayName.trim()) {
      update.display_name = body.displayName.trim().slice(0, 100);
    }
    if (body.preferences && typeof body.preferences === "object") {
      update.preferences = {
        categories: Array.isArray(body.preferences.categories)
          ? body.preferences.categories.map((c) => String(c).trim()).filter(Boolean).slice(0, 40)
          : [],
        platforms: Array.isArray(body.preferences.platforms)
          ? body.preferences.platforms.map((p) => String(p).trim()).filter(Boolean).slice(0, 20)
          : []
      };
    }

    if (Object.keys(update).length === 0) {
      throw new HttpError(400, "No valid profile fields provided");
    }

    const { data, error } = await userClient
      .from("profiles")
      .update(update)
      .eq("id", authUser.id)
      .select("*")
      .single();

    if (error) {
      throw new HttpError(403, error.message);
    }

    return { ok: true, profile: data };
  }

  /**
   * Explicitly provision an isolated profile & user_record strictly for authUser.id.
   * Policy: Never merge or attach accounts by matching email; never touch quarantined legacy accounts.
   */
  async function provisionOAuthUser(req, config) {
    const { authUser } = await authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const bundle = await loadServerIdentityBundle(serviceClient, authUser.id);

    const authProviders = (authUser?.identities || [])
      .map((i) => (i.provider === "google" ? "google.com" : i.provider === "github" ? "github.com" : null))
      .filter(Boolean);
    const primaryProvider = authProviders[0] || (authUser.app_metadata?.provider === "github" ? "github.com" : "google.com");

    if (primaryProvider === "github.com" && !config?.githubOAuthEnabled) {
      throw new HttpError(403, "GitHub authentication is currently disabled");
    }

    if (bundle.profile && bundle.userRecord) {
      return getAuthenticatedSession(req, config);
    }

    const nowIso = new Date().toISOString();
    const displayName = String(
      authUser.user_metadata?.full_name
      || authUser.user_metadata?.name
      || authUser.user_metadata?.user_name
      || "OpenLib User"
    ).trim().slice(0, 100);
    const photoUrl = String(authUser.user_metadata?.avatar_url || authUser.user_metadata?.picture || "").trim();
    const email = String(authUser.email || "").trim().toLowerCase();
    const emailVerified = Boolean(authUser.email_confirmed_at);

    if (!bundle.profile) {
      const { error: pErr } = await serviceClient.from("profiles").insert({
        id: authUser.id,
        display_name: displayName,
        email,
        email_verified: emailVerified,
        photo_url: photoUrl,
        created_at: nowIso,
        updated_at: nowIso
      });
      if (pErr) throw new HttpError(500, `Failed to provision profile: ${pErr.message}`);
    }

    if (!bundle.userRecord) {
      const { error: uErr } = await serviceClient.from("user_records").insert({
        profile_id: authUser.id,
        primary_provider: primaryProvider,
        linked_providers: authProviders.length ? [...new Set(authProviders)] : [primaryProvider],
        role: "user",
        verified: false,
        team_account: false,
        last_login_at: nowIso,
        created_at: nowIso,
        updated_at: nowIso
      });
      if (uErr) throw new HttpError(500, `Failed to provision user record: ${uErr.message}`);
    }

    return getAuthenticatedSession(req, config);
  }

  /**
   * Explicit authenticated confirmation before client calls Supabase linkIdentity().
   */
  async function confirmLinkIntent(req, config, body = {}) {
    const provider = String(body.provider || "").trim();
    if (provider !== "google.com" && provider !== "github.com") {
      throw new HttpError(400, "Unsupported identity provider");
    }
    if (body.confirmed !== true) {
      throw new HttpError(400, "Explicit account linking confirmation is required");
    }
    if (provider === "github.com" && !config?.githubOAuthEnabled) {
      throw new HttpError(403, "GitHub OAuth is currently disabled");
    }

    const { authUser } = await authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const bundle = await loadServerIdentityBundle(serviceClient, authUser.id);
    if (!bundle.userRecord) {
      throw new HttpError(403, "Account is not provisioned");
    }

    const existing = new Set([
      ...(Array.isArray(bundle.userRecord.linked_providers) ? bundle.userRecord.linked_providers : []),
      ...(authUser.identities || []).map((i) => (i.provider === "google" ? "google.com" : i.provider === "github" ? "github.com" : null)).filter(Boolean)
    ]);
    if (existing.has(provider)) {
      throw new HttpError(409, `${provider === "github.com" ? "GitHub" : "Google"} is already linked to this account`);
    }

    return {
      ok: true,
      provider,
      confirmedForUid: authUser.id,
      primaryProviderPreserve: bundle.userRecord.primary_provider
    };
  }

  /**
   * Server validation & state sync when unlinking a secondary provider.
   * Refuses removing the user's sole remaining identity; preserves UUID, role, and aliases.
   */
  async function unlinkSecondaryIdentity(req, config, body = {}) {
    const provider = String(body.provider || "").trim();
    if (provider !== "google.com" && provider !== "github.com") {
      throw new HttpError(400, "Unsupported identity provider");
    }
    if (body.confirmed !== true) {
      throw new HttpError(400, "Explicit unlink confirmation is required");
    }

    const { authUser } = await authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const bundle = await loadServerIdentityBundle(serviceClient, authUser.id);
    if (!bundle.userRecord) {
      throw new HttpError(403, "Account is not provisioned");
    }

    const current = [...new Set([
      ...(Array.isArray(bundle.userRecord.linked_providers) ? bundle.userRecord.linked_providers : []),
      bundle.userRecord.primary_provider
    ].filter((p) => p === "google.com" || p === "github.com"))];
    if (!Array.isArray(authUser.identities)) {
      throw new HttpError(503, "Supabase identities could not be verified. Please retry.");
    }
    const actual = [...new Set(authUser.identities
      .map((i) => i.provider === "google" ? "google.com" : i.provider === "github" ? "github.com" : null)
      .filter(Boolean))];
    if (actual.length < 1) {
      throw new HttpError(409, "No supported sign-in method remains. Account sync was not changed.");
    }
    if (!config?.githubOAuthEnabled && actual.length === 1 && actual[0] === "github.com") {
      throw new HttpError(409, "GitHub is disabled and no enabled sign-in method remains. Account sync was not changed.");
    }
    if (actual.includes(provider) && actual.length <= 1) {
      throw new HttpError(400, "Cannot unlink your only remaining sign-in method");
    }
    if (actual.includes(provider)) {
      throw new HttpError(409, "The provider is still linked in Supabase. Account sync was not changed.");
    }

    const remaining = actual;
    const nextPrimary = actual.includes(bundle.userRecord.primary_provider)
      ? bundle.userRecord.primary_provider : actual[0];
    if (JSON.stringify(current) === JSON.stringify(remaining) && bundle.userRecord.primary_provider === nextPrimary) {
      return { ok: true, linkedProviders: remaining, primaryProvider: nextPrimary };
    }

    const { data: updatedRows, error } = await serviceClient
      .from("user_records")
      .update({
        linked_providers: remaining,
        primary_provider: nextPrimary,
        updated_at: new Date().toISOString()
      })
      .eq("profile_id", authUser.id)
      .select("profile_id");
    if (error || !updatedRows?.length) throw new HttpError(503, "Linked providers could not be saved. Retry account sync.");

    return { ok: true, linkedProviders: remaining, primaryProvider: nextPrimary };
  }

  return {
    authenticateRequest,
    getAuthenticatedSession,
    provisionOAuthUser,
    confirmLinkIntent,
    unlinkSecondaryIdentity,
    resolveUidProfile,
    checkAdminAuthorization,
    listAdminUsers,
    updateOwnProfile
  };
}

module.exports = {
  HttpError,
  ADMIN_PERMISSIONS,
  DEFAULT_TEAM_PERMISSIONS,
  mapTeamPermissions,
  formatUserRecord,
  formatPublicUserRecord,
  formatPrivateUserRecord,
  extractBearerToken,
  createAuthService
};
