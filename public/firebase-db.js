// ── OpenLib Database Facade ─────────────────────────────────────────────────
// Routed cleanly to Node.js 22 + Supabase PostgreSQL backend APIs.
// Full original Firestore implementation preserved in firebase-db.rollback.js.

import { getAccessToken, refreshAccessToken, getCurrentUser, clearAppsCache } from './firebase-config.js?v=1795721619';

async function getBearerToken() {
  return getAccessToken() || (await refreshAccessToken().catch(() => null));
}

async function authApiFetch(apiPath, { method = "GET", body, requireAuth = true } = {}) {
  const token = await getBearerToken();
  if (requireAuth && !token) {
    throw new Error("Authentication required");
  }
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(apiPath, {
    method,
    headers,
    credentials: "same-origin",
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Auth API failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

const ADMIN_ROLES = ["admin"];
const TEAM_ROLES = ["admin", "openlib-team"];
const CONTENT_MODERATOR_ROLES = ["maintainer", "openlib-team", "admin"];
const ROLE_CHANGE_ROLES = ["user", "contributor", "maintainer", "openlib-team", "admin"];
const GENERAL_SUBCATEGORY = "General";

function normalizeTaxonomyLabel(value) {
  return String(value ?? "").trim().replace(/[<>"'`]/g, "").replace(/\s+/g, " ").slice(0, 80);
}

function normalizeTaxonomyCategories(categories) {
  if (!Array.isArray(categories)) return [];

  const seenCategories = new Set();
  return categories.reduce((list, category) => {
    const name = normalizeTaxonomyLabel(typeof category === "string" ? category : category?.name);
    const key = name.toLowerCase();
    if (!name || seenCategories.has(key)) return list;
    seenCategories.add(key);

    const seenSubcategories = new Set();
    const subcategories = (Array.isArray(category?.subcategories) ? category.subcategories : [])
      .map(normalizeTaxonomyLabel)
      .filter(subcategory => {
        const subcategoryKey = subcategory.toLowerCase();
        if (!subcategory || subcategoryKey === GENERAL_SUBCATEGORY.toLowerCase() || seenSubcategories.has(subcategoryKey)) {
          return false;
        }
        seenSubcategories.add(subcategoryKey);
        return true;
      })
      .slice(0, 100);

    list.push({ name, subcategories });
    return list;
  }, []).slice(0, 80);
}

const CONTRIBUTOR_REQUIREMENTS = {
  minAccountAgeDays: 14,
  minReputation: 50,
  minApprovedApps: 3,
  alternateAccountAgeDays: 30
};

function isAdminRole(role) {
  return ADMIN_ROLES.includes(role);
}

function isTeamRole(role) {
  return TEAM_ROLES.includes(role);
}

function isContentModeratorRole(role) {
  return CONTENT_MODERATOR_ROLES.includes(role);
}

function accountAgeDays(record, nowMs = Date.now()) {
  const createdAt = record?.createdAt ? new Date(record.createdAt).getTime() : nowMs;
  if (!Number.isFinite(createdAt)) return 0;
  return Math.max(0, Math.floor((nowMs - createdAt) / 86400000));
}

function reputationScore(record) {
  return Number(record?.reputation?.score || 0);
}

function approvedSubmissionCount(record) {
  return Number(record?.approvedAppSubmissions || 0);
}

function moderationActionCount(record) {
  return Number(record?.moderationActions || 0);
}

function meetsContributorRequirements(record) {
  if (!record || (record.role || "user") !== "user") return false;
  const ageDays = accountAgeDays(record);
  const approvedApps = approvedSubmissionCount(record);
  const hasEnoughHistory = approvedApps >= CONTRIBUTOR_REQUIREMENTS.minApprovedApps
    || ageDays >= CONTRIBUTOR_REQUIREMENTS.alternateAccountAgeDays;

  return ageDays >= CONTRIBUTOR_REQUIREMENTS.minAccountAgeDays
    && record.emailVerified === true
    && reputationScore(record) >= CONTRIBUTOR_REQUIREMENTS.minReputation
    && moderationActionCount(record) === 0
    && hasEnoughHistory;
}

function baseReputation() {
  return {
    score: 0,
    appApproved: 0,
    helpfulReviewUpvotes: 0,
    confirmedBugReports: 0,
    confirmedSpamReports: 0,
    rejectedSpamApps: 0,
    removedReviews: 0,
    accountSuspensions: 0
  };
}

function mergeReputation(existing) {
  return { ...baseReputation(), ...(existing || {}) };
}

// ═══════════════════════════════════════════════════════════════════════════════
//  USER RECORDS — Collection: user_records/{uid}
// ═══════════════════════════════════════════════════════════════════════════════

export async function createOrUpdateUserRecord(user) {
  if (!user) return null;
  try {
    const sessionData = await authApiFetch("/api/auth/session", { requireAuth: true });
    return sessionData?.userRecord || null;
  } catch (e) {
    console.error("Error syncing Supabase user session:", e);
    return null;
  }
}

export async function getUserRecord(uid) {
  if (!uid) return null;
  try {
    const data = await authApiFetch(`/api/auth/resolve-uid?uid=${encodeURIComponent(uid)}`, { requireAuth: false });
    return data?.userRecord || null;
  } catch (e) {
    if (e.status !== 404) {
      console.error("Error resolving user record:", e);
    }
    return null;
  }
}

export async function verifyAdminAccessServerSide({ requireSiteAdmin = false } = {}) {
  try {
    const scope = requireSiteAdmin ? "site" : "moderator";
    return await authApiFetch(`/api/auth/admin/check?scope=${scope}`, { requireAuth: true });
  } catch (_) {
    return { authorized: false, isAdmin: false, isSiteAdmin: false, canModerateContent: false, permissions: null };
  }
}

export async function findUserByEmail(email) {
  try {
    if (!email) return null;
    const users = await getAllUsers(200);
    const norm = String(email).trim().toLowerCase();
    return users.find(u => String(u.email || "").trim().toLowerCase() === norm) || null;
  } catch (e) {
    console.error("Error finding user by email:", e);
    return null;
  }
}

export async function updateUserProfile(uid, data) {
  const current = getCurrentUser();
  if (!current || (uid && uid !== current.uid)) {
    throw new Error("Unauthorized: can only update your own profile");
  }
  const allowed = ["displayName", "bio", "website", "preferences"];
  const payload = {};
  allowed.forEach(k => { if (data[k] !== undefined) payload[k] = data[k]; });
  return await authApiFetch("/api/auth/profile", { method: "POST", body: payload, requireAuth: true });
}

export async function updateUserRole(uid, role, _adminUid) {
  return await authApiFetch(`/api/admin/users/${encodeURIComponent(uid)}/role`, {
    method: "POST",
    body: { role },
    requireAuth: true
  });
}

export async function setAccountVerified(uid, verified, _adminUid) {
  return await authApiFetch(`/api/admin/users/${encodeURIComponent(uid)}/verify`, {
    method: "POST",
    body: { verified: !!verified },
    requireAuth: true
  });
}

export async function setTeamAccount(uid, isTeam, _adminUid) {
  return await authApiFetch(`/api/admin/users/${encodeURIComponent(uid)}/team-account`, {
    method: "POST",
    body: { teamAccount: !!isTeam },
    requireAuth: true
  });
}

export async function getOpenLibTaxonomy() {
  try {
    const data = await authApiFetch("/api/taxonomy", { requireAuth: false });
    if (!data?.taxonomy) return null;
    return {
      ...data.taxonomy,
      categories: normalizeTaxonomyCategories(data.taxonomy.categories)
    };
  } catch (e) {
    console.error("Error getting taxonomy:", e);
    return null;
  }
}

export async function updateOpenLibTaxonomy(categories, _adminUid) {
  const normalized = normalizeTaxonomyCategories(categories);
  if (!normalized.length) throw new Error("Add at least one category");
  const data = await authApiFetch("/api/taxonomy", {
    method: "PATCH",
    body: { categories: normalized },
    requireAuth: true
  });
  return data.taxonomy;
}

export async function getAllUsers(maxResults = 100) {
  try {
    const data = await authApiFetch("/api/auth/admin/users", { requireAuth: true });
    return Array.isArray(data?.users) ? data.users.slice(0, maxResults) : [];
  } catch (e) {
    console.error("Error getting users:", e);
    return [];
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  ORGANIZATIONS — Supabase organizations & organization_members APIs
// ═══════════════════════════════════════════════════════════════════════════════

export async function createOrganization(data, _creatorUid) {
  const res = await authApiFetch("/api/organizations", {
    method: "POST",
    body: data,
    requireAuth: true
  });
  return res.organization;
}

export async function getOrganization(orgId) {
  if (!orgId) return null;
  try {
    const res = await authApiFetch(`/api/organizations/${encodeURIComponent(orgId)}`, { requireAuth: false });
    return res.organization || null;
  } catch (e) {
    if (e.status === 404) return null;
    console.error("Error getting org:", e);
    return null;
  }
}

export async function updateOrganization(orgId, data, _uid) {
  const res = await authApiFetch(`/api/organizations/${encodeURIComponent(orgId)}`, {
    method: "PATCH",
    body: data,
    requireAuth: true
  });
  return res.organization;
}

export async function addOrgMember(orgId, memberEmail, role, _adminUid) {
  const res = await authApiFetch(`/api/organizations/${encodeURIComponent(orgId)}/members`, {
    method: "POST",
    body: { email: memberEmail, role },
    requireAuth: true
  });
  return res.organization;
}

export async function removeOrgMember(orgId, memberUid, _adminUid) {
  const res = await authApiFetch(
    `/api/organizations/${encodeURIComponent(orgId)}/members/${encodeURIComponent(memberUid)}`,
    { method: "DELETE", requireAuth: true }
  );
  return res.organization;
}

export async function transferOwnership(orgId, newOwnerUid, _currentOwnerUid) {
  const res = await authApiFetch(`/api/organizations/${encodeURIComponent(orgId)}/transfer`, {
    method: "POST",
    body: { newOwnerUid },
    requireAuth: true
  });
  return res.organization;
}

export async function transferToCorporation(orgId, corporationName, _currentOwnerUid) {
  const res = await authApiFetch(`/api/organizations/${encodeURIComponent(orgId)}/transfer`, {
    method: "POST",
    body: { corporationName },
    requireAuth: true
  });
  return res.organization;
}

export async function getUserOrganizations(uid) {
  if (!uid) return [];
  try {
    const res = await authApiFetch(`/api/organizations?userId=${encodeURIComponent(uid)}`, { requireAuth: false });
    return res.organizations || [];
  } catch (e) {
    console.error("Error getting user orgs:", e);
    return [];
  }
}

export async function getAllOrganizations(maxResults = 100) {
  try {
    const res = await authApiFetch(`/api/organizations?limit=${encodeURIComponent(maxResults)}`, { requireAuth: false });
    return res.organizations || [];
  } catch (e) {
    console.error("Error getting organizations:", e);
    return [];
  }
}

// ── Org Permission Helpers ───────────────────────────────────────────────────

/**
 * Returns the user's role within an organization, or null if not a member.
 */
export function getOrgMemberRole(org, uid) {
  if (!org || !uid || !org.members) return null;
  const member = org.members.find(m => m.uid === uid);
  return member ? member.role : null;
}

/**
 * Checks if a user has a specific permission level in an org.
 * Permission levels (hierarchical):
 *   "owner"       — full control
 *   "admin"       — owner + maintainer roles can add/edit/delete apps
 *   "contributor"  — can submit apps (may require approval)
 */
export function hasOrgPermission(org, uid, permission) {
  const role = getOrgMemberRole(org, uid);
  if (!role) return false;
  if (permission === "contributor") return true; // all members can contribute
  if (permission === "admin") return ["owner", "maintainer"].includes(role);
  if (permission === "owner") return role === "owner";
  return false;
}

/**
 * Returns orgs where the user has at least the given permission level.
 */
export async function getUserOrgsWithPermission(uid, permission = "contributor") {
  const orgs = await getUserOrganizations(uid);
  return orgs.filter(org => hasOrgPermission(org, uid, permission));
}

// ═══════════════════════════════════════════════════════════════════════════════
//  APP OWNERSHIP & VERSIONS
// ═══════════════════════════════════════════════════════════════════════════════

export async function submitAppWithOwner(payload, userId, ownerType = "user", ownerId = null, orgContext = null) {
  const data = await authApiFetch("/api/submissions", {
    method: "POST",
    body: {
      ...payload,
      ownerType,
      ownerId: ownerId || userId,
      submittedByName: orgContext?.submitterName
    },
    requireAuth: true
  });
  return data.submission?.id;
}

export async function getAppsByOwner(ownerId) {
  if (!ownerId) return [];
  try {
    const data = await authApiFetch(`/api/apps?owner=${encodeURIComponent(ownerId)}&limit=500`, { requireAuth: false });
    return Array.isArray(data?.apps) ? data.apps : [];
  } catch (e) {
    console.error("Error getting apps by owner:", e);
    return [];
  }
}

export async function transferAppOwnership(appId, newOwnerId, newOwnerType, _currentOwnerUid) {
  const result = await authApiFetch(`/api/apps/${encodeURIComponent(appId)}/transfer-ownership`, {
    method: "POST",
    body: { newOwnerId, newOwnerType },
    requireAuth: true
  });
  clearAppsCache();
  return result.app;
}

// ── App Version History ──────────────────────────────────────────────────────

export async function createAppVersion(appId, { changes, commitMessage, type = "edit", editRequestId = null, fullSnapshot, expectedLatestVersion }) {
  const result = await authApiFetch(`/api/apps/${encodeURIComponent(appId)}/versions`, {
    method: "POST",
    body: { changes, commitMessage, type, editRequestId, fullSnapshot, expectedLatestVersion },
    requireAuth: true
  });
  return result.version;
}

export async function getAppVersions(appId) {
  if (!appId) return [];
  try {
    const data = await authApiFetch(`/api/apps/${encodeURIComponent(appId)}/versions`, { requireAuth: false });
    return Array.isArray(data?.versions) ? data.versions : [];
  } catch (e) {
    console.error("Error getting app versions:", e);
    return [];
  }
}

export async function updateAppVersionMetadata(appId, versionId, { commitMessage, summary }) {
  const result = await authApiFetch(`/api/apps/${encodeURIComponent(appId)}/versions/${encodeURIComponent(versionId)}`, {
    method: "PATCH",
    body: { commitMessage, summary },
    requireAuth: true
  });
  return result.version;
}

export async function restoreAppVersion(appId, versionId, _adminUid) {
  const result = await authApiFetch(`/api/apps/${encodeURIComponent(appId)}/versions/${encodeURIComponent(versionId)}/restore`, {
    method: "POST",
    body: {},
    requireAuth: true
  });
  clearAppsCache();
  return result;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  ENHANCED EDIT REQUESTS — PR Workflow with Reviews
// ═══════════════════════════════════════════════════════════════════════════════

export async function addReviewComment(editRequestId, commentText, user) {
  const cleanId = String(editRequestId || "").trim();
  const payload = {
    text: commentText,
    type: "comment",
    authorName: user?.displayName || "Anonymous"
  };
  const data = await authApiFetch(`/api/edit-requests/${encodeURIComponent(cleanId)}/comments`, {
    method: "POST",
    body: payload
  });
  return data.comment;
}

export async function getReviewComments(editRequestId) {
  try {
    const cleanId = String(editRequestId || "").trim();
    if (!cleanId) return [];
    const data = await authApiFetch(`/api/edit-requests/${encodeURIComponent(cleanId)}/comments`, {
      requireAuth: false
    });
    return data.comments || [];
  } catch (e) {
    console.error("Error getting review comments:", e);
    return [];
  }
}

export async function approveEditRequest(editRequestId, _reviewerUid) {
  const data = await authApiFetch(`/api/edit-requests/${encodeURIComponent(editRequestId)}/approve`, {
    method: "POST",
    body: {},
    requireAuth: true
  });
  return data.editRequest;
}

export async function mergeEditRequest(editRequestId, _mergerUid) {
  const data = await authApiFetch(`/api/edit-requests/${encodeURIComponent(editRequestId)}/merge`, {
    method: "POST",
    body: {},
    requireAuth: true
  });
  clearAppsCache();
  return data;
}

export async function rejectEditRequest(editRequestId, _reviewerUid, reason) {
  const data = await authApiFetch(`/api/edit-requests/${encodeURIComponent(editRequestId)}/reject`, {
    method: "POST",
    body: { reason: reason || "" },
    requireAuth: true
  });
  return data.editRequest;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  RECOMMENDATIONS
// ═══════════════════════════════════════════════════════════════════════════════

export async function trackActivity(_uid, action, data = {}) {
  try {
    const token = await getBearerToken();
    if (!token) return;
    await authApiFetch("/api/activity", {
      method: "POST",
      body: { action, appId: data?.appId || null, metadata: data },
      requireAuth: true
    });
  } catch (e) {
    console.error("Error tracking activity:", e);
  }
}

export function computeRecommendations(allApps, _unused, userRecord, bookmarkedAppIds = []) {
  if (!allApps.length) return [];

  const prefCats = userRecord?.preferences?.categories || [];
  const prefPlats = userRecord?.preferences?.platforms || [];

  // Derive category affinity from bookmarks (behavior-based signal)
  const bookmarkSet = new Set(bookmarkedAppIds);
  const bookmarkedCats = {};
  allApps.forEach(app => {
    if (bookmarkSet.has(app.id) && app.category) {
      bookmarkedCats[app.category] = (bookmarkedCats[app.category] || 0) + 1;
    }
  });

  const scored = allApps
    .filter(app => !bookmarkSet.has(app.id)) // Exclude already-bookmarked apps
    .map(app => {
    let score = 0;

    // Category affinity from preferences (25%)
    if (prefCats.length > 0 && prefCats.includes(app.category)) score += 25;

    // Category affinity from bookmarks behavior (25%)
    if (bookmarkedCats[app.category]) {
      score += Math.min(25, bookmarkedCats[app.category] * 8);
    }

    // Popularity (25%)
    const pop = ((app.likes || 0) * 1.5) + ((app.views || 0) * 0.01) + ((app.opens || 0) * 0.5) + ((app.downloads || 0) * 0.5);
    score += Math.min(25, pop);

    // Freshness (10%)
    if (app.createdAt) {
      const days = (Date.now() - new Date(app.createdAt).getTime()) / 86400000;
      score += Math.max(0, 10 - (days * 0.07));
    }

    // Platform match (10%)
    if (prefPlats.length > 0 && app.platforms?.some(p => prefPlats.includes(p))) score += 10;

    // Discovery bonus (5%) — categories user hasn't seen yet
    if (prefCats.length > 0 && !prefCats.includes(app.category) && !bookmarkedCats[app.category]) score += 5;

    return { ...app, _recScore: score };
  });

  scored.sort((a, b) => b._recScore - a._recScore);
  return scored.slice(0, 8);
}

// ═══════════════════════════════════════════════════════════════════════════════
//  ADMIN / OPENLIB TEAM CONTROLS
// ═══════════════════════════════════════════════════════════════════════════════

export async function isAdminOrTeam(uid) {
  const user = await getUserRecord(uid);
  return user && isTeamRole(user.role);
}

export async function isAdmin(uid) {
  const user = await getUserRecord(uid);
  return user && isAdminRole(user.role);
}

export async function isContentModerator(uid) {
  const user = await getUserRecord(uid);
  return user && isContentModeratorRole(user.role);
}

export async function adminAddApp(appData, _adminUid) {
  const result = await authApiFetch("/api/apps", {
    method: "POST",
    body: appData,
    requireAuth: true
  });
  clearAppsCache();
  return result.app;
}

export async function adminUpdateApp(appId, data, _adminUid) {
  const result = await authApiFetch(`/api/apps/${encodeURIComponent(appId)}`, {
    method: "PATCH",
    body: data,
    requireAuth: true
  });
  clearAppsCache();
  return result;
}

export async function adminRemoveApp(appId, _adminUid) {
  const res = await authApiFetch(`/api/apps/${encodeURIComponent(appId)}`, {
    method: "DELETE",
    requireAuth: true
  });
  clearAppsCache();
  return res;
}

export async function getAllPendingSubmissions() {
  return await getAllSubmissions("pending", 100);
}

export async function getAllEditRequests(statusFilter, maxResults = 100) {
  try {
    const qs = new URLSearchParams();
    if (statusFilter) qs.set("status", statusFilter);
    qs.set("limit", String(maxResults || 100));
    const data = await authApiFetch(`/api/edit-requests?${qs.toString()}`, { requireAuth: false });
    return data.editRequests || [];
  } catch (e) {
    console.error("Error getting all edit requests:", e);
    return [];
  }
}

export async function approveSubmission(submissionId, _adminUid) {
  const data = await authApiFetch(`/api/submissions/${encodeURIComponent(submissionId)}/approve`, {
    method: "POST",
    body: {},
    requireAuth: true
  });
  clearAppsCache();
  return data.app;
}

export async function rejectSubmission(submissionId, _adminUid, reason) {
  const data = await authApiFetch(`/api/submissions/${encodeURIComponent(submissionId)}/reject`, {
    method: "POST",
    body: { reason: reason || "" },
    requireAuth: true
  });
  return data.submission;
}

// Request changes on a submission (team review)
export async function requestChangesOnSubmission(submissionId, _adminUid, comment) {
  const data = await authApiFetch(`/api/submissions/${encodeURIComponent(submissionId)}/request-changes`, {
    method: "POST",
    body: { comment: comment || "" },
    requireAuth: true
  });
  return data.submission;
}

// Get all submissions with optional status filter (for admin queue)
export async function getAllSubmissions(statusFilter, maxResults = 100) {
  try {
    const qs = new URLSearchParams();
    if (statusFilter) qs.set("status", statusFilter);
    qs.set("limit", String(maxResults || 100));
    const data = await authApiFetch(`/api/submissions?${qs.toString()}`, { requireAuth: true });
    return data.submissions || [];
  } catch (e) {
    console.error("Error getting submissions:", e);
    return [];
  }
}

// Get a single submission by ID (for admin detail view)
export async function getSubmission(submissionId) {
  try {
    const data = await authApiFetch(`/api/submissions/${encodeURIComponent(submissionId)}`, { requireAuth: true });
    return data.submission || null;
  } catch (e) {
    if (e.status === 404) return null;
    console.error("Error getting submission:", e, "| ID:", submissionId);
    return null;
  }
}

// Get submissions for a specific user
export async function getUserSubmissions(uid) {
  try {
    const data = await authApiFetch(`/api/users/${encodeURIComponent(uid)}/submissions`, { requireAuth: true });
    return data.submissions || [];
  } catch (e) {
    console.error("Error getting user submissions:", e);
    return [];
  }
}

// User updates their submission after changes were requested
export async function updateSubmission(submissionId, _uid, updatedData) {
  const data = await authApiFetch(`/api/submissions/${encodeURIComponent(submissionId)}`, {
    method: "PATCH",
    body: updatedData,
    requireAuth: true
  });
  return data.submission;
}

export async function deleteSubmission(submissionId) {
  return await authApiFetch(`/api/submissions/${encodeURIComponent(submissionId)}`, {
    method: "DELETE",
    requireAuth: true
  });
}

// Get review comments for a submission
export async function getSubmissionComments(submissionId) {
  try {
    const cleanId = String(submissionId || "").trim();
    if (!cleanId) return [];
    const data = await authApiFetch(`/api/submissions/${encodeURIComponent(cleanId)}/comments`, {
      requireAuth: false
    });
    return data.comments || [];
  } catch (e) {
    console.error("Error getting submission comments:", e);
    return [];
  }
}

// Add a review comment on a submission
export async function addSubmissionComment(submissionId, commentText, user) {
  const cleanId = String(submissionId || "").trim();
  const data = await authApiFetch(`/api/submissions/${encodeURIComponent(cleanId)}/comments`, {
    method: "POST",
    body: {
      text: commentText,
      type: "comment",
      authorName: user?.displayName || "Anonymous"
    }
  });
  return data.comment;
}

export async function updateReviewComment(commentId, text) {
  const data = await authApiFetch(`/api/comments/${encodeURIComponent(commentId)}`, {
    method: "PATCH",
    body: { text }
  });
  return data.comment;
}

export async function deleteReviewComment(commentId) {
  return await authApiFetch(`/api/comments/${encodeURIComponent(commentId)}`, {
    method: "DELETE"
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
//  FOLLOW SYSTEM — Supabase follows API (with Firebase UID alias resolution)
// ═══════════════════════════════════════════════════════════════════════════════

export async function followUser(followerId, followeeId) {
  if (!followerId || !followeeId) throw new Error("Follower and followee IDs are required");
  if (followerId === followeeId) throw new Error("Cannot follow yourself");
  const data = await authApiFetch(`/api/users/${encodeURIComponent(followeeId)}/follow`, {
    method: "POST"
  });
  return Boolean(data.created);
}

export async function unfollowUser(followerId, followeeId) {
  if (!followerId || !followeeId) return false;
  const data = await authApiFetch(`/api/users/${encodeURIComponent(followeeId)}/follow`, {
    method: "DELETE"
  });
  return Boolean(data.removed);
}

export async function isFollowing(followerId, followeeId) {
  if (!followerId || !followeeId) return false;
  try {
    const token = await getBearerToken();
    if (!token) return false;
    const data = await authApiFetch(`/api/users/${encodeURIComponent(followeeId)}/follow`, {
      requireAuth: false
    });
    return Boolean(data.isFollowing);
  } catch (_) {
    return false;
  }
}

export async function getFollowersCount(uid) {
  if (!uid) return 0;
  try {
    const data = await authApiFetch(`/api/users/${encodeURIComponent(uid)}/follow`, {
      requireAuth: false
    });
    return Number(data.followersCount || 0);
  } catch (_) {
    return 0;
  }
}

export async function getFollowingCount(uid) {
  if (!uid) return 0;
  try {
    const data = await authApiFetch(`/api/users/${encodeURIComponent(uid)}/follow`, {
      requireAuth: false
    });
    return Number(data.followingCount || 0);
  } catch (_) {
    return 0;
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  WRITTEN REVIEWS — Supabase app_reviews API
// ═══════════════════════════════════════════════════════════════════════════════

export async function addAppReview(appId, reviewData, _user) {
  const data = await authApiFetch(`/api/apps/${encodeURIComponent(appId)}/reviews`, {
    method: "POST",
    body: {
      rating: reviewData?.rating,
      title: reviewData?.title || "",
      text: reviewData?.text || ""
    }
  });
  clearAppsCache();
  return data.review;
}

export async function updateAppReview(reviewId, reviewData) {
  const data = await authApiFetch(`/api/reviews/${encodeURIComponent(reviewId)}`, {
    method: "PATCH",
    body: {
      rating: reviewData?.rating,
      title: reviewData?.title,
      text: reviewData?.text
    }
  });
  clearAppsCache();
  return data.review;
}

export async function deleteOwnAppReview(reviewId) {
  const data = await authApiFetch(`/api/reviews/${encodeURIComponent(reviewId)}`, {
    method: "DELETE"
  });
  clearAppsCache();
  return data;
}

export async function removeAppReview(reviewId, _moderatorUid, reason = "") {
  await authApiFetch(`/api/reviews/${encodeURIComponent(reviewId)}/moderate`, {
    method: "POST",
    body: { reason: reason || "" }
  });
  clearAppsCache();
}

export async function getAppReviews(appId, sortBy = "latest") {
  try {
    const cleanId = String(appId || "").trim();
    if (!cleanId) return [];
    const data = await authApiFetch(
      `/api/apps/${encodeURIComponent(cleanId)}/reviews?sortBy=${encodeURIComponent(sortBy || "latest")}`,
      { requireAuth: false }
    );
    return data.reviews || [];
  } catch (e) {
    console.error("Error getting reviews:", e);
    return [];
  }
}

export async function getAverageRating(appId) {
  try {
    const cleanId = String(appId || "").trim();
    if (!cleanId) return { avg: 0, count: 0 };
    const data = await authApiFetch(
      `/api/apps/${encodeURIComponent(cleanId)}/reviews?sortBy=latest`,
      { requireAuth: false }
    );
    return data.averageRating || { avg: 0, count: 0 };
  } catch (e) {
    console.error("Error getting average rating:", e);
    return { avg: 0, count: 0 };
  }
}

export async function markReviewHelpful(reviewId, helpful = true) {
  try {
    return await toggleReviewVote(reviewId, getCurrentUser()?.uid, helpful ? "helpful" : "unhelpful");
  } catch (e) {
    console.error("Error marking review:", e);
    return null;
  }
}

export async function getUserReviewForApp(appId, userId) {
  if (!appId || !userId) return null;
  try {
    const token = await getBearerToken();
    if (!token) return null;
    const data = await authApiFetch(`/api/apps/${encodeURIComponent(appId)}/reviews/mine`);
    return data.review || null;
  } catch (e) {
    console.error("Error checking user review:", e);
    return null;
  }
}

export async function toggleReviewVote(reviewId, _userId, voteType) {
  const data = await authApiFetch(`/api/reviews/${encodeURIComponent(reviewId)}/vote`, {
    method: "POST",
    body: { type: voteType }
  });
  return {
    action: data.action,
    type: data.action === "removed" ? voteType : data.type,
    helpful: data.helpful,
    unhelpful: data.unhelpful
  };
}

export async function getUserReviewVote(reviewId, userId) {
  if (!reviewId || !userId) return null;
  try {
    const token = await getBearerToken();
    if (!token) return null;
    const data = await authApiFetch(`/api/reviews/${encodeURIComponent(reviewId)}/vote`);
    return data.type || null;
  } catch (_) {
    return null;
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  BOOKMARKS — Supabase bookmarks API
// ═══════════════════════════════════════════════════════════════════════════════

export async function toggleBookmark(_userId, appId) {
  const data = await authApiFetch(`/api/apps/${encodeURIComponent(appId)}/bookmark`, {
    method: "POST"
  });
  return Boolean(data.bookmarked);
}

export async function isBookmarked(userId, appId) {
  if (!userId || !appId) return false;
  try {
    const token = await getBearerToken();
    if (!token) return false;
    const data = await authApiFetch(`/api/apps/${encodeURIComponent(appId)}/bookmark`);
    return Boolean(data.bookmarked);
  } catch (_) {
    return false;
  }
}

export async function getUserBookmarks(userId) {
  if (!userId) return [];
  try {
    const token = await getBearerToken();
    if (!token) return [];
    const data = await authApiFetch("/api/bookmarks");
    return data.appIds || [];
  } catch (e) {
    console.error("Error getting bookmarks:", e);
    return [];
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  DOWNLOAD TRACKING — Collection: app_downloads/{id}
// ═══════════════════════════════════════════════════════════════════════════════

export async function trackDownload(appId, _userId) {
  if (!appId) return null;
  try {
    await authApiFetch(`/api/apps/${encodeURIComponent(appId)}/downloads`, {
      method: "POST",
      body: {},
      requireAuth: false
    });
    return null;
  } catch (e) {
    console.error("Error tracking download:", e);
    return null;
  }
}

export async function getWeeklyDownloads(appId) {
  if (!appId) return 0;
  try {
    const data = await authApiFetch(`/api/apps/${encodeURIComponent(appId)}/downloads/weekly`, {
      requireAuth: false
    });
    return Number(data?.count || 0);
  } catch (_) {
    return 0;
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  OPEN APP TRACKING — Supabase app_opens API
// ═══════════════════════════════════════════════════════════════════════════════

const _anonOpenThrottle = new Map();

export async function trackOpen(appId, userId) {
  if (!appId) return null;
  try {
    if (!userId) {
      const key = `open_${appId}`;
      const last = _anonOpenThrottle.get(key);
      if (last && Date.now() - last < 3600000) return null;
      _anonOpenThrottle.set(key, Date.now());
    }

    await authApiFetch(`/api/apps/${encodeURIComponent(appId)}/opens`, {
      method: "POST",
      body: {},
      requireAuth: false
    });
    return null;
  } catch (e) {
    console.error("Error tracking open:", e);
    return null;
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  OWNERSHIP CLAIMS — Collection: ownership_claims
// ═══════════════════════════════════════════════════════════════════════════════

export async function submitOwnershipClaim(appId, user) {
  const data = await authApiFetch("/api/ownership-claims", {
    method: "POST",
    body: {
      appId,
      evidence: user?.evidence || {}
    },
    requireAuth: true
  });
  return data.claim;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  CONTRIBUTOR ATTRIBUTION — Role-based display resolution
// ═══════════════════════════════════════════════════════════════════════════════

const OPENLIB_OFFICIAL_PROFILE = {
  displayType: "official",
  displayName: "OpenLib (Official)",
  badge: "Official",
  avatarText: "OL",
  avatarURL: null,
  bio: "Curated by the OpenLib team.",
  profileLink: "/team",
  role: "openlib-team",
  verified: true
};

/**
 * Resolves the contributor display profile for an app.
 * - If app was added by openlib-team or has no addedBy → official profile
 * - If addedBy.uid exists, fetch user_record and check role
 *   - admin/openlib-team role → official profile (override)
 *   - regular user → user's public profile from user_records
 * - If ownerType is "organization", resolve org profile
 * Returns a normalized contributor object for UI rendering.
 */
export async function resolveContributorProfile(app) {
  if (!app) return { ...OPENLIB_OFFICIAL_PROFILE };

  const addedBy = app.addedBy;

  // No addedBy data or explicitly openlib-team type → official
  if (!addedBy || addedBy.type === "openlib-team") {
    return { ...OPENLIB_OFFICIAL_PROFILE };
  }

  // Organization-owned app → resolve org profile
  if (app.ownerType === "organization" && app.ownerId) {
    try {
      const org = await getOrganization(app.ownerId);
      if (org) {
        return {
          displayType: "organization",
          displayName: org.name || "Organization",
          badge: null,
          avatarText: (org.name || "O").charAt(0),
          avatarURL: org.logoURL || null,
          bio: org.description || null,
          profileLink: `/org/${app.ownerId}`,
          role: "organization",
          verified: org.verified || false,
          uid: null
        };
      }
    } catch (e) {
      console.error("Error resolving org profile:", e);
    }
  }

  // Has a UID — look up the user record for authoritative role check
  if (addedBy.uid) {
    try {
      const creator = await getUserRecord(addedBy.uid);
      if (!creator) {
        // User record deleted/missing — fall back to addedBy data
        return {
          displayType: "user",
          displayName: addedBy.name || "Anonymous",
          badge: null,
          avatarText: (addedBy.name || "A").charAt(0),
          avatarURL: null,
          bio: null,
          profileLink: `/profile/${addedBy.uid}`,
          role: "user",
          verified: false,
          uid: addedBy.uid
        };
      }

      // Admin or team member → show official profile regardless of addedBy.type
      if (["admin", "openlib-team"].includes(creator.role)) {
        return { ...OPENLIB_OFFICIAL_PROFILE };
      }

      // Regular user — return their public profile data
      return {
        displayType: "user",
        displayName: creator.displayName || "Anonymous",
        badge: null,
        avatarText: (creator.displayName || "A").charAt(0),
        avatarURL: creator.photoURL || null,
        bio: creator.bio || null,
        profileLink: `/profile/${addedBy.uid}`,
        role: creator.role || "user",
        verified: creator.verified || false,
        teamAccount: creator.teamAccount || false,
        uid: addedBy.uid,
        createdAt: creator.createdAt || null
      };
    } catch (e) {
      console.error("Error resolving contributor profile:", e);
    }
  }

  // Fallback for addedBy with type "user" but no uid
  return {
    displayType: "user",
    displayName: addedBy.name || "Anonymous",
    badge: null,
    avatarText: (addedBy.name || "A").charAt(0),
    avatarURL: null,
    bio: null,
    profileLink: null,
    role: addedBy.role || "user",
    verified: false,
    uid: null
  };
}

/**
 * Returns the static OpenLib Official profile (no async needed).
 * Use for quick checks / card rendering when role is already known.
 */
export function getOfficialProfile() {
  return { ...OPENLIB_OFFICIAL_PROFILE };
}

/**
 * Quick synchronous check: does this app's addedBy indicate official origin?
 * For fast card rendering without fetching user_records.
 */
export function isOfficialApp(app) {
  if (!app || !app.addedBy) return true;
  return app.addedBy.type === "openlib-team" || app.addedBy.role === "admin";
}

// ═══════════════════════════════════════════════════════════════════════════════
//  OPENLIB TEAM MANAGEMENT — Collection: openlib_config/team
// ═══════════════════════════════════════════════════════════════════════════════

const DEFAULT_TEAM_PERMISSIONS = {
  canApproveSubmissions: true,
  canRejectSubmissions: true,
  canRequestChanges: true,
  canAddApps: false,
  canEditApps: true,
  canDeleteApps: false,
  canManageUsers: false,
  canManageOrgs: false,
  canViewReports: true,
  canMergeEditRequests: false,
  canManageTeam: false
};

const ADMIN_PERMISSIONS = {
  canApproveSubmissions: true,
  canRejectSubmissions: true,
  canRequestChanges: true,
  canAddApps: true,
  canEditApps: true,
  canDeleteApps: true,
  canManageUsers: true,
  canManageOrgs: true,
  canViewReports: true,
  canMergeEditRequests: true,
  canManageTeam: true
};

/**
 * Get all team members (admin + openlib-team roles).
 */
export async function getTeamMembers() {
  try {
    const data = await authApiFetch("/api/admin/team", { requireAuth: false });
    return data.members || [];
  } catch (e) {
    console.error("Error getting team members:", e);
    return [];
  }
}

/**
 * Get OpenLib account config (description, about, links etc).
 */
export async function getOpenLibConfig() {
  try {
    const data = await authApiFetch("/api/openlib-config", { requireAuth: false });
    return data.profile || null;
  } catch (e) {
    console.error("Error getting OpenLib config:", e);
    return null;
  }
}

/**
 * Update OpenLib account config (OpenLib team/admin only).
 */
export async function updateOpenLibConfig(data, _adminUid) {
  const res = await authApiFetch("/api/openlib-config", {
    method: "PATCH",
    body: data,
    requireAuth: true
  });
  return res.profile;
}

/**
 * Get permissions for a specific team member.
 * Admin role always returns full permissions.
 */
export async function getTeamMemberPermissions(uid) {
  try {
    const data = await authApiFetch(`/api/admin/team/${encodeURIComponent(uid)}/permissions`, {
      requireAuth: true
    });
    return data.permissions || null;
  } catch (_) {
    return null;
  }
}

/**
 * Update permissions for a team member (admin-only).
 * Cannot modify admin permissions — they always have full access.
 */
export async function updateTeamMemberPermissions(targetUid, permissions, _adminUid) {
  const data = await authApiFetch(`/api/admin/team/${encodeURIComponent(targetUid)}/permissions`, {
    method: "PATCH",
    body: permissions,
    requireAuth: true
  });
  return data.permissions;
}

/**
 * Add a user as a team member (admin-only).
 * Sets their role to "openlib-team" and creates default permissions.
 */
export async function addTeamMember(targetUid, _adminUid) {
  return await authApiFetch(`/api/admin/team/${encodeURIComponent(targetUid)}`, {
    method: "POST",
    body: {},
    requireAuth: true
  });
}

/**
 * Remove a team member (admin-only). Reverts role to "user".
 */
export async function removeTeamMember(targetUid, _adminUid) {
  return await authApiFetch(`/api/admin/team/${encodeURIComponent(targetUid)}`, {
    method: "DELETE",
    requireAuth: true
  });
}

/**
 * Get team activity stats — apps curated, submissions reviewed, etc.
 */
export async function getTeamStats() {
  try {
    return await authApiFetch("/api/admin/team/stats", { requireAuth: false });
  } catch (e) {
    console.error("Error getting team stats:", e);
    return { memberCount: 0, adminCount: 0, teamCount: 0, appsCurated: 0, totalApps: 0 };
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  REPORTS & MODERATION
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Fetch all reports, ordered newest first.
 */
export async function getAllReports(maxResults = 100) {
  const data = await authApiFetch(`/api/reports?limit=${encodeURIComponent(maxResults)}`, { requireAuth: true });
  return data.reports || [];
}

/**
 * Get a single report by ID.
 */
export async function getReport(reportId) {
  try {
    const data = await authApiFetch(`/api/reports/${encodeURIComponent(reportId)}`, { requireAuth: true });
    return data.report || null;
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

/**
 * Update report status & add admin notes (moderator/admin-only).
 */
export async function updateReportStatus(reportId, status, _adminUid, notes) {
  const data = await authApiFetch(`/api/reports/${encodeURIComponent(reportId)}`, {
    method: "PATCH",
    body: { status, notes: notes || "" },
    requireAuth: true
  });
  return data.report;
}

/**
 * Log a moderation action for audit trail.
 */
export async function logModerationAction(action) {
  const data = await authApiFetch("/api/moderation/logs", {
    method: "POST",
    body: action,
    requireAuth: true
  });
  return data.log;
}

/**
 * Get moderation log entries, optionally filtered by appId.
 */
export async function getModerationLog(appId, maxResults = 100) {
  const qs = new URLSearchParams({ limit: String(maxResults || 100) });
  if (appId) qs.set("appId", appId);
  const data = await authApiFetch(`/api/moderation/logs?${qs.toString()}`, { requireAuth: true });
  return data.logs || [];
}

/**
 * Set an app's moderation status (active, restricted, removed).
 * Logs the action for transparency.
 */
export async function setAppModerationStatus(appId, moderationStatus, _adminUid, reason, opts = {}) {
  const data = await authApiFetch(`/api/apps/${encodeURIComponent(appId)}/moderation`, {
    method: "POST",
    body: {
      moderationStatus,
      reason: reason || "",
      suspendUntil: opts.suspendUntil || null
    },
    requireAuth: true
  });
  clearAppsCache();
  return data;
}

/**
 * Check all apps for expired suspensions and restore them.
 * Called on admin dashboard load.
 */
export async function restoreExpiredSuspensions(_adminUid) {
  const data = await authApiFetch("/api/moderation/restore-expired", {
    method: "POST",
    body: {},
    requireAuth: true
  });
  if (Array.isArray(data?.restored) && data.restored.length > 0) {
    clearAppsCache();
  }
  return data.restored || [];
}

/**
 * Get report statistics.
 */
export async function getReportStats() {
  return await authApiFetch("/api/reports/stats", { requireAuth: true });
}

// ═══════════════════════════════════════════════════════════════════════════════
//  ROLE APPLICATIONS — Maintainer / OpenLib Team requests
// ═══════════════════════════════════════════════════════════════════════════════

export async function submitRoleApplication(_uid, targetRole, message = "") {
  const data = await authApiFetch("/api/role-applications", {
    method: "POST",
    body: { targetRole, message },
    requireAuth: true
  });
  return data.application;
}

export async function getUserRoleApplications(_uid, maxResults = 20) {
  const data = await authApiFetch(`/api/role-applications?mine=true&limit=${encodeURIComponent(maxResults)}`, {
    requireAuth: true
  });
  return data.applications || [];
}

export async function getAllRoleApplications(statusFilter = "pending", maxResults = 100) {
  const qs = new URLSearchParams({ limit: String(maxResults || 100) });
  if (statusFilter) qs.set("status", statusFilter);
  const data = await authApiFetch(`/api/role-applications?${qs.toString()}`, { requireAuth: true });
  return data.applications || [];
}

export async function approveRoleApplication(applicationId, _adminUid, notes = "") {
  const data = await authApiFetch(`/api/role-applications/${encodeURIComponent(applicationId)}/approve`, {
    method: "POST",
    body: { notes: notes || "" },
    requireAuth: true
  });
  return data.application;
}

export async function rejectRoleApplication(applicationId, _adminUid, notes = "") {
  const data = await authApiFetch(`/api/role-applications/${encodeURIComponent(applicationId)}/reject`, {
    method: "POST",
    body: { notes: notes || "" },
    requireAuth: true
  });
  return data.application;
}
