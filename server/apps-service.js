const { createAnonClient, createUserClient, createServiceClient } = require("./supabase");
const { HttpError, extractBearerToken } = require("./auth-service");
const {
  matchesSearchQuery,
  sortApps,
  computeFacets,
  buildSuggestions
} = require("./shared/discovery");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,96}[a-z0-9])?$/;
const VERSION_TYPES = new Set(["initial", "edit", "restore"]);
const MODERATION_STATUSES = new Set(["active", "restricted", "removed"]);
const OWNER_TYPES = new Set(["openlib-team", "user", "organization"]);
const PROTECTED_COUNTER_KEYS = new Set([
  "likes", "dislikes", "views", "opens", "downloads",
  "avgRating", "avg_rating", "reviewCount", "review_count",
  "openSourceVerified", "open_source_verified",
  "ownerType", "owner_type", "ownerId", "ownerUserId", "owner_user_id", "ownerOrgId", "owner_org_id"
]);
const MODERATION_KEYS = new Set([
  "moderationStatus", "moderation_status", "moderatedBy", "moderated_by",
  "moderatedAt", "moderated_at", "moderationReason", "moderation_reason",
  "suspendUntil", "suspend_until"
]);

function slugifyAppId(name) {
  return String(name || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 98);
}

function validateSafeUrl(val, fieldName, { allowRelative = false } = {}) {
  const s = String(val || "").trim();
  if (!s) return "";
  if (allowRelative && s.startsWith("/") && !s.startsWith("//")) return s.slice(0, 500);
  if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(s)) {
    throw new HttpError(400, `Invalid URL for ${fieldName}`);
  }
  return s.slice(0, 500);
}

function cleanStringArray(val, maxItems = 50, maxLen = 120) {
  if (!Array.isArray(val)) return [];
  return [...new Set(val.map((v) => String(v || "").trim().slice(0, maxLen)).filter(Boolean))].slice(0, maxItems);
}

function mapDbAppToClient(row) {
  if (!row) return null;
  const ownerId = row.owner_type === "organization" ? row.owner_org_id : row.owner_user_id;
  const addedBy = row.added_by_meta || (
    row.owner_type === "openlib-team"
      ? { type: "openlib-team", uid: row.added_by_uid || row.owner_user_id || null, name: "OpenLib Team" }
      : { type: row.owner_type || "user", uid: row.added_by_uid || row.owner_user_id || null }
  );

  return {
    id: row.id,
    name: row.name,
    description: row.description || "",
    fullDescription: row.full_description || "",
    uses: row.uses || "",
    alternative: row.alternative || "",
    category: row.category,
    subcategory: row.subcategory || "General",
    logo: row.logo || "",
    screenshots: Array.isArray(row.screenshots) ? row.screenshots : [],
    platforms: Array.isArray(row.platforms) ? row.platforms : [],
    tags: Array.isArray(row.tags) ? row.tags : [],
    features: Array.isArray(row.features) ? row.features : [],
    installMethods: Array.isArray(row.install_methods) ? row.install_methods : [],
    comparisonData: row.comparison_data || null,
    systemRequirements: row.system_requirements || "",
    fileSize: row.file_size || "",
    version: row.version || "",
    license: row.license || "",
    developer: row.developer || "",
    developerUrl: row.developer_url || "",
    maintainer: row.maintainer || "",
    website: row.website || "",
    docs: row.docs || "",
    download: row.download || "",
    source: row.source || "",
    youtube: row.youtube || "",
    ownerType: row.owner_type || null,
    ownerId: ownerId || null,
    ownerUserId: row.owner_user_id || null,
    ownerOrgId: row.owner_org_id || null,
    addedBy,
    submittedByUid: row.submitted_by_uid || null,
    submittedByName: row.submitted_by_name || null,
    openSourceVerified: Boolean(row.open_source_verified),
    isVerified: Boolean(row.open_source_verified || row.is_verified_legacy),
    moderationStatus: row.moderation_status || "active",
    moderatedBy: row.moderated_by || null,
    moderatedAt: row.moderated_at || null,
    moderationReason: row.moderation_reason || null,
    suspendUntil: row.suspend_until || null,
    likes: Number(row.likes || 0),
    dislikes: Number(row.dislikes || 0),
    views: Number(row.views || 0),
    opens: Number(row.opens || 0),
    downloads: Number(row.downloads || 0),
    avgRating: Number(row.avg_rating || 0),
    reviewCount: Number(row.review_count || 0),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

function mapDbVersionToClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    legacyDocId: row.legacy_doc_id || null,
    appId: row.app_id,
    versionNumber: Number(row.version_number),
    type: row.type,
    summary: row.summary || "",
    commitMessage: row.commit_message || "",
    editRequestId: row.edit_request_id || null,
    authorUid: row.author_uid,
    authorName: row.author_name || "Unknown",
    authorPhoto: row.author_photo || "",
    changes: row.changes || {},
    fullSnapshot: row.full_snapshot || {},
    createdAt: row.created_at || null
  };
}

function buildVersionSummary(changes, type, commitMessage) {
  const keys = Object.keys(changes || {});
  if (!keys.length) {
    return type === "initial" ? "Initial app listing" : (commitMessage || "Updated listing");
  }
  return keys.map((k) => {
    const entry = changes[k] || {};
    const fmt = (v) => {
      if (v == null) return "—";
      if (Array.isArray(v)) return v.length ? v.map((i) => typeof i === "object" ? JSON.stringify(i) : String(i)).join(", ") : "—";
      if (typeof v === "object") return JSON.stringify(v);
      return String(v);
    };
    return `${k}: "${fmt(entry.old).slice(0, 60)}" → "${fmt(entry.new).slice(0, 60)}"`;
  }).join("; ");
}

function buildEditableAppFields(body = {}, { partial = false } = {}) {
  const fields = {};
  const setText = (camel, snake, maxLen, required = false) => {
    const val = body[camel] !== undefined ? body[camel] : body[snake];
    if (val === undefined) {
      if (required && !partial) throw new HttpError(400, `${camel} is required`);
      return;
    }
    const clean = String(val ?? "").trim().slice(0, maxLen);
    if (required && !clean) throw new HttpError(400, `${camel} cannot be empty`);
    fields[snake] = clean;
  };

  setText("name", "name", 120, true);
  setText("category", "category", 80, true);
  setText("subcategory", "subcategory", 80, false);
  if (!partial && !fields.subcategory) fields.subcategory = "General";
  setText("description", "description", 500, false);
  setText("fullDescription", "full_description", 15000, false);
  setText("uses", "uses", 2000, false);
  setText("alternative", "alternative", 500, false);
  setText("systemRequirements", "system_requirements", 1000, false);
  setText("fileSize", "file_size", 100, false);
  setText("version", "version", 80, false);
  setText("license", "license", 120, false);
  setText("developer", "developer", 160, false);
  setText("maintainer", "maintainer", 160, false);

  for (const [camel, snake, allowRelative] of [
    ["logo", "logo", true],
    ["developerUrl", "developer_url", false],
    ["website", "website", false],
    ["docs", "docs", false],
    ["download", "download", false],
    ["source", "source", false],
    ["youtube", "youtube", false]
  ]) {
    const val = body[camel] !== undefined ? body[camel] : body[snake];
    if (val !== undefined) fields[snake] = validateSafeUrl(val, camel, { allowRelative });
  }

  for (const [camel, snake, maxItems] of [
    ["platforms", "platforms", 20],
    ["tags", "tags", 30],
    ["features", "features", 30]
  ]) {
    const val = body[camel] !== undefined ? body[camel] : body[snake];
    if (val !== undefined) fields[snake] = cleanStringArray(val, maxItems);
  }

  if (body.screenshots !== undefined) {
    if (!Array.isArray(body.screenshots)) throw new HttpError(400, "screenshots must be an array");
    fields.screenshots = body.screenshots.slice(0, 12).map((u, idx) => validateSafeUrl(u, `screenshots[${idx}]`, { allowRelative: true })).filter(Boolean);
  }

  const installMethods = body.installMethods !== undefined ? body.installMethods : body.install_methods;
  if (installMethods !== undefined) {
    if (!Array.isArray(installMethods)) throw new HttpError(400, "installMethods must be an array");
    fields.install_methods = installMethods.slice(0, 20);
  }

  const compData = body.comparisonData !== undefined ? body.comparisonData : body.comparison_data;
  if (compData !== undefined) {
    fields.comparison_data = compData && typeof compData === "object" ? compData : null;
  }

  return fields;
}

function createAppsService(deps = {}) {
  const makeAnonClient = deps.createAnonClient || createAnonClient;
  const makeUserClient = deps.createUserClient || createUserClient;
  const makeServiceClient = deps.createServiceClient || createServiceClient;
  const authService = deps.authService;

  async function resolveReadClient(req, config) {
    const token = extractBearerToken(req);
    if (!token) return { client: makeAnonClient(config), authUser: null };
    try {
      const userClient = makeUserClient(config, token);
      const { data, error } = await userClient.auth.getUser();
      if (!error && data?.user?.id) return { client: userClient, authUser: data.user };
    } catch (_) {}
    return { client: makeAnonClient(config), authUser: null };
  }

  async function loadCallerRole(serviceClient, userId) {
    const [{ data: ur }, { data: tp }, { data: profile }] = await Promise.all([
      serviceClient.from("user_records").select("role, display_name, photo_url").eq("profile_id", userId).maybeSingle(),
      serviceClient.from("team_permissions").select("*").eq("profile_id", userId).maybeSingle(),
      serviceClient.from("profiles").select("display_name, photo_url").eq("id", userId).maybeSingle()
    ]);
    return {
      role: ur?.role || "user",
      teamPerms: tp || null,
      displayName: profile?.display_name || ur?.display_name || "Unknown",
      photoUrl: profile?.photo_url || ur?.photo_url || ""
    };
  }

  async function resolveUidAlias(serviceClient, rawUid) {
    const uid = String(rawUid || "").trim();
    if (!uid) return null;
    if (UUID_RE.test(uid)) return uid;
    const { data } = await serviceClient
      .from("firebase_uid_aliases")
      .select("supabase_user_id")
      .eq("firebase_uid", uid)
      .maybeSingle();
    return data?.supabase_user_id || null;
  }

  async function canEditApp(serviceClient, callerId, callerMeta, appRow) {
    if (callerMeta.role === "admin" || callerMeta.role === "maintainer") return true;
    if (callerMeta.role === "openlib-team") {
      return callerMeta.teamPerms ? Boolean(callerMeta.teamPerms.can_edit_apps) : true;
    }
    if ((appRow.owner_type === "user" || appRow.owner_type === "openlib-team") && appRow.owner_user_id === callerId) {
      return true;
    }
    if (appRow.owner_type === "organization" && appRow.owner_org_id) {
      const { data: mem } = await serviceClient
        .from("organization_members")
        .select("role")
        .eq("organization_id", appRow.owner_org_id)
        .eq("profile_id", callerId)
        .maybeSingle();
      return Boolean(mem && ["owner", "maintainer"].includes(mem.role));
    }
    return false;
  }

  async function listApps(req, config, queryParams) {
    const { client } = await resolveReadClient(req, config);
    const serviceClient = makeServiceClient(config);

    const search = String(queryParams.get("q") || "").trim().toLowerCase();
    const category = String(queryParams.get("category") || "").trim();
    const subcategory = String(queryParams.get("subcategory") || "").trim();
    const platform = String(queryParams.get("platform") || "").trim();
    const tag = String(queryParams.get("tag") || "").trim().toLowerCase();
    const alternative = String(queryParams.get("alternative") || "").trim().toLowerCase();
    const featured = queryParams.get("featured") === "true" || queryParams.get("verified") === "true";
    const includeFacets = queryParams.get("includeFacets") === "true";
    const sort = String(queryParams.get("sort") || "popular").trim();
    const ownerParam = String(queryParams.get("owner") || "").trim();
    const statusParam = String(queryParams.get("status") || "").trim();
    const page = Math.max(1, parseInt(queryParams.get("page") || "1", 10) || 1);
    const limit = Math.min(1000, Math.max(1, parseInt(queryParams.get("limit") || "1000", 10) || 1000));

    let query = client.from("apps").select("*");
    if (!includeFacets) {
      if (category && category !== "All") query = query.eq("category", category);
      if (subcategory && subcategory !== "All") query = query.eq("subcategory", subcategory);
      if (platform && platform !== "All") query = query.contains("platforms", [platform]);
      if (featured) query = query.eq("open_source_verified", true);
    }
    if (statusParam && MODERATION_STATUSES.has(statusParam)) {
      query = query.eq("moderation_status", statusParam);
    }

    if (ownerParam) {
      const { data: orgRow } = UUID_RE.test(ownerParam)
        ? await serviceClient.from("organizations").select("id").eq("id", ownerParam).maybeSingle()
        : { data: null };
      if (orgRow) {
        query = query.eq("owner_org_id", orgRow.id);
      } else {
        const resolvedUser = await resolveUidAlias(serviceClient, ownerParam);
        if (!resolvedUser) {
          return { apps: [], total: 0, page, limit, hasMore: false };
        }
        query = query.or(`owner_user_id.eq.${resolvedUser},added_by_uid.eq.${resolvedUser}`);
      }
    }

    if (sort === "newest") query = query.order("created_at", { ascending: false });
    else if (sort === "name") query = query.order("name", { ascending: true });
    else if (sort === "rating") query = query.order("avg_rating", { ascending: false }).order("review_count", { ascending: false });
    else if (sort === "views") query = query.order("views", { ascending: false });
    else query = query.order("likes", { ascending: false }).order("views", { ascending: false });

    const { data, error } = await query;
    if (error) throw new HttpError(500, `Failed to load apps: ${error.message}`);

    const baseMapped = (data || []).map(mapDbAppToClient);
    let mapped = baseMapped;

    if (includeFacets) {
      if (category && category !== "All") mapped = mapped.filter((a) => a.category === category);
      if (subcategory && subcategory !== "All") mapped = mapped.filter((a) => (a.subcategory || "General") === subcategory);
      if (platform && platform !== "All") mapped = mapped.filter((a) => Array.isArray(a.platforms) && a.platforms.includes(platform));
      if (featured) mapped = mapped.filter((a) => Boolean(a.openSourceVerified));
    }

    if (search) {
      mapped = mapped.filter((a) => matchesSearchQuery(a, search));
    }
    if (tag) {
      mapped = mapped.filter((a) => a.tags.some((t) => t.toLowerCase() === tag));
    }
    if (alternative) {
      mapped = mapped.filter((a) => a.alternative.toLowerCase().includes(alternative));
    }

    mapped = sortApps(mapped, sort, search);

    const total = mapped.length;
    const offset = (page - 1) * limit;
    const paged = mapped.slice(offset, offset + limit);

    const response = {
      apps: paged,
      total,
      page,
      limit,
      hasMore: offset + paged.length < total
    };
    if (includeFacets) {
      response.facets = computeFacets(baseMapped, { q: search, category, subcategory, platform, verified: featured });
    }
    return response;
  }

  async function suggestApps(req, config, queryParams) {
    const q = String(queryParams.get("q") || "").trim().slice(0, 120);
    if (!q) return { query: "", apps: [], categories: [], alternatives: [] };

    const { client } = await resolveReadClient(req, config);
    const { data, error } = await client
      .from("apps")
      .select("id, name, description, category, subcategory, alternative, logo, platforms, tags, developer, license, open_source_verified, likes, views")
      .eq("moderation_status", "active")
      .order("likes", { ascending: false })
      .limit(1000);
    if (error) throw new HttpError(500, `Failed to load suggestions: ${error.message}`);

    const mapped = (data || []).map(mapDbAppToClient);
    return buildSuggestions(mapped, q, 8);
  }

  async function getAppById(req, config, appId, { includeVersions = false } = {}) {
    const cleanId = String(appId || "").trim();
    if (!cleanId) throw new HttpError(400, "App ID is required");

    const { client } = await resolveReadClient(req, config);
    const { data, error } = await client.from("apps").select("*").eq("id", cleanId).maybeSingle();
    if (error) throw new HttpError(500, `Failed to load app: ${error.message}`);
    if (!data) throw new HttpError(404, "App not found");

    const app = mapDbAppToClient(data);
    if (!includeVersions) return { app };

    const { data: verRows, error: vErr } = await client
      .from("app_versions")
      .select("*")
      .eq("app_id", cleanId)
      .order("version_number", { ascending: false });
    if (vErr) throw new HttpError(500, `Failed to load versions: ${vErr.message}`);

    const versions = (verRows || []).map(mapDbVersionToClient);
    return {
      app,
      latestVersion: versions[0] || null,
      versions
    };
  }

  async function listAppVersions(req, config, appId) {
    const cleanId = String(appId || "").trim();
    if (!cleanId) throw new HttpError(400, "App ID is required");

    const { client } = await resolveReadClient(req, config);
    const { data: appRow, error: aErr } = await client.from("apps").select("id").eq("id", cleanId).maybeSingle();
    if (aErr) throw new HttpError(500, `Failed to verify app: ${aErr.message}`);
    if (!appRow) throw new HttpError(404, "App not found");

    const { data, error } = await client
      .from("app_versions")
      .select("*")
      .eq("app_id", cleanId)
      .order("version_number", { ascending: false });
    if (error) throw new HttpError(500, `Failed to load versions: ${error.message}`);

    const versions = (data || []).map(mapDbVersionToClient);
    return {
      appId: cleanId,
      latestVersion: versions[0] || null,
      versions,
      total: versions.length
    };
  }

  async function createApp(req, config, body = {}) {
    if (!authService) throw new HttpError(500, "Auth service required");
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerRole(serviceClient, authUser.id);

    const canAdd = callerMeta.role === "admin"
      || callerMeta.role === "maintainer"
      || (callerMeta.role === "openlib-team" && (callerMeta.teamPerms ? callerMeta.teamPerms.can_add_apps : true));
    if (!canAdd) {
      throw new HttpError(403, "Forbidden: maintainer, team, or admin privileges required to publish apps");
    }

    const rawId = body.id ? String(body.id).trim().toLowerCase() : slugifyAppId(body.name);
    if (!SLUG_RE.test(rawId)) {
      throw new HttpError(400, "Invalid app slug id (lowercase alphanumeric and hyphens only)");
    }

    const fields = buildEditableAppFields(body, { partial: false });
    const nowIso = new Date().toISOString();

    const { data: existing } = await serviceClient.from("apps").select("id").eq("id", rawId).maybeSingle();
    if (existing) {
      throw new HttpError(409, "App with this ID already exists");
    }

    const rawAddedBy = body.ownerType || body._addedByType || "openlib-team";
    const reqOwnerType = (rawAddedBy === "openlib" || rawAddedBy === "admin") ? "openlib-team" : rawAddedBy;
    if (!OWNER_TYPES.has(reqOwnerType)) {
      throw new HttpError(400, `Invalid ownerType: ${reqOwnerType}`);
    }
    if (reqOwnerType === "openlib-team" && !["admin", "openlib-team"].includes(callerMeta.role)) {
      throw new HttpError(403, "Only OpenLib team or admins can create official team apps");
    }

    let ownerUserId = null;
    let ownerOrgId = null;
    const rawOwnerId = body.ownerId || body._ownerId || null;

    if (reqOwnerType === "organization") {
      if (!rawOwnerId || !UUID_RE.test(String(rawOwnerId))) {
        throw new HttpError(400, "Valid organization UUID ownerId is required");
      }
      const { data: org } = await serviceClient.from("organizations").select("id").eq("id", rawOwnerId).maybeSingle();
      if (!org) throw new HttpError(404, "Target organization not found");
      ownerOrgId = org.id;
    } else if (reqOwnerType === "user") {
      if (rawOwnerId && callerMeta.role !== "admin") {
        const resolved = await resolveUidAlias(serviceClient, rawOwnerId);
        if (resolved !== authUser.id) {
          throw new HttpError(403, "Cannot assign app ownership to another user without admin privileges");
        }
      }
      const targetUid = rawOwnerId ? await resolveUidAlias(serviceClient, rawOwnerId) : authUser.id;
      if (!targetUid) throw new HttpError(400, "Target owner user not found");
      ownerUserId = targetUid;
    } else {
      ownerUserId = authUser.id;
    }

    const modStatus = body._visibility || body.moderationStatus || "active";
    if (!MODERATION_STATUSES.has(modStatus)) {
      throw new HttpError(400, `Invalid moderationStatus: ${modStatus}`);
    }
    if (modStatus !== "active" && !["admin", "openlib-team", "maintainer"].includes(callerMeta.role)) {
      throw new HttpError(403, "Moderation status requires moderator privileges");
    }

    const openSourceVerified = callerMeta.role === "admin" || callerMeta.role === "openlib-team"
      ? (body._verified === "true" || body._verified === "verified" || body._verified === true || body.openSourceVerified === true)
      : false;

    const insertRow = {
      id: rawId,
      ...fields,
      owner_type: reqOwnerType,
      owner_user_id: ownerUserId,
      owner_org_id: ownerOrgId,
      added_by_uid: authUser.id,
      added_by_meta: {
        type: reqOwnerType,
        uid: authUser.id,
        name: reqOwnerType === "openlib-team" ? "OpenLib Team" : callerMeta.displayName,
        role: callerMeta.role
      },
      submitted_by_uid: authUser.id,
      submitted_by_name: callerMeta.displayName,
      open_source_verified: openSourceVerified,
      moderation_status: modStatus,
      created_at: nowIso,
      updated_at: nowIso
    };

    const writeClient = callerMeta.role === "admin" ? serviceClient : userClient;
    const { data: createdApp, error: insErr } = await writeClient
      .from("apps")
      .insert(insertRow)
      .select("*")
      .single();

    if (insErr) {
      if (insErr.code === "23505") throw new HttpError(409, "App with this ID already exists");
      throw new HttpError(400, insErr.message);
    }

    const commitMsg = String(body.commitMessage || "Initial app listing").trim().slice(0, 300);
    const { data: createdVersion, error: verErr } = await serviceClient
      .from("app_versions")
      .insert({
        app_id: createdApp.id,
        version_number: 1,
        type: "initial",
        summary: "Initial app listing",
        commit_message: commitMsg,
        author_uid: authUser.id,
        author_name: callerMeta.displayName,
        author_photo: callerMeta.photoUrl,
        changes: {},
        full_snapshot: mapDbAppToClient(createdApp),
        created_at: nowIso
      })
      .select("*")
      .single();

    if (verErr) throw new HttpError(500, `App created but initial version failed: ${verErr.message}`);

    return {
      app: mapDbAppToClient(createdApp),
      version: mapDbVersionToClient(createdVersion)
    };
  }

  async function updateApp(req, config, appId, body = {}) {
    if (!authService) throw new HttpError(500, "Auth service required");
    const cleanId = String(appId || "").trim();
    if (!cleanId) throw new HttpError(400, "App ID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerRole(serviceClient, authUser.id);

    const { data: existingRow, error: getErr } = await serviceClient.from("apps").select("*").eq("id", cleanId).maybeSingle();
    if (getErr) throw new HttpError(500, getErr.message);
    if (!existingRow) throw new HttpError(404, "App not found");

    const allowed = await canEditApp(serviceClient, authUser.id, callerMeta, existingRow);
    if (!allowed) throw new HttpError(403, "Forbidden: you do not have permission to edit this app");

    // Reject explicit attempts by non-admins to tamper with counters, ownership, or moderation fields
    if (callerMeta.role !== "admin") {
      for (const key of Object.keys(body)) {
        if (PROTECTED_COUNTER_KEYS.has(key)) {
          throw new HttpError(403, `Protected field '${key}' cannot be modified directly`);
        }
        if (MODERATION_KEYS.has(key) && !["maintainer", "openlib-team"].includes(callerMeta.role)) {
          throw new HttpError(403, `Moderation field '${key}' requires moderator privileges`);
        }
      }
    }

    const updateFields = buildEditableAppFields(body, { partial: true });
    if (Object.keys(updateFields).length === 0) {
      throw new HttpError(400, "No valid editable application fields provided");
    }

    const oldClient = mapDbAppToClient(existingRow);
    updateFields.updated_at = new Date().toISOString();

    const { data: updatedRow, error: updErr } = await userClient
      .from("apps")
      .update(updateFields)
      .eq("id", cleanId)
      .select("*")
      .single();

    if (updErr) throw new HttpError(403, updErr.message);

    const newClient = mapDbAppToClient(updatedRow);
    const diffChanges = {};
    for (const [camel, snake] of [
      ["name", "name"], ["description", "description"], ["fullDescription", "full_description"],
      ["uses", "uses"], ["alternative", "alternative"], ["category", "category"],
      ["subcategory", "subcategory"], ["logo", "logo"], ["screenshots", "screenshots"],
      ["platforms", "platforms"], ["tags", "tags"], ["features", "features"],
      ["installMethods", "install_methods"], ["comparisonData", "comparison_data"],
      ["systemRequirements", "system_requirements"], ["fileSize", "file_size"],
      ["version", "version"], ["license", "license"], ["developer", "developer"],
      ["developerUrl", "developer_url"], ["maintainer", "maintainer"],
      ["website", "website"], ["docs", "docs"], ["download", "download"],
      ["source", "source"], ["youtube", "youtube"]
    ]) {
      if (updateFields[snake] !== undefined && JSON.stringify(oldClient[camel]) !== JSON.stringify(newClient[camel])) {
        diffChanges[camel] = { old: oldClient[camel], new: newClient[camel] };
      }
    }

    let createdVersion = null;
    if (Object.keys(diffChanges).length > 0) {
      const versionRes = await createVersionInternal(serviceClient, cleanId, {
        changes: diffChanges,
        commitMessage: body.commitMessage || "Updated application metadata",
        authorUid: authUser.id,
        authorName: callerMeta.displayName,
        authorPhoto: callerMeta.photoUrl,
        type: "edit",
        fullSnapshot: newClient,
        expectedLatestVersion: body.expectedLatestVersion
      });
      createdVersion = versionRes;
    }

    return {
      app: newClient,
      version: createdVersion
    };
  }

  async function transferAppOwnership(req, config, appId, body = {}) {
    if (!authService) throw new HttpError(500, "Auth service required");
    const cleanId = String(appId || "").trim();
    if (!cleanId) throw new HttpError(400, "App ID is required");

    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerRole(serviceClient, authUser.id);

    const { data: appRow } = await serviceClient.from("apps").select("*").eq("id", cleanId).maybeSingle();
    if (!appRow) throw new HttpError(404, "App not found");

    const isCurrentOwner = (appRow.owner_user_id === authUser.id) || (appRow.added_by_uid === authUser.id);
    if (!isCurrentOwner && !["admin", "openlib-team"].includes(callerMeta.role)) {
      throw new HttpError(403, "Unauthorized to transfer app ownership");
    }

    const newOwnerType = String(body.newOwnerType || "").trim();
    if (!OWNER_TYPES.has(newOwnerType)) {
      throw new HttpError(400, "Valid newOwnerType is required");
    }
    if (newOwnerType === "openlib-team" && !["admin", "openlib-team"].includes(callerMeta.role)) {
      throw new HttpError(403, "Only admins or team members can transfer ownership to openlib-team");
    }

    let ownerUserId = null;
    let ownerOrgId = null;
    if (newOwnerType === "organization") {
      const orgId = String(body.newOwnerId || "").trim();
      if (!UUID_RE.test(orgId)) throw new HttpError(400, "Valid organization UUID is required");
      const { data: org } = await serviceClient.from("organizations").select("id").eq("id", orgId).maybeSingle();
      if (!org) throw new HttpError(404, "Target organization not found");
      ownerOrgId = org.id;
    } else {
      const resolvedUid = await resolveUidAlias(serviceClient, body.newOwnerId || authUser.id);
      if (!resolvedUid) throw new HttpError(404, "Target owner user not found");
      const { data: targetProfile } = await serviceClient.from("profiles").select("id").eq("id", resolvedUid).maybeSingle();
      if (!targetProfile) throw new HttpError(404, "Target owner user not found");
      ownerUserId = resolvedUid;
    }

    const { data: updated, error } = await serviceClient
      .from("apps")
      .update({
        owner_type: newOwnerType,
        owner_user_id: ownerUserId,
        owner_org_id: ownerOrgId,
        updated_at: new Date().toISOString()
      })
      .eq("id", cleanId)
      .select("*")
      .single();

    if (error) throw new HttpError(400, error.message);
    return { app: mapDbAppToClient(updated) };
  }

  async function createVersionInternal(serviceClient, appId, opts) {
    const {
      changes = {},
      commitMessage = "",
      authorUid,
      authorName = "Unknown",
      authorPhoto = "",
      type = "edit",
      editRequestId = null,
      fullSnapshot = {},
      expectedLatestVersion = null
    } = opts;

    if (!VERSION_TYPES.has(type)) {
      throw new HttpError(400, `Invalid version type: ${type}`);
    }

    const { data: latestRow } = await serviceClient
      .from("app_versions")
      .select("version_number")
      .eq("app_id", appId)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();

    const currentLatest = latestRow ? Number(latestRow.version_number) : 0;
    if (expectedLatestVersion !== null && expectedLatestVersion !== undefined) {
      if (Number(expectedLatestVersion) !== currentLatest) {
        throw new HttpError(409, `Version conflict: expected latest #${expectedLatestVersion}, found #${currentLatest}`);
      }
    }

    const nextVersionNumber = currentLatest + 1;
    const cleanCommit = String(commitMessage || "").trim().slice(0, 300);
    const summary = buildVersionSummary(changes, type, cleanCommit);

    const { data: inserted, error } = await serviceClient
      .from("app_versions")
      .insert({
        app_id: appId,
        version_number: nextVersionNumber,
        type,
        summary,
        commit_message: cleanCommit || summary.slice(0, 300),
        edit_request_id: editRequestId || null,
        author_uid: authorUid,
        author_name: authorName,
        author_photo: authorPhoto,
        changes: changes || {},
        full_snapshot: fullSnapshot || {},
        created_at: new Date().toISOString()
      })
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505") throw new HttpError(409, "Version number conflict; retry request");
      throw new HttpError(400, error.message);
    }

    return mapDbVersionToClient(inserted);
  }

  async function createVersion(req, config, appId, body = {}) {
    if (!authService) throw new HttpError(500, "Auth service required");
    const cleanId = String(appId || "").trim();
    if (!cleanId) throw new HttpError(400, "App ID is required");

    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerRole(serviceClient, authUser.id);

    const { data: appRow } = await serviceClient.from("apps").select("*").eq("id", cleanId).maybeSingle();
    if (!appRow) throw new HttpError(404, "App not found");

    const allowed = await canEditApp(serviceClient, authUser.id, callerMeta, appRow);
    if (!allowed) throw new HttpError(403, "Forbidden: insufficient privileges to create version");

    const version = await createVersionInternal(serviceClient, cleanId, {
      changes: body.changes && typeof body.changes === "object" ? body.changes : {},
      commitMessage: body.commitMessage || "",
      authorUid: authUser.id,
      authorName: callerMeta.displayName,
      authorPhoto: callerMeta.photoUrl,
      type: body.type || "edit",
      editRequestId: body.editRequestId || null,
      fullSnapshot: body.fullSnapshot || mapDbAppToClient(appRow),
      expectedLatestVersion: body.expectedLatestVersion
    });

    return { version };
  }

  async function updateVersionMetadata(req, config, appId, versionId, body = {}) {
    if (!authService) throw new HttpError(500, "Auth service required");
    const cleanAppId = String(appId || "").trim();
    const cleanVerId = String(versionId || "").trim();
    if (!cleanAppId || !UUID_RE.test(cleanVerId)) {
      throw new HttpError(400, "Valid appId and versionId UUID are required");
    }

    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerRole(serviceClient, authUser.id);

    const { data: appRow } = await serviceClient.from("apps").select("*").eq("id", cleanAppId).maybeSingle();
    if (!appRow) throw new HttpError(404, "App not found");

    const allowed = await canEditApp(serviceClient, authUser.id, callerMeta, appRow);
    if (!allowed) throw new HttpError(403, "Forbidden: insufficient privileges to update version metadata");

    const { data: existingVer } = await serviceClient
      .from("app_versions")
      .select("*")
      .eq("id", cleanVerId)
      .maybeSingle();
    if (!existingVer) throw new HttpError(404, "Version not found");
    if (existingVer.app_id !== cleanAppId) throw new HttpError(400, "Version does not belong to this app");

    const update = {};
    if (typeof body.commitMessage === "string") update.commit_message = body.commitMessage.trim().slice(0, 300);
    if (typeof body.summary === "string") update.summary = body.summary.trim().slice(0, 500);
    if (Object.keys(update).length === 0) {
      throw new HttpError(400, "No valid version metadata fields provided (commitMessage, summary)");
    }

    const { data: updated, error } = await serviceClient
      .from("app_versions")
      .update(update)
      .eq("id", cleanVerId)
      .eq("app_id", cleanAppId)
      .select("*")
      .single();

    if (error) throw new HttpError(400, error.message);
    return { version: mapDbVersionToClient(updated) };
  }

  async function restoreVersion(req, config, appId, versionId) {
    if (!authService) throw new HttpError(500, "Auth service required");
    const cleanAppId = String(appId || "").trim();
    const cleanVerId = String(versionId || "").trim();
    if (!cleanAppId || !UUID_RE.test(cleanVerId)) {
      throw new HttpError(400, "Valid appId and versionId UUID are required");
    }

    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerRole(serviceClient, authUser.id);

    if (!["admin", "openlib-team"].includes(callerMeta.role)) {
      throw new HttpError(403, "Only admins or OpenLib team can restore historical app versions");
    }

    const [{ data: appRow }, { data: verRow }] = await Promise.all([
      serviceClient.from("apps").select("*").eq("id", cleanAppId).maybeSingle(),
      serviceClient.from("app_versions").select("*").eq("id", cleanVerId).maybeSingle()
    ]);

    if (!appRow) throw new HttpError(404, "App not found");
    if (!verRow) throw new HttpError(404, "Version not found");
    if (verRow.app_id !== cleanAppId) throw new HttpError(400, "Version does not belong to this app");

    const snapshot = verRow.full_snapshot || {};
    if (!Object.keys(snapshot).length) {
      throw new HttpError(400, "No snapshot available for this version");
    }

    const restoreFields = buildEditableAppFields(snapshot, { partial: true });
    restoreFields.updated_at = new Date().toISOString();

    const oldClient = mapDbAppToClient(appRow);
    const { data: updatedRow, error: updErr } = await serviceClient
      .from("apps")
      .update(restoreFields)
      .eq("id", cleanAppId)
      .select("*")
      .single();

    if (updErr) throw new HttpError(400, updErr.message);

    const newClient = mapDbAppToClient(updatedRow);
    const restoreChanges = {};
    for (const k of Object.keys(oldClient)) {
      if (["id", "likes", "dislikes", "views", "opens", "downloads", "avgRating", "reviewCount", "ownerType", "ownerId", "ownerUserId", "ownerOrgId", "addedBy", "createdAt", "updatedAt"].includes(k)) {
        continue;
      }
      if (JSON.stringify(oldClient[k]) !== JSON.stringify(newClient[k])) {
        restoreChanges[k] = { old: oldClient[k], new: newClient[k] };
      }
    }

    const newVersion = await createVersionInternal(serviceClient, cleanAppId, {
      changes: restoreChanges,
      commitMessage: `Restored to version #${verRow.version_number}`,
      authorUid: authUser.id,
      authorName: callerMeta.displayName,
      authorPhoto: callerMeta.photoUrl,
      type: "restore",
      fullSnapshot: newClient
    });

    return {
      app: newClient,
      version: newVersion
    };
  }

  async function deleteApp(req, config, appId) {
    if (!authService) throw new HttpError(500, "Auth service required");
    const cleanId = String(appId || "").trim();
    if (!cleanId) throw new HttpError(400, "App ID is required");

    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const callerMeta = await loadCallerRole(serviceClient, authUser.id);

    if (callerMeta.role !== "admin") {
      throw new HttpError(403, "Only admins can permanently delete apps");
    }

    const { data: appRow } = await serviceClient.from("apps").select("id, name").eq("id", cleanId).maybeSingle();
    if (!appRow) throw new HttpError(404, "App not found");

    const { error } = await serviceClient.from("apps").delete().eq("id", cleanId);
    if (error) throw new HttpError(500, error.message);

    return { deleted: true, appId: cleanId };
  }

  async function trackAppView(req, config, appId) {
    const cleanId = String(appId || "").trim();
    if (!cleanId) throw new HttpError(400, "App ID is required");
    const { authUser } = await resolveReadClient(req, config);
    const serviceClient = makeServiceClient(config);

    const { data: appRow } = await serviceClient.from("apps").select("id, views").eq("id", cleanId).maybeSingle();
    if (!appRow) throw new HttpError(404, "App not found");

    if (authUser?.id) {
      const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const { data: recent } = await serviceClient
        .from("app_views")
        .select("id")
        .eq("app_id", cleanId)
        .eq("user_id", authUser.id)
        .gte("created_at", oneHourAgo)
        .limit(1);
      if (recent && recent.length > 0) {
        return { incremented: false, views: Number(appRow.views || 0) };
      }
      await serviceClient.from("app_views").insert({ app_id: cleanId, user_id: authUser.id });
    }

    const nextViews = Number(appRow.views || 0) + 1;
    await serviceClient.from("apps").update({ views: nextViews }).eq("id", cleanId);
    return { incremented: true, views: nextViews };
  }

  async function trackAppDownload(req, config, appId) {
    const cleanId = String(appId || "").trim();
    if (!cleanId) throw new HttpError(400, "App ID is required");
    const { authUser } = await resolveReadClient(req, config);
    const serviceClient = makeServiceClient(config);

    const { data: appRow } = await serviceClient.from("apps").select("id, downloads").eq("id", cleanId).maybeSingle();
    if (!appRow) throw new HttpError(404, "App not found");

    const { error: dlErr } = await serviceClient.from("app_downloads").insert({
      app_id: cleanId,
      user_id: authUser?.id || null,
      is_anonymous: !authUser?.id
    });
    if (dlErr) throw new HttpError(500, dlErr.message);

    const nextDownloads = Number(appRow.downloads || 0) + 1;
    await serviceClient.from("apps").update({ downloads: nextDownloads }).eq("id", cleanId);
    return { downloads: nextDownloads };
  }

  async function getWeeklyDownloads(_req, config, appId) {
    const cleanId = String(appId || "").trim();
    if (!cleanId) throw new HttpError(400, "App ID is required");
    const serviceClient = makeServiceClient(config);
    const oneWeekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { count, error } = await serviceClient
      .from("app_downloads")
      .select("id", { count: "exact", head: true })
      .eq("app_id", cleanId)
      .gte("created_at", oneWeekAgo);
    if (error) throw new HttpError(500, error.message);
    return { count: Number(count || 0) };
  }

  async function trackAppOpen(req, config, appId) {
    const cleanId = String(appId || "").trim();
    if (!cleanId) throw new HttpError(400, "App ID is required");
    const { authUser } = await resolveReadClient(req, config);
    const serviceClient = makeServiceClient(config);

    const { data: appRow } = await serviceClient.from("apps").select("id, opens").eq("id", cleanId).maybeSingle();
    if (!appRow) throw new HttpError(404, "App not found");

    if (authUser?.id) {
      const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const { data: recent } = await serviceClient
        .from("app_opens")
        .select("id")
        .eq("app_id", cleanId)
        .eq("user_id", authUser.id)
        .gte("created_at", oneHourAgo)
        .limit(1);
      if (recent && recent.length > 0) {
        return { incremented: false, opens: Number(appRow.opens || 0) };
      }
    }

    const { error: openErr } = await serviceClient.from("app_opens").insert({
      app_id: cleanId,
      user_id: authUser?.id || null,
      is_anonymous: !authUser?.id
    });
    if (openErr) throw new HttpError(500, openErr.message);

    const nextOpens = Number(appRow.opens || 0) + 1;
    await serviceClient.from("apps").update({ opens: nextOpens }).eq("id", cleanId);
    return { incremented: true, opens: nextOpens };
  }

  async function trackUserActivity(req, config, body = {}) {
    if (!authService) throw new HttpError(500, "Auth service required");
    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const action = String(body.action || "").trim();
    if (!action) throw new HttpError(400, "action is required");

    const { data: ur } = await serviceClient
      .from("user_records")
      .select("activity")
      .eq("profile_id", authUser.id)
      .maybeSingle();

    const activity = { ...(ur?.activity || {}) };
    if (["appsSubmitted", "editsProposed", "ratingsGiven", "reviewsDone", "appsAdded"].includes(action)) {
      activity[action] = Number(activity[action] || 0) + 1;
      await serviceClient
        .from("user_records")
        .update({ activity, updated_at: new Date().toISOString() })
        .eq("profile_id", authUser.id);
    }

    await serviceClient.from("user_activity").insert({
      uid: authUser.id,
      action,
      app_id: body.appId ? String(body.appId).trim() : null,
      metadata: body.metadata && typeof body.metadata === "object" ? body.metadata : {}
    });

    return { ok: true, activity };
  }

  return {
    listApps,
    suggestApps,
    getAppById,
    listAppVersions,
    createApp,
    updateApp,
    deleteApp,
    transferAppOwnership,
    createVersion,
    updateVersionMetadata,
    restoreVersion,
    trackAppView,
    trackAppDownload,
    getWeeklyDownloads,
    trackAppOpen,
    trackUserActivity
  };
}

module.exports = {
  mapDbAppToClient,
  mapDbVersionToClient,
  slugifyAppId,
  validateSafeUrl,
  buildEditableAppFields,
  buildVersionSummary,
  createAppsService
};
