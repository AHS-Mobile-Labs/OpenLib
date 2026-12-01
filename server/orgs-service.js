const { createAnonClient, createUserClient, createServiceClient } = require("./supabase");
const { HttpError, extractBearerToken } = require("./auth-service");
const { slugifyAppId, validateSafeUrl } = require("./apps-service");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ORG_ROLES = new Set(["contributor", "maintainer"]);

function normalizeTaxonomyLabel(value) {
  return String(value ?? "").trim().replace(/[<>"'`]/g, "").replace(/\s+/g, " ").slice(0, 80);
}

function normalizeTaxonomyCategories(categories) {
  if (!Array.isArray(categories)) return [];
  const seen = new Set();
  const out = [];
  for (const cat of categories) {
    const rawName = typeof cat === "string" ? cat : cat?.name;
    const name = normalizeTaxonomyLabel(rawName);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const subs = [];
    const seenSubs = new Set(["general"]);
    if (Array.isArray(cat?.subcategories)) {
      for (const s of cat.subcategories) {
        const label = normalizeTaxonomyLabel(s);
        if (!label) continue;
        const sk = label.toLowerCase();
        if (seenSubs.has(sk)) continue;
        seenSubs.add(sk);
        subs.push(label);
      }
    }
    out.push({ name, subcategories: subs });
  }
  return out;
}

function mapDbOrgToClient(orgRow, memberRows = [], appIds = []) {
  if (!orgRow) return null;
  return {
    id: orgRow.id,
    legacyDocId: orgRow.legacy_doc_id || null,
    name: orgRow.name,
    slug: orgRow.slug,
    corporationName: orgRow.corporation_name || "",
    description: orgRow.description || "",
    website: orgRow.website || "",
    logoURL: orgRow.logo_url || "",
    ownerType: orgRow.owner_type || "user",
    ownerId: orgRow.owner_id,
    verified: Boolean(orgRow.verified),
    members: (memberRows || []).map((m) => ({
      uid: m.profile_id,
      role: m.role,
      displayName: m.display_name_snapshot || "Member",
      joinedAt: m.joined_at || null
    })),
    apps: appIds || [],
    createdAt: orgRow.created_at || null,
    updatedAt: orgRow.updated_at || null
  };
}

function createOrgsService(deps = {}) {
  const makeAnonClient = deps.createAnonClient || createAnonClient;
  const makeUserClient = deps.createUserClient || createUserClient;
  const makeServiceClient = deps.createServiceClient || createServiceClient;
  const authService = deps.authService;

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

  async function loadOrgWithMembers(client, orgId) {
    const [{ data: orgRow, error: oErr }, { data: members, error: mErr }, { data: orgApps }] = await Promise.all([
      client.from("organizations").select("*").eq("id", orgId).maybeSingle(),
      client.from("organization_members").select("*").eq("organization_id", orgId).order("joined_at", { ascending: true }),
      client.from("apps").select("id").eq("owner_type", "organization").eq("owner_org_id", orgId)
    ]);
    if (oErr) throw new HttpError(500, oErr.message);
    if (mErr) throw new HttpError(500, mErr.message);
    if (!orgRow) return null;
    return mapDbOrgToClient(orgRow, members || [], (orgApps || []).map((a) => a.id));
  }

  // ── Taxonomy ───────────────────────────────────────────────────────────────

  async function getTaxonomy(_req, config) {
    const anonClient = makeAnonClient(config);
    const { data, error } = await anonClient.from("config").select("value, updated_at, updated_by").eq("key", "taxonomy").maybeSingle();
    if (error) throw new HttpError(500, error.message);
    if (!data) return { taxonomy: null };
    return {
      taxonomy: {
        categories: normalizeTaxonomyCategories(data.value?.categories || []),
        updatedAt: data.updated_at || data.value?.updatedAt || null,
        updatedBy: data.updated_by || data.value?.updatedBy || null
      }
    };
  }

  async function updateTaxonomy(req, config, body = {}) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);
    const { data: ur } = await serviceClient.from("user_records").select("role").eq("profile_id", authUser.id).maybeSingle();
    if (ur?.role !== "admin") throw new HttpError(403, "Only admins can manage categories");

    const normalized = normalizeTaxonomyCategories(body.categories);
    if (!normalized.length) throw new HttpError(400, "Add at least one category");

    const nowIso = new Date().toISOString();
    const { error } = await userClient.from("config").upsert({
      key: "taxonomy",
      value: { categories: normalized, updatedAt: nowIso, updatedBy: authUser.id },
      updated_by: authUser.id,
      updated_at: nowIso
    }, { onConflict: "key" });
    if (error) throw new HttpError(403, error.message);

    return { taxonomy: { categories: normalized, updatedAt: nowIso, updatedBy: authUser.id } };
  }

  // ── Organizations ──────────────────────────────────────────────────────────

  async function listOrganizations(_req, config, searchParams = new URLSearchParams()) {
    const anonClient = makeAnonClient(config);
    const serviceClient = makeServiceClient(config);
    const rawUserId = String(searchParams.get("userId") || "").trim();
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") || "100", 10) || 100));

    let orgIdsFilter = null;
    if (rawUserId) {
      const targetUuid = await resolveUidAlias(serviceClient, rawUserId);
      if (!targetUuid) return { organizations: [] };
      const { data: memRows, error: mErr } = await anonClient
        .from("organization_members")
        .select("organization_id")
        .eq("profile_id", targetUuid);
      if (mErr) throw new HttpError(500, mErr.message);
      orgIdsFilter = (memRows || []).map((r) => r.organization_id);
      if (!orgIdsFilter.length) return { organizations: [] };
    }

    let q = anonClient.from("organizations").select("*").order("created_at", { ascending: false }).limit(limit);
    if (orgIdsFilter) q = q.in("id", orgIdsFilter);

    const { data: orgRows, error: oErr } = await q;
    if (oErr) throw new HttpError(500, oErr.message);
    const orgIds = (orgRows || []).map((o) => o.id);
    if (!orgIds.length) return { organizations: [] };

    const { data: allMembers } = await anonClient.from("organization_members").select("*").in("organization_id", orgIds);
    const membersByOrg = new Map();
    for (const m of allMembers || []) {
      if (!membersByOrg.has(m.organization_id)) membersByOrg.set(m.organization_id, []);
      membersByOrg.get(m.organization_id).push(m);
    }

    return {
      organizations: (orgRows || []).map((o) => mapDbOrgToClient(o, membersByOrg.get(o.id) || []))
    };
  }

  async function getOrganization(_req, config, orgId) {
    const cleanId = String(orgId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid orgId UUID is required");
    const anonClient = makeAnonClient(config);
    const org = await loadOrgWithMembers(anonClient, cleanId);
    if (!org) throw new HttpError(404, "Organization not found");
    return { organization: org };
  }

  async function createOrganization(req, config, body = {}) {
    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);

    const name = String(body.name || "").trim().slice(0, 120);
    if (!name) throw new HttpError(400, "Organization name is required");
    const slug = slugifyAppId(name);
    if (!slug) throw new HttpError(400, "Invalid organization name");

    const { data: dup } = await serviceClient.from("organizations").select("id").eq("slug", slug).maybeSingle();
    if (dup) throw new HttpError(409, "Organization name already taken");

    const { data: profile } = await serviceClient.from("profiles").select("display_name").eq("id", authUser.id).maybeSingle();
    const displayName = profile?.display_name || "Owner";

    const { data: orgRow, error: oErr } = await userClient
      .from("organizations")
      .insert({
        name,
        slug,
        description: String(body.description || "").trim().slice(0, 1000),
        logo_url: body.logoURL ? validateSafeUrl(body.logoURL, "logoURL", { allowRelative: true }) : "",
        website: body.website ? validateSafeUrl(body.website, "website") : "",
        owner_type: "user",
        owner_id: authUser.id,
        verified: false
      })
      .select("*")
      .single();
    if (oErr) throw new HttpError(400, oErr.message);

    const { error: mErr } = await serviceClient.from("organization_members").insert({
      organization_id: orgRow.id,
      profile_id: authUser.id,
      role: "owner",
      display_name_snapshot: displayName
    });
    if (mErr) {
      await serviceClient.from("organizations").delete().eq("id", orgRow.id);
      throw new HttpError(500, mErr.message);
    }

    const full = await loadOrgWithMembers(serviceClient, orgRow.id);
    return { organization: full };
  }

  async function updateOrganization(req, config, orgId, body = {}) {
    const cleanId = String(orgId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid orgId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);

    const [{ data: existing }, { data: member }, { data: ur }] = await Promise.all([
      serviceClient.from("organizations").select("*").eq("id", cleanId).maybeSingle(),
      serviceClient.from("organization_members").select("role").eq("organization_id", cleanId).eq("profile_id", authUser.id).maybeSingle(),
      serviceClient.from("user_records").select("role").eq("profile_id", authUser.id).maybeSingle()
    ]);
    if (!existing) throw new HttpError(404, "Organization not found");
    if (ur?.role !== "admin" && (!member || !["owner", "maintainer"].includes(member.role))) {
      throw new HttpError(403, "Forbidden: organization owner or maintainer required");
    }

    const update = { updated_at: new Date().toISOString() };
    if (body.name !== undefined) {
      const nextName = String(body.name || "").trim().slice(0, 120);
      if (!nextName) throw new HttpError(400, "Organization name cannot be empty");
      update.name = nextName;
      update.slug = slugifyAppId(nextName);
    }
    if (body.description !== undefined) update.description = String(body.description || "").trim().slice(0, 1000);
    if (body.logoURL !== undefined) update.logo_url = validateSafeUrl(body.logoURL, "logoURL", { allowRelative: true });
    if (body.website !== undefined) update.website = validateSafeUrl(body.website, "website");

    const { error } = await userClient.from("organizations").update(update).eq("id", cleanId);
    if (error) throw new HttpError(400, error.message);
    return { organization: await loadOrgWithMembers(serviceClient, cleanId) };
  }

  async function addOrganizationMember(req, config, orgId, body = {}) {
    const cleanId = String(orgId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid orgId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);

    const [{ data: existing }, { data: callerMem }, { data: ur }] = await Promise.all([
      serviceClient.from("organizations").select("id").eq("id", cleanId).maybeSingle(),
      serviceClient.from("organization_members").select("role").eq("organization_id", cleanId).eq("profile_id", authUser.id).maybeSingle(),
      serviceClient.from("user_records").select("role").eq("profile_id", authUser.id).maybeSingle()
    ]);
    if (!existing) throw new HttpError(404, "Organization not found");
    if (ur?.role !== "admin" && (!callerMem || !["owner", "maintainer"].includes(callerMem.role))) {
      throw new HttpError(403, "Forbidden");
    }

    const role = String(body.role || "contributor").trim();
    if (!ORG_ROLES.has(role)) throw new HttpError(400, "Invalid organization member role");

    const email = String(body.email || "").trim().toLowerCase();
    if (!email) throw new HttpError(400, "Member email is required");

    const { data: targetProfile } = await serviceClient
      .from("profiles")
      .select("id, display_name")
      .eq("email", email)
      .maybeSingle();
    if (!targetProfile) throw new HttpError(404, "User not found. They must sign in to OpenLib first.");

    const { data: dup } = await serviceClient
      .from("organization_members")
      .select("profile_id")
      .eq("organization_id", cleanId)
      .eq("profile_id", targetProfile.id)
      .maybeSingle();
    if (dup) throw new HttpError(409, "Already a member");

    const { error } = await userClient.from("organization_members").insert({
      organization_id: cleanId,
      profile_id: targetProfile.id,
      role,
      display_name_snapshot: targetProfile.display_name || "Member"
    });
    if (error) throw new HttpError(403, error.message);

    return { organization: await loadOrgWithMembers(serviceClient, cleanId) };
  }

  async function removeOrganizationMember(req, config, orgId, rawMemberUid) {
    const cleanId = String(orgId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid orgId UUID is required");

    const { authUser, userClient } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);

    const targetUid = await resolveUidAlias(serviceClient, rawMemberUid);
    if (!targetUid) throw new HttpError(404, "Member not found");

    const [{ data: existing }, { data: callerMem }, { data: ur }] = await Promise.all([
      serviceClient.from("organizations").select("owner_id").eq("id", cleanId).maybeSingle(),
      serviceClient.from("organization_members").select("role").eq("organization_id", cleanId).eq("profile_id", authUser.id).maybeSingle(),
      serviceClient.from("user_records").select("role").eq("profile_id", authUser.id).maybeSingle()
    ]);
    if (!existing) throw new HttpError(404, "Organization not found");
    if (targetUid === existing.owner_id) throw new HttpError(400, "Cannot remove the owner");
    if (ur?.role !== "admin" && callerMem?.role !== "owner") {
      throw new HttpError(403, "Only the owner can remove members");
    }

    const { error } = await userClient
      .from("organization_members")
      .delete()
      .eq("organization_id", cleanId)
      .eq("profile_id", targetUid);
    if (error) throw new HttpError(403, error.message);

    return { organization: await loadOrgWithMembers(serviceClient, cleanId) };
  }

  async function transferOrganization(req, config, orgId, body = {}) {
    const cleanId = String(orgId || "").trim();
    if (!UUID_RE.test(cleanId)) throw new HttpError(400, "Valid orgId UUID is required");

    const { authUser } = await authService.authenticateRequest(req, config);
    const serviceClient = makeServiceClient(config);

    const [{ data: existing }, { data: ur }] = await Promise.all([
      serviceClient.from("organizations").select("*").eq("id", cleanId).maybeSingle(),
      serviceClient.from("user_records").select("role").eq("profile_id", authUser.id).maybeSingle()
    ]);
    if (!existing) throw new HttpError(404, "Organization not found");
    if (existing.owner_id !== authUser.id && ur?.role !== "admin") {
      throw new HttpError(403, "Only the current owner can transfer ownership");
    }

    const nowIso = new Date().toISOString();
    if (body.corporationName) {
      const corp = String(body.corporationName || "").trim().slice(0, 120);
      const { error } = await serviceClient
        .from("organizations")
        .update({ owner_type: "corporation", corporation_name: corp, updated_at: nowIso })
        .eq("id", cleanId);
      if (error) throw new HttpError(500, error.message);
      return { organization: await loadOrgWithMembers(serviceClient, cleanId) };
    }

    const newOwnerUid = await resolveUidAlias(serviceClient, body.newOwnerUid);
    if (!newOwnerUid) throw new HttpError(404, "New owner not found");
    const { data: newOwnerProfile } = await serviceClient.from("profiles").select("id, display_name").eq("id", newOwnerUid).maybeSingle();
    if (!newOwnerProfile) throw new HttpError(404, "New owner not found");

    const { error: oErr } = await serviceClient
      .from("organizations")
      .update({ owner_id: newOwnerUid, updated_at: nowIso })
      .eq("id", cleanId);
    if (oErr) throw new HttpError(500, oErr.message);

    await serviceClient
      .from("organization_members")
      .update({ role: "maintainer" })
      .eq("organization_id", cleanId)
      .eq("profile_id", existing.owner_id);

    await serviceClient.from("organization_members").upsert({
      organization_id: cleanId,
      profile_id: newOwnerUid,
      role: "owner",
      display_name_snapshot: newOwnerProfile.display_name || "Owner",
      joined_at: nowIso
    }, { onConflict: "organization_id,profile_id" });

    return { organization: await loadOrgWithMembers(serviceClient, cleanId) };
  }

  return {
    getTaxonomy,
    updateTaxonomy,
    listOrganizations,
    getOrganization,
    createOrganization,
    updateOrganization,
    addOrganizationMember,
    removeOrganizationMember,
    transferOrganization
  };
}

module.exports = {
  normalizeTaxonomyCategories,
  mapDbOrgToClient,
  createOrgsService
};
