// ── Firebase Imports ─────────────────────────────────────────────────────────
import {
  signInWithGoogle, signInWithGitHub, signOutUser, getCurrentUser, onUserAuthStateChanged, completeRedirectSignIn,
  clearPendingLinkData, linkProviderToCurrentUser, getLinkedProviders, isGitHubAuthEnabled,
  submitReportToFirestore,
  getAllAppsFromFirestore,
  getCachedAppsFromBrowser, revalidateAppsCache,
  getAppFromFirestore, incrementAppViews, toggleVote, getUserVote,
  submitEditRequest, getEditRequestsForApp, getUserEditRequests,
  uploadLogoToStorage, uploadScreenshotToStorage
} from './firebase-config.js?v=1795721619';

import { startUpdateChecks, syncCurrentVersion } from './version-check.js?v=1795721619';

import {
  createOrUpdateUserRecord, getUserRecord, verifyAdminAccessServerSide, updateUserProfile, updateUserRole,
  setAccountVerified, setTeamAccount, getAllUsers,
  createOrganization, getOrganization, addOrgMember,
  removeOrgMember, transferOwnership, transferToCorporation, getUserOrganizations, getAllOrganizations,
  getUserOrgsWithPermission,
  getOpenLibTaxonomy, updateOpenLibTaxonomy,
  submitAppWithOwner, getAppsByOwner,
  getAppVersions, restoreAppVersion,
  addReviewComment, getReviewComments, approveEditRequest, mergeEditRequest, rejectEditRequest,
  adminAddApp,
  getAllEditRequests, approveSubmission, rejectSubmission,
  requestChangesOnSubmission,
  getAllSubmissions, getUserSubmissions, updateSubmission, getSubmissionComments, addSubmissionComment,
  followUser, unfollowUser, isFollowing,
  addAppReview, removeAppReview, getAppReviews, getAverageRating, getUserReviewForApp, toggleReviewVote, getUserReviewVote,
  toggleBookmark, isBookmarked, getUserBookmarks,
  trackDownload, trackOpen,
  submitOwnershipClaim,
  resolveContributorProfile, isOfficialApp,
  getTeamMembers, getOpenLibConfig, updateOpenLibConfig,
  getTeamMemberPermissions, updateTeamMemberPermissions,
  addTeamMember, removeTeamMember, getTeamStats,
  getAllReports, updateReportStatus,
  setAppModerationStatus, restoreExpiredSuspensions,
  submitRoleApplication, getUserRoleApplications, getAllRoleApplications,
  approveRoleApplication, rejectRoleApplication
} from './firebase-db.js?v=1795721619';

// ── State ────────────────────────────────────────────────────────────────────
let currentUser = null;
let userRecord = null;
let isAdmin = false;
let isSiteAdmin = false;
let canModerateContent = false;
let apps = [];
const GRID_BATCH_SIZE = 24;
let currentGridList = [];
let currentGridRankMap = new Map();
let currentGridRendered = 0;
let appsRevalidationScheduled = false;
let memorySessionId = null;
const CANONICAL_ORIGIN = "https://www.openlib.online";
const AUTH_PROVIDER_IDS = ["google.com", "github.com"];
const AUTH_PROVIDER_NAMES = {
  "google.com": "Google",
  "github.com": "GitHub"
};
const GENERAL_SUBCATEGORY = "General";
const DEFAULT_CATEGORY_GROUPS = [
  { name: "Communication", subcategories: [] },
  { name: "Finance", subcategories: [] },
  { name: "Media", subcategories: [] },
  { name: "Productivity", subcategories: [] },
  { name: "Security", subcategories: [] },
  { name: "Utility", subcategories: [] },
  { name: "Development", subcategories: ["IDEs", "Code Editors", "Git Clients", "API Tools", "DevOps"] },
  { name: "Graphics & Design", subcategories: ["Image Editors", "Vector Graphics", "3D Modeling", "Animation", "Photography"] },
  { name: "Education", subcategories: ["Learning", "Science", "Mathematics", "Research"] },
  { name: "Games", subcategories: ["Game Launchers", "Emulators", "Game Development"] },
  { name: "System", subcategories: ["File Managers", "Backup Tools", "System Monitoring", "Virtualization"] },
  { name: "Network", subcategories: ["VPN", "DNS Tools", "Firewalls", "Network Analysis"] },
  { name: "Privacy", subcategories: ["Ad Blockers", "Tracker Blockers", "Encryption", "Password Managers"] },
  { name: "Office", subcategories: ["Document Editors", "Spreadsheets", "Presentation Tools", "PDF Tools"] },
  { name: "Audio", subcategories: ["Music Players", "DAWs", "Podcast Apps", "Audio Editors"] },
  { name: "Video", subcategories: ["Video Players", "Video Editors", "Streaming Tools", "Screen Recording"] },
  { name: "Web & Internet", subcategories: ["Browsers", "Email Clients", "RSS Readers", "Download Managers"] },
  { name: "Social", subcategories: ["Social Networks", "Messaging", "Forums"] },
  { name: "Books & Reading", subcategories: ["Ebook Readers", "Manga Readers", "Comics", "News Readers"] },
  { name: "Entertainment", subcategories: ["Anime", "Movies", "TV Shows", "Streaming"] },
  { name: "AI & Machine Learning", subcategories: ["AI Chat", "Local LLMs", "Image Generation", "AI Assistants"] },
  { name: "Maps & Travel", subcategories: ["Navigation", "Public Transport", "Travel Planning"] },
  { name: "Health & Fitness", subcategories: ["Workout", "Nutrition", "Medical"] },
  { name: "Business", subcategories: ["CRM", "ERP", "Accounting", "Project Management"] },
  { name: "Accessibility", subcategories: ["Screen Readers", "Accessibility Tools"] },
  { name: "Platforms", subcategories: ["Android", "Linux", "Windows", "macOS", "Cross-Platform"] },
  { name: "Other", subcategories: [] }
];
let CATEGORY_GROUPS = cloneCategoryGroups(DEFAULT_CATEGORY_GROUPS);
let APP_CATEGORIES = CATEGORY_GROUPS.map(group => group.name);
const PERF_SLOW_OP_MS = 200;
const perfSamples = [];

const SITE_ADMIN_ROLES = ["admin"];
const TEAM_ADMIN_ROLES = ["admin", "openlib-team"];
const CONTENT_MODERATOR_ROLES = ["maintainer", "openlib-team", "admin"];

function roleCanManageSite(role) {
  return TEAM_ADMIN_ROLES.includes(role);
}

function roleCanManageUsers(role) {
  return SITE_ADMIN_ROLES.includes(role);
}

function roleCanModerateContent(role) {
  return CONTENT_MODERATOR_ROLES.includes(role);
}

function authProviderName(providerId) {
  return AUTH_PROVIDER_NAMES[providerId] || "SSO";
}

function formatAuthProviderList(providerIds = []) {
  const uniqueProviders = [...new Set(providerIds)]
    .filter(providerId => AUTH_PROVIDER_IDS.includes(providerId));
  uniqueProviders.sort((a, b) => AUTH_PROVIDER_IDS.indexOf(a) - AUTH_PROVIDER_IDS.indexOf(b));
  return uniqueProviders.map(authProviderName).join(" + ");
}

function recordPerfSample(name, startTime, details = {}) {
  if (!("performance" in window)) return;
  const duration = performance.now() - startTime;
  const sample = {
    name,
    duration: Math.round(duration),
    at: Date.now(),
    ...details
  };
  perfSamples.push(sample);
  if (perfSamples.length > 100) perfSamples.shift();
  try {
    performance.measure(`openlib:${name}`, { start: startTime, duration });
  } catch (_) {}
  if (duration > PERF_SLOW_OP_MS) {
    console.info(`[perf] ${name}: ${Math.round(duration)}ms`, details);
  }
}

window.openLibPerf = {
  getSamples: () => [...perfSamples],
  getSlowSamples: (minMs = PERF_SLOW_OP_MS) => perfSamples.filter(s => s.duration >= minMs)
};

function registerPwaServiceWorker() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;

  navigator.serviceWorker.register("/service-worker.js", { scope: "/" })
    .then(registration => {
      const refresh = () => registration.update().catch(() => {});
      if ("requestIdleCallback" in window) {
        requestIdleCallback(refresh, { timeout: 10000 });
      } else {
        setTimeout(refresh, 5000);
      }
    })
    .catch(() => {
      // PWA support should never block the app.
    });
}

// [OPT-1 FIX] Centralized view switching — replaces 11 duplicate view-hiding blocks
const ALL_VIEWS = ["home-view", "detail-view", "rankings-view", "trending-view", "profile-view",
                   "org-view", "admin-view", "verify-view", "team-view", "team-manage-view", "seo-view",
                   "roles-view"];
function switchView(activeId) {
  ALL_VIEWS.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = id === activeId ? "block" : "none";
  });
}


// [VULN-10 FIX] Seed data removed from production bundle.
// Use a separate seed script with firebase-admin SDK for development:
//   node seed.js

// ── Security: HTML escaping ──────────────────────────────────────────────────
function esc(str) {
  const div = document.createElement("div");
  div.appendChild(document.createTextNode(String(str ?? "")));
  return div.innerHTML;
}

function escAttr(str) {
  return esc(str).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function normalizeTaxonomyLabel(value) {
  return String(value ?? "").trim().replace(/[<>"'`]/g, "").replace(/\s+/g, " ").slice(0, 80);
}

function cloneCategoryGroups(groups) {
  return (Array.isArray(groups) ? groups : []).map(group => ({
    name: normalizeTaxonomyLabel(group?.name),
    subcategories: (Array.isArray(group?.subcategories) ? group.subcategories : [])
      .map(normalizeTaxonomyLabel)
      .filter(Boolean)
  })).filter(group => group.name);
}

function normalizeCategoryGroups(groups) {
  const seenCategories = new Set();
  return cloneCategoryGroups(groups).reduce((list, group) => {
    const categoryKey = group.name.toLowerCase();
    if (seenCategories.has(categoryKey)) return list;
    seenCategories.add(categoryKey);

    const seenSubcategories = new Set();
    const subcategories = group.subcategories.filter(subcategory => {
      const subcategoryKey = subcategory.toLowerCase();
      if (subcategoryKey === GENERAL_SUBCATEGORY.toLowerCase() || seenSubcategories.has(subcategoryKey)) {
        return false;
      }
      seenSubcategories.add(subcategoryKey);
      return true;
    });

    list.push({ name: group.name, subcategories });
    return list;
  }, []);
}

function setCategoryGroups(groups) {
  const normalized = normalizeCategoryGroups(groups);
  CATEGORY_GROUPS = normalized.length ? normalized : cloneCategoryGroups(DEFAULT_CATEGORY_GROUPS);
  APP_CATEGORIES = CATEGORY_GROUPS.map(group => group.name);
}

function taxonomyLabelsEqual(a, b) {
  return normalizeTaxonomyLabel(a).toLowerCase() === normalizeTaxonomyLabel(b).toLowerCase();
}

function parseSubcategoryList(value) {
  const seen = new Set();
  return String(value || "")
    .split(",")
    .map(normalizeTaxonomyLabel)
    .filter(subcategory => {
      const key = subcategory.toLowerCase();
      if (!subcategory || key === GENERAL_SUBCATEGORY.toLowerCase() || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

async function loadCategoryTaxonomy() {
  try {
    const taxonomy = await getOpenLibTaxonomy();
    if (taxonomy?.categories?.length) setCategoryGroups(taxonomy.categories);
  } catch (err) {
    console.warn("Could not load category taxonomy; using defaults.", err);
  }
}

function categoryOptionsHtml(placeholder = "") {
  const placeholderOption = placeholder ? `<option value="">${esc(placeholder)}</option>` : "";
  return placeholderOption + APP_CATEGORIES
    .map(category => `<option value="${escAttr(category)}">${esc(category)}</option>`)
    .join("");
}

function getSubcategoriesForCategory(category) {
  if (!category) return [];
  const specific = CATEGORY_GROUPS.find(group => group.name === category)?.subcategories || [];
  return [GENERAL_SUBCATEGORY, ...specific.filter(subcategory => subcategory !== GENERAL_SUBCATEGORY)];
}

function subcategoryOptionsHtml(category, placeholder = "— Optional —") {
  const subcategories = getSubcategoriesForCategory(category);
  const placeholderLabel = category
    ? (subcategories.length ? placeholder : "— No subcategories —")
    : "— Pick a category first —";
  return `<option value="">${esc(placeholderLabel)}</option>` + subcategories
    .map(subcategory => `<option value="${escAttr(subcategory)}">${esc(subcategory)}</option>`)
    .join("");
}

function populateCategorySelect(selectId, placeholder) {
  const select = document.getElementById(selectId);
  if (!select) return;
  const currentValue = select.value;
  select.innerHTML = categoryOptionsHtml(placeholder);
  if (currentValue) ensureCategoryOption(select, currentValue);
  select.value = currentValue;
}

function populateCategorySelects() {
  populateCategorySelect("sub-category", "— Pick one —");
  populateCategorySelect("er-category", "— No change —");
  populateCategorySelect("resub-category", "— Pick one —");
  setupCategorySubcategorySelect("sub-category", "sub-subcategory");
  setupCategorySubcategorySelect("er-category", "er-subcategory", "— No change —");
  setupCategorySubcategorySelect("resub-category", "resub-subcategory");
}

function ensureCategoryOption(select, value) {
  if (!select || !value) return;
  const exists = [...select.options].some(option => option.value === value);
  if (exists) return;
  select.append(new Option(`${value} (legacy)`, value));
}

function ensureSubcategoryOption(select, value) {
  if (!select || !value) return;
  const exists = [...select.options].some(option => option.value === value);
  if (exists) return;
  select.append(new Option(`${value} (legacy)`, value));
}

function categorySubcategoryContext(categorySelect) {
  return categorySelect?.value || categorySelect?.dataset.fallbackCategory || "";
}

function populateSubcategorySelect(selectId, category, placeholder = "— Optional —", value = undefined, defaultToGeneral = false) {
  const select = document.getElementById(selectId);
  if (!select) return;
  let currentValue = value !== undefined ? value : select.value;
  if (defaultToGeneral && category && !currentValue) currentValue = GENERAL_SUBCATEGORY;
  const hasChoices = getSubcategoriesForCategory(category).length > 0;
  select.innerHTML = subcategoryOptionsHtml(category, placeholder);
  if (currentValue) ensureSubcategoryOption(select, currentValue);
  select.value = currentValue;
  select.disabled = !hasChoices && !currentValue;
}

function setupCategorySubcategorySelect(categoryId, subcategoryId, placeholder = "— Optional —", fallbackCategory = "", opts = {}) {
  const categorySelect = document.getElementById(categoryId);
  const subcategorySelect = document.getElementById(subcategoryId);
  if (!categorySelect || !subcategorySelect) return;
  const defaultToGeneral = opts.defaultToGeneral !== false;
  if (fallbackCategory !== undefined) categorySelect.dataset.fallbackCategory = fallbackCategory || "";
  categorySelect.dataset.defaultSubcategory = defaultToGeneral ? "true" : "false";
  populateSubcategorySelect(
    subcategoryId,
    categorySubcategoryContext(categorySelect),
    placeholder,
    opts.value,
    defaultToGeneral && !!categorySelect.value
  );
  if (categorySelect._subcategoryBound) return;
  categorySelect._subcategoryBound = true;
  categorySelect.addEventListener("change", () => {
    populateSubcategorySelect(
      subcategoryId,
      categorySubcategoryContext(categorySelect),
      placeholder,
      "",
      !!categorySelect.value || categorySelect.dataset.defaultSubcategory === "true"
    );
  });
}

// URL-safe escaping for src/href attributes — preserves & but prevents attribute breakout
function escUrl(str) {
  const s = String(str ?? "");
  return s.replace(/"/g, "%22").replace(/'/g, "%27").replace(/</g, "%3C").replace(/>/g, "%3E");
}

const SOURCE_HOST_LABELS = [
  { host: "github.com", label: "GitHub" },
  { host: "gitlab.com", label: "GitLab" },
  { host: "bitbucket.org", label: "Bitbucket" },
  { host: "codeberg.org", label: "Codeberg" },
  { host: "sourceforge.net", label: "SourceForge" }
];

function getUrlHostname(rawUrl) {
  if (!rawUrl) return "";
  try {
    return new URL(String(rawUrl), window.location.origin).hostname.toLowerCase().replace(/^www\./, "");
  } catch (_) {
    return "";
  }
}

function hostMatches(hostname, allowedHost) {
  return hostname === allowedHost || hostname.endsWith(`.${allowedHost}`);
}

function sourceProviderLabel(sourceUrl, fallback = "Source Code") {
  const hostname = getUrlHostname(sourceUrl);
  const provider = SOURCE_HOST_LABELS.find(item => hostMatches(hostname, item.host));
  return provider?.label || fallback;
}

// ── [VULN-14R FIX] Modal-based input prompt (replaces browser prompt()) ──────
function showInputModal(title, placeholder = "Enter your response…") {
  return new Promise((resolve) => {
    const modal = document.getElementById("input-prompt-modal");
    if (!modal) { resolve(null); return; }

    const titleEl = modal.querySelector("#input-prompt-title");
    const labelEl = modal.querySelector("#input-prompt-label");
    const field = modal.querySelector("#input-prompt-field");
    const submitBtn = modal.querySelector("#input-prompt-submit");
    const cancelBtn = modal.querySelector("#input-prompt-cancel");

    titleEl.textContent = title;
    labelEl.textContent = title;
    field.value = "";
    field.placeholder = placeholder;
    modal.classList.add("open");
    field.focus();

    function cleanup() {
      modal.classList.remove("open");
      submitBtn.removeEventListener("click", onSubmit);
      cancelBtn.removeEventListener("click", onCancel);
      modal.querySelector(".modal-close").removeEventListener("click", onCancel);
      field.removeEventListener("keydown", onKeydown);
    }
    function onSubmit() {
      const val = field.value.trim();
      if (!val) return;
      cleanup();
      resolve(val.slice(0, 1000));
    }
    function onCancel() {
      cleanup();
      resolve(null);
    }
    function onKeydown(e) {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); onSubmit(); }
      if (e.key === "Escape") onCancel();
    }

    submitBtn.addEventListener("click", onSubmit);
    cancelBtn.addEventListener("click", onCancel);
    modal.querySelector(".modal-close").addEventListener("click", onCancel);
    field.addEventListener("keydown", onKeydown);
  });
}

// ── Session ID ───────────────────────────────────────────────────────────────
function createSessionId() {
  if (globalThis.crypto?.randomUUID) {
    return `sess_${globalThis.crypto.randomUUID()}`;
  }

  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0"));
  return `sess_${[
    hex.slice(0, 4).join(""),
    hex.slice(4, 6).join(""),
    hex.slice(6, 8).join(""),
    hex.slice(8, 10).join(""),
    hex.slice(10).join("")
  ].join("-")}`;
}

function getSessionId() {
  try {
    let id = localStorage.getItem("openlib_session");
    if (!id) {
      id = createSessionId();
      localStorage.setItem("openlib_session", id);
    }
    return id;
  } catch (_) {
    if (!memorySessionId) {
      memorySessionId = createSessionId();
    }
    return memorySessionId;
  }
}

function shouldRunClientTrackedEvent(key, ttlMs) {
  try {
    const storageKey = `openlib_track_${key}`;
    const last = Number(localStorage.getItem(storageKey) || "0");
    if (last && Date.now() - last < ttlMs) return false;
    localStorage.setItem(storageKey, String(Date.now()));
    return true;
  } catch (_) {
    return true;
  }
}

// ── Data Loading (browser cache first, Firestore revalidation) ───────────────
function renderHomeIfVisible() {
  if (location.pathname !== "/" && location.pathname !== "") return;
  buildFilters();
  renderGrid(getFiltered());
}

function scheduleAppsRevalidation() {
  if (appsRevalidationScheduled) return;
  appsRevalidationScheduled = true;
  const run = async () => {
    try {
      const freshApps = await revalidateAppsCache();
      if (Array.isArray(freshApps) && freshApps.length) {
        apps = freshApps;
        renderHomeIfVisible();
      }
    } catch (err) {
      console.warn("Background app refresh failed:", err);
    } finally {
      appsRevalidationScheduled = false;
    }
  };

  if ("requestIdleCallback" in window) {
    requestIdleCallback(run, { timeout: 3000 });
  } else {
    setTimeout(run, 1200);
  }
}

async function loadApps(options = {}) {
  const { force = false } = options;
  const started = performance.now();
  try {
    if (!force) {
      const cachedApps = getCachedAppsFromBrowser();
      if (Array.isArray(cachedApps) && cachedApps.length) {
        apps = cachedApps;
        scheduleAppsRevalidation();
        recordPerfSample("loadApps", started, { source: "browser-cache", count: apps.length });
        return apps;
      }
    }

    apps = await getAllAppsFromFirestore({ force, allowStale: !force });
    if (apps.length === 0) {
        console.log("No apps in Firestore. Use seedApps() in console to seed initial data.");
    }
    recordPerfSample("loadApps", started, { source: force ? "firestore-forced" : "firestore", count: apps.length });
    return apps;
  } catch (err) {
    console.error("Error loading apps:", err);
    apps = [];
    recordPerfSample("loadApps", started, { source: "error", count: 0 });
    return apps;
  }
}



async function submitApp(payload) {
  if (!currentUser) throw new Error("Sign in required");
  if (currentUser.emailVerified !== true && userRecord?.emailVerified !== true) {
    throw new Error("Verify your email before submitting apps.");
  }

  // Check if submitting on behalf of an organization
  const ownerSelect = document.getElementById("sub-owner");
  const ownerVal = ownerSelect ? ownerSelect.value : "user";

  if (ownerVal.startsWith("org:")) {
    const orgId = ownerVal.slice(4);
    const org = await getOrganization(orgId);
    if (!org) throw new Error("Organization not found");
    return await submitAppWithOwner(payload, currentUser.uid, "organization", orgId, {
      orgId,
      orgName: org.name,
      submittedByUid: currentUser.uid,
      submittedByName: currentUser.displayName || currentUser.email
    });
  }

  return await submitAppWithOwner(payload, currentUser.uid, "user", currentUser.uid);
}

async function submitReport(payload) {
  if (!currentUser) throw new Error("Sign in required");
  return await submitReportToFirestore(
    payload.appId, payload.appName, payload.reason, payload.details, currentUser.uid
  );
}

// [VULN-10 FIX] Seed function removed from client bundle.
// Use a separate seed script: node seed.js

// ── Ranking Calculator ───────────────────────────────────────────────────────
function calcRankScore(app) {
  const likes = app.likes || 0;
  const dislikes = app.dislikes || 0;
  const views = app.views || 0;
  return (likes * 2) - (dislikes) + (views * 0.05);
}

let _cachedRankedApps = null;
let _cachedRankedSource = null;
let _cachedRankedLen = -1;

function getRankedApps() {
  if (_cachedRankedApps && _cachedRankedSource === apps && _cachedRankedLen === apps.length) {
    return _cachedRankedApps;
  }
  _cachedRankedSource = apps;
  _cachedRankedLen = apps.length;
  _cachedRankedApps = [...apps].sort((a, b) => calcRankScore(b) - calcRankScore(a));
  return _cachedRankedApps;
}

function getAppRank(appId) {
  const ranked = getRankedApps();
  const idx = ranked.findIndex(a => a.id === appId);
  return idx >= 0 ? idx + 1 : null;
}

// ── Rendering Helpers ────────────────────────────────────────────────────────
const tablerIcon = name => `assets/tabler-icons-3.44.0/icons/outline/${name}.svg`;

const ICONS = {
  account: tablerIcon("user"),
  alert: tablerIcon("alert-triangle"),
  back: tablerIcon("arrow-left"),
  bug: tablerIcon("bug"),
  cancel: tablerIcon("x"),
  copy: tablerIcon("copy"),
  dislike: tablerIcon("thumb-down"),
  download: tablerIcon("download"),
  edit: tablerIcon("edit"),
  filter: tablerIcon("filter"),
  globe: tablerIcon("world"),
  home: tablerIcon("home"),
  info: tablerIcon("info-circle"),
  link: tablerIcon("link"),
  license: tablerIcon("license"),
  like: tablerIcon("thumb-up"),
  logout: tablerIcon("logout"),
  protect: tablerIcon("shield-check"),
  roles: tablerIcon("shield-check"),
  ranking: tablerIcon("trophy"),
  search: tablerIcon("search"),
  settings: tablerIcon("settings"),
  moon: tablerIcon("moon"),
  sun: tablerIcon("sun"),
  time: tablerIcon("clock"),
  upload: tablerIcon("upload"),
  verified: tablerIcon("rosette-discount-check"),
  star: tablerIcon("star"),
  bookmark: tablerIcon("bookmark"),
  flag: tablerIcon("flag"),
  code: tablerIcon("code"),
  plus: tablerIcon("plus"),
  reddit: "assets/Icons8/social%20media%20icons/icons8-reddit-100.png",
  whatsapp: "assets/Icons8/social%20media%20icons/icons8-whatsapp-logo.svg",
  x: "assets/Icons8/social%20media%20icons/icons8-x-100.svg",
  android: "assets/Icons8/os%20icons/icons8-android-os-100.png",
  ios: "assets/Icons8/util/white-theme/icons8-apple-100.png",
  linux: "assets/Icons8/os%20icons/icons8-linux-100.png",
  macos: "assets/Icons8/os%20icons/icons8-mac-logo-100.png",
  web: "assets/Icons8/os%20icons/icons8-web-100.png",
  windows: "assets/Icons8/os%20icons/icons8-windows-10-100.png"
};

function iconImg(name, className = "ui-icon", alt = "") {
  const src = ICONS[name];
  if (!src) return "";
  return `<img class="${esc(className)}" src="${escUrl(src)}" alt="${esc(alt)}"${alt ? "" : ' aria-hidden="true"'}>`;
}

function platformIcon(p) {
  const key = {
    Linux: "linux",
    Windows: "windows",
    macOS: "macos",
    Android: "android",
    iOS: "ios",
    Web: "web"
  }[p] || "link";
  return iconImg(key, "ui-icon platform-icon");
}

function statusIconFor(status) {
  const key = {
    active: "verified",
    approved: "verified",
    resolved: "verified",
    merged: "verified",
    pending: "time",
    open: "time",
    under_review: "info",
    changes_requested: "edit",
    rejected: "alert",
    restricted: "alert",
    removed: "alert",
    closed: "alert"
  }[status] || "time";
  return iconImg(key);
}

function isWebOnly(platforms) {
  return Array.isArray(platforms) && platforms.length === 1 && platforms[0] === "Web";
}

function hasWebPlatform(platforms) {
  return Array.isArray(platforms) && platforms.includes("Web");
}

function getAppPrimaryUrl(app) {
  // For web-only apps: Website URL > Source URL > Download URL
  if (isWebOnly(app.platforms)) {
    return app.website || app.source || app.download || "#";
  }
  return app.download || app.website || "#";
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

function appSubcategory(app) {
  return app?.subcategory || GENERAL_SUBCATEGORY;
}

function categoryDisplayText(app) {
  return [app?.category, app?.category ? appSubcategory(app) : ""].filter(Boolean).join(" / ");
}

function categoryLinkHtml(app) {
  if (!app?.category) return "";
  return `<a href="/category/${esc(slugify(app.category))}" class="app-category">${esc(categoryDisplayText(app))}</a>`;
}

function wordsForApp(app) {
  return [
    app.name,
    app.category,
    app.subcategory,
    app.alternative,
    app.description,
    app.fullDescription,
    app.uses,
    app.license,
    ...(app.tags || []),
    ...(app.features || []),
    ...(app.platforms || [])
  ].join(" ").toLowerCase();
}

const SEO_TOPIC_PAGES = [
  {
    slug: "open-source-alternatives",
    title: "Open Source Alternatives to Popular Apps | OpenLib",
    h1: "Open source alternatives",
    description: "Discover free and open-source alternatives to popular proprietary apps, with community ratings, features, platforms, licenses, and source links.",
    keywords: ["open source alternatives", "free software alternatives", "FOSS apps"],
    match: app => !!(app.alternative || app.description)
  },
  {
    slug: "privacy-focused-software",
    title: "Privacy-Focused Open Source Software | OpenLib",
    h1: "Privacy-focused software",
    description: "Find privacy-friendly open-source apps for security, encryption, communication, DNS, storage, and everyday workflows.",
    keywords: ["privacy-focused software", "secure open source apps", "private alternatives"],
    match: app => /privacy|private|secure|security|encrypt|encrypted|dns|password|firewall|tracker|permission/.test(wordsForApp(app))
  },
  {
    slug: "self-hosted-applications",
    title: "Self-Hosted Open Source Applications | OpenLib",
    h1: "Self-hosted applications",
    description: "Explore open-source software that can be self-hosted or run on your own infrastructure for more control and portability.",
    keywords: ["self-hosted applications", "self hosted software", "open source server apps"],
    match: app => /self-host|self hosted|server|docker|hosted|cloud|sync|web/.test(wordsForApp(app))
  },
  {
    slug: "linux-software",
    title: "Open Source Linux Software | OpenLib",
    h1: "Linux software",
    description: "Browse free and open-source Linux apps, utilities, productivity tools, creative software, security tools, and cross-platform alternatives.",
    keywords: ["Linux software", "open source Linux apps", "free Linux applications"],
    match: app => (app.platforms || []).some(p => String(p).toLowerCase() === "linux") || /linux|flatpak|appimage|snap|deb|rpm/.test(wordsForApp(app))
  },
  {
    slug: "open-source-productivity-tools",
    title: "Open Source Productivity Tools | OpenLib",
    h1: "Open source productivity tools",
    description: "Compare open-source productivity software for notes, documents, office work, planning, knowledge management, and collaboration.",
    keywords: ["open source productivity tools", "free productivity software", "open source office apps"],
    match: app => app.category === "Productivity" || /productivity|office|note|notes|docs|document|task|project|knowledge|writing|calendar/.test(wordsForApp(app))
  },
  {
    slug: "open-source-password-managers",
    title: "Open Source Password Managers | OpenLib",
    h1: "Open source password managers",
    description: "Find open-source password managers and credential security tools with source links, licenses, platform support, and alternatives.",
    keywords: ["open source password managers", "free password manager", "privacy password manager"],
    match: app => /password|credential|keepass|vault|2fa|authenticator/.test(wordsForApp(app))
  },
  {
    slug: "open-source-cloud-storage",
    title: "Open Source Cloud Storage Alternatives | OpenLib",
    h1: "Open source cloud storage",
    description: "Discover open-source cloud storage, file sync, encrypted vault, and backup alternatives for safer control of your files.",
    keywords: ["open source cloud storage", "cloud storage alternatives", "encrypted file storage"],
    match: app => /cloud|storage|sync|backup|file|drive|vault|cryptomator|encrypt/.test(wordsForApp(app))
  }
];

const SEO_TOPIC_BY_SLUG = new Map(SEO_TOPIC_PAGES.map(page => [page.slug, page]));

function getAppsForTopic(topic) {
  const matches = apps.filter(app => topic.match(app));
  return matches.length ? matches : apps.slice(0, 12);
}

function getAppsForCategorySlug(slug) {
  return apps.filter(app => slugify(app.category) === slug);
}

function getAppsForTagSlug(slug) {
  return apps.filter(app => (app.tags || []).some(tag => slugify(tag) === slug));
}

function getAppsForAlternativeSlug(slug) {
  return apps.filter(app => matchesAlternativeSlug(app, slug) || slugify(app.alternative) === slug);
}

function titleCaseFromSlug(slug) {
  return String(slug || "")
    .split("-")
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function summarizeList(appList, fallback) {
  const names = appList.slice(0, 4).map(app => app.name).join(", ");
  return names ? `${names}${appList.length > 4 ? " and more" : ""}` : fallback;
}

function splitAlternativeTargets(value) {
  const rawTargets = Array.isArray(value)
    ? value
    : String(value || "").split(/[,，\n;]/);
  const seen = new Set();
  return rawTargets
    .map(target => {
      if (target && typeof target === "object") return target.name || target.label || "";
      return String(target || "");
    })
    .map(target => target.trim())
    .filter(Boolean)
    .filter(target => {
      const key = target.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function normalizeAlternativeInput(value) {
  return splitAlternativeTargets(value).join(", ");
}

function getAlternativeTargets(app) {
  return splitAlternativeTargets(app?.alternative);
}

function formatReadableList(items) {
  if (!items.length) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function formatAlternativeTargets(app, fallback = "") {
  const targets = getAlternativeTargets(app);
  return targets.length ? formatReadableList(targets) : fallback;
}

function matchesAlternativeSlug(app, slug) {
  return getAlternativeTargets(app).some(target => slugify(target) === slug);
}

function getAlternativeLabelForSlug(appList, slug) {
  for (const app of appList) {
    const target = getAlternativeTargets(app).find(item => slugify(item) === slug);
    if (target) return target;
  }
  const combinedMatch = appList.find(app => slugify(app.alternative) === slug);
  return combinedMatch ? formatAlternativeTargets(combinedMatch, titleCaseFromSlug(slug)) : titleCaseFromSlug(slug);
}

function getAlternativeTargetsForSlug(appList, slug) {
  const matchedTargets = [];
  const seen = new Set();
  for (const app of appList) {
    for (const target of getAlternativeTargets(app)) {
      if (slugify(target) !== slug && slugify(app.alternative) !== slug) continue;
      const key = target.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      matchedTargets.push(target);
    }
  }
  return matchedTargets;
}

function alternativeTargetsJsonLd(targets) {
  return targets.map(target => ({
    "@type": "SoftwareApplication",
    "name": target
  }));
}

function renderAlternativeTargetLinks(app, { prefix = false } = {}) {
  return getAlternativeTargets(app)
    .map(target => `<a href="/alternatives/${esc(slugify(target))}" class="alternative-target">${esc(prefix ? `Alternative to ${target}` : target)}</a>`)
    .join("");
}

function extractYouTubeVideoId(url) {
  // Extract video ID from YouTube URL (handles youtube.com, youtu.be, etc.)
  if (!url || typeof url !== 'string') return null;
  
  let videoId = null;
  
  // Try different URL patterns in order
  const patterns = [
    /(?:youtube\.com\/watch\?.*v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/v\/)([\w-]{11})/i,
    /youtube\.com\/watch\?[^#]*v=([^#&\n?]*)/i,
    /youtu\.be\/([^\?#&\n]*)/i,
    /youtube\.com\/embed\/([^\?#&\n]*)/i,
    /youtube\.com\/v\/([^\?#&\n]*)/i
  ];
  
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match && match[1]) {
      videoId = match[1];
      // Validate video ID format (should be 11 characters, alphanumeric + dash/underscore)
      if (/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
        return videoId;
      }
    }
  }
  
  // Last resort: if URL is already just a video ID
  if (/^[a-zA-Z0-9_-]{11}$/.test(url)) {
    return url;
  }
  
  return null;
}

function addedByBadge(addedBy) {
  // Synchronous card-level badge — uses isOfficialApp for fast rendering
  if (!addedBy || addedBy.type === "openlib-team" || addedBy.role === "admin") {
    return `<a href="/team" class="added-by-badge team added-by-link" title="Curated by the OpenLib team">
      <span class="added-by-avatar-mini official-avatar-mini">OL</span> OpenLib (Official)
    </a>`;
  }
  if (addedBy.type === "organization") {
    const orgName = esc(addedBy.name || "Organization");
    const orgLink = addedBy.uid ? `href="/org/${esc(addedBy.uid)}"` : "";
    const orgAvatar = addedBy.photoURL
      ? `<img class="added-by-avatar-mini" src="${escUrl(addedBy.photoURL)}" alt="" referrerpolicy="no-referrer">`
      : `<span class="added-by-avatar-mini">${esc(orgName.charAt(0))}</span>`;
    return `<a ${orgLink} class="added-by-badge org added-by-link" title="Added by ${orgName}">
      ${orgAvatar} ${orgName}
    </a>`;
  }
  const name = esc(addedBy.name || "Anonymous");
  const profileLink = addedBy.uid ? `href="/profile/${esc(addedBy.uid)}"` : "";
  const avatarMini = addedBy.photoURL
    ? `<img class="added-by-avatar-mini" src="${escUrl(addedBy.photoURL)}" alt="" referrerpolicy="no-referrer">`
    : `<span class="added-by-avatar-mini">${esc((addedBy.name || "A").charAt(0))}</span>`;
  return `<a ${profileLink} class="added-by-badge user added-by-link" title="Added by ${name}">
    ${avatarMini} ${name}
  </a>`;
}

// ── Comparison Editor Helpers ────────────────────────────────────────────────
const MAX_COMPARISON_APPS = 5;

function normalizeComparisonData(data) {
  const columns = (data?.columns?.length ? data.columns : []).slice(0, MAX_COMPARISON_APPS);
  const rows = (data?.rows || []).map(row => {
    const sourceValues = Array.isArray(row?.values) ? row.values : [];
    return {
      ...(row || {}),
      values: columns.map((_, i) => sourceValues[i] ?? null)
    };
  });
  return { columns, rows };
}

function compCellHtml(val, colIdx) {
  let selType, textVal = "";
  if (val === true) selType = "true";
  else if (val === false) selType = "false";
  else if (val == null) selType = "dash";
  else { selType = "text"; textVal = val; }
  return `<div class="comp-cell" data-col="${colIdx}">
    <select class="comp-cell-type">
      <option value="true" ${selType === "true" ? "selected" : ""}>✔ Yes</option>
      <option value="false" ${selType === "false" ? "selected" : ""}>✖ No</option>
      <option value="dash" ${selType === "dash" ? "selected" : ""}>— N/A</option>
      <option value="text" ${selType === "text" ? "selected" : ""}>Text…</option>
    </select>
    <input type="text" class="comp-cell-text" value="${esc(textVal)}" placeholder="Value" style="${selType === "text" ? "" : "display:none"}">
  </div>`;
}

function compRowHtml(row, colCount) {
  let cells = "";
  for (let c = 0; c < colCount; c++) cells += compCellHtml(row?.values?.[c] ?? null, c);
  return `<div class="comp-row">
    <input type="text" class="comp-feature-input" value="${esc(row?.feature || "")}" placeholder="Feature name">
    <div class="comp-row-cells">${cells}</div>
    <div class="comp-row-actions">
      <button type="button" class="btn btn-xs comp-row-up" title="Move row up" aria-label="Move row up">↑</button>
      <button type="button" class="btn btn-xs comp-row-down" title="Move row down" aria-label="Move row down">↓</button>
      <button type="button" class="btn btn-xs btn-danger comp-row-remove" title="Remove row" aria-label="Remove row">✕</button>
    </div>
  </div>`;
}

function initComparisonEditor(container, data) {
  const { columns: cols, rows } = normalizeComparisonData(data);
  container.innerHTML = `
    <div class="comp-editor">
      <div class="comp-editor-cols">
        <span class="comp-editor-label">Column Labels</span>
        <div class="comp-col-inputs">
          ${cols.map((c, i) => `<div class="comp-col-entry">
            <input type="text" class="comp-col-input" value="${esc(c)}" placeholder="App name" data-col="${i}">
            ${i >= 2 ? `<button type="button" class="btn btn-xs btn-danger comp-remove-col" data-col="${i}" title="Remove column">✕</button>` : ""}
          </div>`).join("")}
        </div>
        <button type="button" class="btn btn-sm btn-secondary comp-add-col">+ Column</button>
      </div>
      <div class="comp-editor-rows">${rows.map(r => compRowHtml(r, cols.length)).join("")}</div>
      <button type="button" class="btn btn-sm btn-secondary comp-add-row">+ Feature Row</button>
    </div>`;
  attachCompEditorEvents(container);
  updateCompColumnActionStates(container);
  updateCompRowActionStates(container);
}

function updateCompColumnActionStates(ct) {
  const addBtn = ct.querySelector(".comp-add-col");
  if (!addBtn) return;
  const count = ct.querySelectorAll(".comp-col-input").length;
  const limitReached = count >= MAX_COMPARISON_APPS;
  addBtn.disabled = limitReached;
  addBtn.title = limitReached
    ? `Maximum ${MAX_COMPARISON_APPS} apps, including the current app`
    : "Add comparison app";
}

function updateCompRowActionStates(ct) {
  const rows = [...ct.querySelectorAll(".comp-row")];
  rows.forEach((row, i) => {
    const up = row.querySelector(".comp-row-up");
    const down = row.querySelector(".comp-row-down");
    if (up) up.disabled = i === 0;
    if (down) down.disabled = i === rows.length - 1;
  });
}

function attachCompEditorEvents(ct) {
  ct.addEventListener("change", e => {
    if (e.target.classList.contains("comp-cell-type")) {
      const ti = e.target.parentElement.querySelector(".comp-cell-text");
      ti.style.display = e.target.value === "text" ? "" : "none";
    }
  });
  ct.addEventListener("click", e => {
    const t = e.target;
    if (t.classList.contains("comp-add-col")) {
      const colsBox = ct.querySelector(".comp-col-inputs");
      const n = colsBox.querySelectorAll(".comp-col-input").length;
      if (n >= MAX_COMPARISON_APPS) {
        updateCompColumnActionStates(ct);
        return;
      }
      const d = document.createElement("div"); d.className = "comp-col-entry";
      d.innerHTML = `<input type="text" class="comp-col-input" value="" placeholder="App name" data-col="${n}">
        <button type="button" class="btn btn-xs btn-danger comp-remove-col" data-col="${n}" title="Remove column">✕</button>`;
      colsBox.appendChild(d);
      ct.querySelectorAll(".comp-row").forEach(row => {
        row.querySelector(".comp-row-cells").insertAdjacentHTML("beforeend", compCellHtml(null, n));
      });
      updateCompColumnActionStates(ct);
    }
    if (t.classList.contains("comp-remove-col")) {
      const ci = parseInt(t.dataset.col);
      t.parentElement.remove();
      ct.querySelectorAll(`.comp-cell[data-col="${ci}"]`).forEach(c => c.remove());
      reindexCompCols(ct);
      updateCompColumnActionStates(ct);
    }
    if (t.classList.contains("comp-add-row")) {
      const n = ct.querySelectorAll(".comp-col-input").length;
      ct.querySelector(".comp-editor-rows").insertAdjacentHTML("beforeend", compRowHtml(null, n));
      updateCompRowActionStates(ct);
    }
    if (t.classList.contains("comp-row-remove")) {
      t.closest(".comp-row").remove();
      updateCompRowActionStates(ct);
    }
    if (t.classList.contains("comp-row-up")) {
      const row = t.closest(".comp-row"), prev = row.previousElementSibling;
      if (prev) row.parentElement.insertBefore(row, prev);
      updateCompRowActionStates(ct);
    }
    if (t.classList.contains("comp-row-down")) {
      const row = t.closest(".comp-row"), next = row.nextElementSibling;
      if (next) row.parentElement.insertBefore(next, row);
      updateCompRowActionStates(ct);
    }
  });
}

function reindexCompCols(ct) {
  ct.querySelectorAll(".comp-col-entry").forEach((e, i) => {
    const inp = e.querySelector(".comp-col-input"); if (inp) inp.dataset.col = i;
    const btn = e.querySelector(".comp-remove-col"); if (btn) btn.dataset.col = i;
  });
  ct.querySelectorAll(".comp-row").forEach(row => {
    row.querySelectorAll(".comp-cell").forEach((c, i) => { c.dataset.col = i; });
  });
}

function getComparisonData(container) {
  const colInputs = container.querySelectorAll(".comp-col-input");
  if (!colInputs.length) return null;
  const columns = [...colInputs].map(i => i.value.trim());
  if (columns.every(c => !c)) return null;
  const rows = [];
  container.querySelectorAll(".comp-row").forEach(rowEl => {
    const feature = rowEl.querySelector(".comp-feature-input").value.trim();
    const values = [];
    rowEl.querySelectorAll(".comp-cell").forEach(cell => {
      const tp = cell.querySelector(".comp-cell-type").value;
      if (tp === "true") values.push(true);
      else if (tp === "false") values.push(false);
      else if (tp === "dash") values.push(null);
      else values.push(cell.querySelector(".comp-cell-text").value.trim() || null);
    });
    if (feature) rows.push({ feature, values });
  });
  return rows.length ? { columns, rows } : null;
}

function validateComparisonEditor(container) {
  const features = [];
  const rows = [...container.querySelectorAll(".comp-row")];
  const columns = [...container.querySelectorAll(".comp-col-input")].map(input => input.value.trim());
  let error = null;
  if (columns.length > MAX_COMPARISON_APPS) {
    return `Comparison: maximum ${MAX_COMPARISON_APPS} apps allowed, including the current app.`;
  }
  if (rows.length) {
    if (columns.some(c => !c)) return "Comparison: column labels cannot be empty.";
  }
  rows.forEach(rowEl => {
    const f = rowEl.querySelector(".comp-feature-input").value.trim();
    if (!f) { error = "Comparison: feature name cannot be empty."; return; }
    if (features.includes(f.toLowerCase())) { error = `Comparison: duplicate feature "${f}".`; return; }
    features.push(f.toLowerCase());
  });
  return error;
}

function comparisonSeedColumns(appName, alternativeLabel) {
  const appColumn = String(appName || "").trim() || "This App";
  const alternatives = splitAlternativeTargets(alternativeLabel);
  const labels = [appColumn, ...(alternatives.length ? alternatives : ["Alternative"])];
  const seen = new Set();
  const columns = [];
  labels.forEach(label => {
    const normalized = String(label || "").trim();
    const key = normalized.toLowerCase();
    if (!normalized || seen.has(key)) return;
    seen.add(key);
    columns.push(normalized);
  });
  if (columns.length < 2) {
    columns.push(seen.has("alternative") ? "Other App" : "Alternative");
  }
  return columns.slice(0, MAX_COMPARISON_APPS);
}

function manualComparisonSeed(appName, alternativeLabel) {
  return {
    columns: comparisonSeedColumns(appName, alternativeLabel),
    rows: []
  };
}

function renderComparisonHtml(app) {
  const comparisonData = normalizeComparisonData(app.comparisonData);
  if (comparisonData.columns.length && comparisonData.rows.length) {
    const { columns, rows } = comparisonData;
    const hdr = columns.map(c => `<th>${esc(c)}</th>`).join("");
    const body = rows.map(r => {
      const cells = (r.values || []).map(raw => {
        const v = raw;
        if (v === true) return '<td class="comp-yes">✔</td>';
        if (v === false) return '<td class="comp-no">✖</td>';
        if (v == null) return '<td class="comp-na">—</td>';
        return `<td>${esc(String(v))}</td>`;
      }).join("");
      return `<tr><td>${esc(r.feature)}</td>${cells}</tr>`;
    }).join("");
    return `<div class="detail-section comparison-section">
      <div class="comparison-header">
        <h3>Comparison</h3>
        <span class="comparison-scroll-hint" aria-hidden="true">${iconImg("link")} Swipe to compare ↔</span>
      </div>
      <div class="comparison-wrapper" tabindex="0" role="region" aria-label="Software comparison table"><table class="comparison-table"><thead><tr><th>Feature</th>${hdr}</tr></thead><tbody>${body}</tbody></table></div></div>`;
  }
  return "";
}

function buildCard(app, rankMap, cardIndex = 0) {
  // [OPT-13 FIX] Use precomputed rank map instead of O(n log n) per card
  const rank = rankMap ? rankMap.get(app.id) : getAppRank(app.id);
  const plates = (app.platforms || []).map(p => `<span class="platform-tag">${platformIcon(p)} ${esc(p)}</span>`).join("");
  const imgPriorityAttrs = cardIndex < 4
    ? `loading="eager" fetchpriority="high" decoding="async"`
    : `loading="lazy" decoding="async"`;
  const logoHtml = app.logo
    ? `<img class="app-logo" src="${escUrl(app.logo)}" alt="${esc(app.name)} logo" ${imgPriorityAttrs} width="44" height="44" data-app-id="${esc(app.id)}" data-fallback-char="${esc(app.name.charAt(0))}">`
    : `<div class="app-logo-fallback">${esc(app.name.charAt(0))}</div>`;
  const tags = (app.tags || []).slice(0, 3);
  const tagsHtml = tags.length ? `<div class="card-tags">${tags.map(t => `<span class="card-tag">${esc(t)}</span>`).join("")}</div>` : "";

  return `
    <article class="app-card" data-id="${esc(app.id)}" data-category="${esc(app.category)}" role="listitem">
      <div class="card-top">
        ${rank ? `<span class="rank-badge">#${rank}</span>` : ""}
        ${logoHtml}
        <div class="app-header-text">
          <a class="app-name app-link" href="/app/${esc(app.id)}">${esc(app.name)}</a>
          ${categoryLinkHtml(app)}
        </div>
        <span class="maintainer-badge" data-type="${esc(app.maintainer)}">${esc(app.maintainer)}</span>
      </div>
      <p class="app-description">${esc(app.description)}</p>
      ${app.version || app.license ? `<div class="card-meta-pills">${app.version ? `<span class="card-pill">${esc(app.version)}</span>` : ""}${app.license ? `<span class="card-pill">${esc(app.license)}</span>` : ""}</div>` : ""}
      ${tagsHtml}
      <div class="app-stats-row">
        <span class="stat-item" title="Views">${iconImg("time")} ${app.views || 0}</span>
        <span class="stat-item like-stat" title="Score">${iconImg("like")} ${(app.likes || 0) - (app.dislikes || 0)}</span>
        ${isWebOnly(app.platforms) ? `<span class="stat-item" title="Opens">${iconImg("globe")} ${app.opens || 0}</span>` : `<span class="stat-item" title="Downloads">${iconImg("download")} ${app.downloads || 0}</span>`}
        ${app.avgRating ? `<span class="stat-item card-rating" title="${app.avgRating} stars (${app.reviewCount || 0} reviews)">${iconImg("star")} ${app.avgRating}</span>` : ""}
        <span class="stat-item">${addedByBadge(app.addedBy)}</span>
      </div>
      <div class="platforms-row">${plates}${isWebOnly(app.platforms) ? '<span class="web-only-label">Runs in browser</span>' : ''}</div>
      <div class="card-footer">
        <button class="card-bookmark-btn" data-app-id="${esc(app.id)}" title="Save app" aria-label="Save app">${iconImg("bookmark")}</button>
        <button class="report-btn" data-app-id="${esc(app.id)}" data-app-name="${esc(app.name)}"
          title="Report this app" aria-label="Report ${esc(app.name)}">${iconImg("flag")}</button>
      </div>
      <div class="card-actions">
        ${isWebOnly(app.platforms)
          ? `<a href="${esc(getAppPrimaryUrl(app))}" class="btn btn-primary btn-open-app open-track-link" target="_blank" rel="noopener" data-app-id="${esc(app.id)}" data-app-name="${esc(app.name)}">${iconImg("globe")} Open app</a>`
          : `<a href="${esc(app.download)}" class="btn btn-primary" target="_blank" rel="noopener" data-app-id="${esc(app.id)}" data-app-name="${esc(app.name)}">${iconImg("download")} Download</a>`}
        ${hasWebPlatform(app.platforms) && !isWebOnly(app.platforms) && app.website
          ? `<a href="${esc(app.website)}" class="btn btn-secondary btn-open-web" target="_blank" rel="noopener">${iconImg("globe")} Web app</a>`
          : ''}
        <a href="${esc(app.source)}" class="btn btn-secondary" target="_blank" rel="noopener" data-app-id="${esc(app.id)}" data-app-name="${esc(app.name)}">${iconImg("code")} Source</a>
      </div>
    </article>`;
}

function handleLogoError(e) {
  const img = e.target;
  const fallback = document.createElement("div");
  // Determine correct fallback class from the img class
  const cls = img.className.replace(/\blogo\b/, "logo-fallback") || "app-logo-fallback";
  fallback.className = cls.includes("fallback") ? cls : "app-logo-fallback";
  const char = img.dataset.fallbackChar || img.closest(".app-card")?.querySelector(".app-name")?.textContent?.charAt(0) || "?";
  fallback.textContent = char;
  img.replaceWith(fallback);
}

function renderGrid(list) {
  const started = performance.now();
  const grid = document.getElementById("app-grid");
  // [OPT-13 FIX] Precompute rank map once — O(n log n) total instead of O(n²)
  currentGridRankMap = new Map(getRankedApps().map((a, i) => [a.id, i + 1]));
  currentGridList = list;
  currentGridRendered = Math.min(GRID_BATCH_SIZE, list.length);
  document.getElementById("results-count").innerHTML = `<strong>${list.length}</strong> of ${apps.length} apps`;
  if (!list.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
        </svg>
        <h3>No apps found</h3>
        <p>Try a different search term or category, or run <code>seedApps()</code> in the console to add initial data.</p>
      </div>`;
    recordPerfSample("renderGrid", started, { visible: 0, total: 0 });
    return;
  }
  grid.innerHTML = list.slice(0, currentGridRendered).map((app, i) => buildCard(app, currentGridRankMap, i)).join("");
  document.getElementById("total-count").textContent = `${apps.length} apps`;
  bindGridAssetHandlers(grid);
  renderGridLoadMore();
  recordPerfSample("renderGrid", started, { visible: currentGridRendered, total: list.length });
}

function bindGridAssetHandlers(root) {
  root.querySelectorAll("img.app-logo").forEach(img => {
    img.addEventListener("error", handleLogoError, { once: true });
  });
}

function renderGridLoadMore() {
  const grid = document.getElementById("app-grid");
  grid.querySelector("#grid-load-more-wrap")?.remove();
  if (currentGridRendered >= currentGridList.length) return;
  const remaining = currentGridList.length - currentGridRendered;
  grid.insertAdjacentHTML("beforeend", `
    <div id="grid-load-more-wrap" class="grid-load-more-wrap">
      <button type="button" class="btn btn-secondary" id="grid-load-more-btn">Load ${Math.min(GRID_BATCH_SIZE, remaining)} more</button>
    </div>
  `);
  grid.querySelector("#grid-load-more-btn")?.addEventListener("click", loadMoreGridItems, { once: true });
}

function loadMoreGridItems() {
  const grid = document.getElementById("app-grid");
  grid.querySelector("#grid-load-more-wrap")?.remove();
  const nextCount = Math.min(currentGridRendered + GRID_BATCH_SIZE, currentGridList.length);
  const nextHtml = currentGridList
    .slice(currentGridRendered, nextCount)
    .map((app, i) => buildCard(app, currentGridRankMap, currentGridRendered + i))
    .join("");
  grid.insertAdjacentHTML("beforeend", nextHtml);
  currentGridRendered = nextCount;
  bindGridAssetHandlers(grid);
  renderGridLoadMore();
}

function getAppSearchBlob(app) {
  if (typeof app._searchBlob === "string") return app._searchBlob;
  const blob = [
    app.name || "",
    app.description || "",
    app.category || "",
    appSubcategory(app) || "",
    app.alternative || "",
    ...(Array.isArray(app.platforms) ? app.platforms : [])
  ].join("\0").toLowerCase();
  app._searchBlob = blob;
  return blob;
}

function getFiltered() {
  const q = document.getElementById("search-input").value.toLowerCase().trim();
  const activeCategory = document.querySelector(".category-filter-btn.active")?.dataset.category || "All";
  const activeSubcategory = document.querySelector(".subcategory-filter-btn.active")?.dataset.subcategory || "All";
  return apps.filter(app => {
    // Hide restricted/removed apps from public view (admins still see them in admin panel)
    const modStatus = app.moderationStatus || "active";
    if (modStatus !== "active" && !isAdmin) return false;
    const cat = activeCategory === "All" || app.category === activeCategory;
    const subcat = activeSubcategory === "All" || appSubcategory(app) === activeSubcategory;
    const srch = !q || getAppSearchBlob(app).includes(q);
    return cat && subcat && srch;
  });
}

function buildFilters() {
  const wrap = document.getElementById("filters-container");
  const appPool = () => apps.filter(app => (app.moderationStatus || "active") === "active" || isAdmin);

  const renderControls = (selectedCategory = "All", selectedSubcategory = "All") => {
    const pool = appPool();
    const categories = ["All", ...new Set(pool.map(app => app.category).filter(Boolean).sort())];
    const categoryCounts = pool.reduce((counts, app) => {
      counts.set(app.category, (counts.get(app.category) || 0) + 1);
      return counts;
    }, new Map());

    const categoryRow = categories.map(category => {
      const count = category === "All" ? pool.length : categoryCounts.get(category) || 0;
      return `<button class="filter-btn category-filter-btn${category === selectedCategory ? " active" : ""}" data-filter-type="category" data-category="${esc(category)}">${esc(category)} <span class="filter-count">${count}</span></button>`;
    }).join("");

    const matchingCategoryApps = selectedCategory === "All"
      ? []
      : pool.filter(app => app.category === selectedCategory);
    const subcategoryCounts = matchingCategoryApps.reduce((counts, app) => {
      const subcategory = appSubcategory(app);
      counts.set(subcategory, (counts.get(subcategory) || 0) + 1);
      return counts;
    }, new Map());
    const subcategories = selectedCategory === "All"
      ? []
      : ["All", ...new Set(matchingCategoryApps.map(appSubcategory).sort())];
    const normalizedSubcategory = subcategories.includes(selectedSubcategory) ? selectedSubcategory : "All";
    const subcategoryRow = subcategories.length ? `
      <div class="filter-row filter-row-sub" aria-label="Subcategory filters">
        <span class="filter-row-label">Subcategory</span>
        ${subcategories.map(subcategory => {
          const count = subcategory === "All" ? matchingCategoryApps.length : subcategoryCounts.get(subcategory) || 0;
          return `<button class="filter-btn subcategory-filter-btn${subcategory === normalizedSubcategory ? " active" : ""}${subcategory === GENERAL_SUBCATEGORY ? " is-general" : ""}" data-filter-type="subcategory" data-subcategory="${esc(subcategory)}">${esc(subcategory)} <span class="filter-count">${count}</span></button>`;
        }).join("")}
      </div>` : "";

    wrap.innerHTML = `
      <div class="filter-row filter-row-main" aria-label="Category filters">
        ${categoryRow}
      </div>
      ${subcategoryRow}
    `;
  };

  renderControls();
  if (!wrap.dataset.filterBound) {
    wrap.dataset.filterBound = "1";
    wrap.addEventListener("click", e => {
      const btn = e.target.closest(".filter-btn[data-filter-type]");
      if (!btn) return;
      const activeCategory = document.querySelector(".category-filter-btn.active")?.dataset.category || "All";
      const activeSubcategory = document.querySelector(".subcategory-filter-btn.active")?.dataset.subcategory || "All";
      if (btn.dataset.filterType === "category") {
        renderControls(btn.dataset.category || "All", "All");
      } else {
        renderControls(activeCategory, btn.dataset.subcategory || activeSubcategory);
      }
      renderGrid(getFiltered());
    });
  }
}

// ── App Detail Page ──────────────────────────────────────────────────────────
async function showAppDetail(appId) {
  switchView("detail-view");
  const detailView = document.getElementById("detail-view");
  detailView.style.display = "block";

  detailView.innerHTML = `<div class="detail-loading">Loading app details…</div>`;

  let app = apps.find(a => a.id === appId);
  if (!app) {
    app = await getAppFromFirestore(appId);
  }
  if (!app) {
    updatePageMeta({
      title: "App Not Found | OpenLib",
      description: "This OpenLib app listing could not be found.",
      url: `${BASE_URL}/app/${encodeURIComponent(appId)}`,
      robots: "noindex, follow"
    });
    detailView.innerHTML = `<div class="empty-state"><h3>App not found</h3><p><a href="/">← Back to library</a></p></div>`;
    return;
  }

  try {
    const alternativeLabelTitle = formatAlternativeTargets(app, "Proprietary Apps");
    const alternativeLabelDescription = formatAlternativeTargets(app, "proprietary software");
    autoUpdatePageMeta(`/app/${encodeURIComponent(appId)}`, { app });

    // SEO: Inject SoftwareApplication JSON-LD for this app
    injectAppJsonLd(app);

    const localIdx = apps.findIndex(a => a.id === appId);

    // Increment views in the background. Local throttle prevents repeated
    // Firestore throttle queries from the same browser/device.
    const viewUserId = currentUser ? currentUser.uid : null;
    const viewThrottleKey = `view:${viewUserId || getSessionId()}:${appId}`;
    if (shouldRunClientTrackedEvent(viewThrottleKey, 60 * 60 * 1000)) {
      app.views = (app.views || 0) + 1;
      if (localIdx >= 0) apps[localIdx].views = app.views;
      incrementAppViews(appId, viewUserId).catch(() => {});
    }

    // Get user vote if logged in
    let userVote = null;
    let bookmarked = false;
    const ratingData = (app.avgRating || app.reviewCount)
      ? { avg: app.avgRating || 0, count: app.reviewCount || 0 }
      : await getAverageRating(appId);
    if (currentUser) {
      try {
        userVote = await getUserVote(appId, currentUser.uid);
        bookmarked = await isBookmarked(currentUser.uid, appId);
      } catch (err) {
        console.warn("Error loading user data for detail page:", err);
      }
    }

  const rank = getAppRank(appId);
  const prevRank = getAppPreviousRank(appId);
  const rankMovement = prevRank ? prevRank - rank : 0;
  const plates = (app.platforms || []).map(p => `<span class="platform-tag">${platformIcon(p)} ${esc(p)}</span>`).join("");
  const logoHtml = app.logo
    ? `<img class="detail-logo" src="${escUrl(app.logo)}" alt="${esc(app.name)} logo" data-fallback-char="${esc(app.name.charAt(0))}">`
    : `<div class="detail-logo-fallback">${esc(app.name.charAt(0))}</div>`;

  // Generate tags HTML
  const tags = app.tags || [];
  const tagsHtml = tags.length ? tags.map(t => `<a href="/tag/${esc(slugify(t))}" class="detail-tag">${esc(t)}</a>`).join("") : "";
  const alternativeTargetsHtml = renderAlternativeTargetLinks(app);
  const compareLinksHtml = getAlternativeTargets(app).map(target => {
    const compareSlug = `${slugify(app.name)}-vs-${slugify(target)}`;
    return `<a href="/compare/${esc(compareSlug)}" class="detail-compare-pill">${iconImg("link")} Compare vs ${esc(target)} →</a>`;
  }).join("");

  // GitHub README Badge embed snippet
  const rankQueryParam = rank ? `&rank=${rank}` : "";
  const initialBadgeImgUrl = `${BASE_URL}/badge/${encodeURIComponent(appId)}.svg?metric=rank${rankQueryParam}`;
  const initialBadgeAlt = rank ? `OpenLib: #${rank}` : "OpenLib";
  const badgeEmbedHtml = `
    <div class="detail-section badge-embed-section">
      <div class="badge-embed-header">
        <div class="badge-embed-title-wrap">
          <h3>GitHub README Badge</h3>
          <span class="badge-embed-pill">For Maintainers</span>
        </div>
        <p class="badge-embed-sub">Display ${esc(app.name)}'s OpenLib rank, verified open source status, and user ratings on your GitHub or GitLab README.</p>
      </div>

      <div class="badge-preview-card">
        <div class="badge-preview-wrap">
          <img class="badge-live-img" src="/badge/${encodeURIComponent(appId)}.svg?metric=rank${rankQueryParam}" alt="${esc(app.name)} OpenLib Badge" loading="lazy">
        </div>

        <div class="badge-controls">
          <div class="badge-style-selector" role="group" aria-label="Select badge metric">
            <button type="button" class="badge-metric-btn active" data-metric="rank">Rank (${rank ? `#${rank}` : "Listed"})</button>
            <button type="button" class="badge-metric-btn" data-metric="verified">Verified FOSS</button>
            ${ratingData.count > 0 ? `<button type="button" class="badge-metric-btn" data-metric="rating">Rating (${ratingData.avg.toFixed(1)} ★)</button>` : ""}
          </div>

          <div class="badge-format-tabs" role="tablist">
            <button type="button" class="badge-tab-btn active" data-tab="md">Markdown</button>
            <button type="button" class="badge-tab-btn" data-tab="html">HTML</button>
          </div>
        </div>

        <div class="badge-snippet-wrap">
          <div class="badge-code-block">
            <code>[![${initialBadgeAlt}](${initialBadgeImgUrl})](${BASE_URL}/app/${encodeURIComponent(appId)})</code>
          </div>
          <button type="button" class="btn btn-secondary copy-badge-btn" title="Copy badge embed code">
            ${iconImg("copy")} Copy Snippet
          </button>
        </div>
      </div>
    </div>`;

  // Screenshots gallery
  const screenshots = app.screenshots || [];
  const screenshotsHtml = screenshots.length ? `
    <div class="detail-section">
      <h3>Screenshots</h3>
      <div class="screenshots-gallery">
        ${screenshots.map((url, i) => `
          <figure class="screenshot-item" data-index="${i}">
            <img class="screenshot-thumb" src="${escUrl(url)}" alt="${esc(app.name)} screenshot — ${esc((app.description || '').slice(0, 60))}" data-full="${escUrl(url)}" loading="lazy" decoding="async"
              onload="this.parentElement.dataset.ratio=this.naturalWidth>=this.naturalHeight?'landscape':'portrait'">
          </figure>`).join("")}
      </div>
    </div>` : "";

  // Features list
  const features = app.features || [];
  const featuresHtml = features.length ? `
    <div class="detail-section">
      <h3>Key Features</h3>
      <ul class="features-list">
        ${features.map(f => `<li>${esc(f)}</li>`).join("")}
      </ul>
    </div>` : "";

  // Full description (expandable) — combines short + full description
  const fullDesc = app.fullDescription || "";
  const expandableDescHtml = fullDesc ? `
    <div class="detail-section expandable-desc">
      <h3>About</h3>
      <div class="desc-content collapsed" id="full-desc-content">${esc(fullDesc)}</div>
      <button class="desc-toggle-btn" id="desc-toggle">Show more ▼</button>
    </div>` : "";

  // Installation methods
  const installs = app.installMethods || [];
  const installHtml = installs.length ? `
    <div class="detail-section">
      <h3>Installation Methods</h3>
      <div class="install-methods">
        ${installs.map(m => `
          <div class="install-method">
            <span class="install-label">${esc(m.label)}</span>
            <code class="install-cmd">${esc(m.command)}</code>
            <button class="copy-cmd-btn" data-cmd="${esc(m.command)}" title="Copy">${iconImg("copy")}</button>
          </div>
        `).join("")}
      </div>
    </div>` : "";

  // System requirements
  const sysreq = app.systemRequirements || "";
  const sysreqHtml = sysreq ? `
    <div class="detail-section">
      <h3>System Requirements</h3>
      <pre class="sysreq-block">${esc(sysreq)}</pre>
    </div>` : "";

  // Comparison table (dynamic or legacy fallback)
  const comparisonHtml = renderComparisonHtml(app);

  // Security badges
  const isOfficialEntry = isOfficialApp(app);
  const securityHtml = `
    <div class="detail-section security-badges">
      <h3>Security & Trust</h3>
      <div class="trust-badges">
        ${app.source ? `<span class="trust-badge trust-verified">${iconImg("verified")} Open Source Verified</span>` : ''}
        ${isOfficialEntry ? `<span class="trust-badge trust-team">${iconImg("protect")} OpenLib Reviewed</span>` : ''}
        <span class="trust-badge trust-source">${iconImg("link")} ${esc(sourceProviderLabel(app.source, "Official"))} Source</span>
      </div>
    </div>`;

  // Changelog / Version info
  const versionInfoHtml = `
    <div class="detail-meta-bar">
      ${app.version ? `<span class="meta-pill">${iconImg("info")} ${esc(app.version)}</span>` : ""}
      ${app.license ? `<span class="meta-pill">${iconImg("license")} ${esc(app.license)}</span>` : ""}
      ${app.fileSize ? `<span class="meta-pill">${iconImg("download")} ${esc(app.fileSize)}</span>` : ""}
      ${app.updatedAt ? `<span class="meta-pill">${iconImg("time")} Updated ${new Date(app.updatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span>` : ""}
      ${app.developer ? `<span class="meta-pill dev-pill">${app.developerUrl ? `<a href="${esc(app.developerUrl)}" target="_blank" rel="noopener">` : ""}${iconImg("account")} ${esc(app.developer)}${app.developerUrl ? "</a>" : ""}</span>` : ""}
    </div>`;

  // Share button data
  const shareUrl = `${BASE_URL}/app/${encodeURIComponent(appId)}`;

  // Similar apps
  const similarApps = getSimilarApps(app);
  const similarHtml = similarApps.length ? `
    <div class="detail-section similar-section">
      <h3>You May Also Like</h3>
      <div class="similar-grid">
        ${similarApps.map(sa => {
          const saLogo = sa.logo
            ? `<img class="similar-logo" src="${escUrl(sa.logo)}" alt="" data-fallback-char="${esc(sa.name.charAt(0))}">`
            : `<div class="similar-logo-fallback">${esc(sa.name.charAt(0))}</div>`;
          return `
            <a href="/app/${esc(sa.id)}" class="similar-card">
              ${saLogo}
              <div class="similar-info">
                <span class="similar-name">${esc(sa.name)}</span>
                <span class="similar-cat">${esc(categoryDisplayText(sa))}</span>
              </div>
            <span class="similar-likes">${iconImg("like")} ${sa.likes || 0}</span>
            </a>`;
        }).join("")}
      </div>
    </div>` : "";

  // Resolve contributor profile — uses role-based attribution system
  let creatorHtml = "";
  const contributor = await resolveContributorProfile(app);

  if (contributor.displayType === "official") {
    creatorHtml = `
      <div class="detail-section creator-section">
        <h3>Added By</h3>
        <a href="${esc(contributor.profileLink || '/')}" class="creator-card openlib-creator-card">
          <div class="creator-card-avatar-fallback openlib-avatar">${esc(contributor.avatarText)}</div>
          <div class="creator-card-info">
            <span class="creator-card-name">${esc(contributor.displayName)} <span class="badge badge-role badge-admin">${esc(contributor.badge)}</span></span>
            <span class="creator-card-bio">${esc(contributor.bio)}</span>
          </div>
        </a>
      </div>`;
  } else if (contributor.displayType === "organization") {
    const orgAvatar = contributor.avatarURL
      ? `<img class="creator-card-avatar" src="${escUrl(contributor.avatarURL)}" alt="" referrerpolicy="no-referrer">`
      : `<div class="creator-card-avatar-fallback">${esc(contributor.avatarText)}</div>`;
    creatorHtml = `
      <div class="detail-section creator-section">
        <h3>Added By</h3>
        <a href="${esc(contributor.profileLink)}" class="creator-card">
          ${orgAvatar}
          <div class="creator-card-info">
            <span class="creator-card-name">${esc(contributor.displayName)} ${contributor.verified ? '<span class="badge badge-verified" title="Verified">✓ Verified</span>' : ""}</span>
            ${contributor.bio ? `<span class="creator-card-bio">${esc(contributor.bio)}</span>` : ""}
          </div>
        </a>
      </div>`;
  } else if (contributor.displayType === "user") {
    const creatorAvatar = contributor.avatarURL
      ? `<img class="creator-card-avatar" src="${escUrl(contributor.avatarURL)}" alt="" referrerpolicy="no-referrer">`
      : `<div class="creator-card-avatar-fallback">${esc(contributor.avatarText)}</div>`;
    const profileTag = contributor.profileLink ? "a" : "div";
    const profileAttr = contributor.profileLink ? `href="${esc(contributor.profileLink)}"` : "";
    creatorHtml = `
      <div class="detail-section creator-section">
        <h3>Added By</h3>
        <${profileTag} ${profileAttr} class="creator-card">
          ${creatorAvatar}
          <div class="creator-card-info">
            <span class="creator-card-name">${esc(contributor.displayName)} ${contributor.teamAccount ? `<span class="badge badge-team" title="Team Account">${iconImg("account")} Team</span>` : ""} ${contributor.verified ? '<span class="badge badge-verified" title="Verified">✓ Verified</span>' : ""} ${roleBadge(contributor.role)}</span>
            ${contributor.bio ? `<span class="creator-card-bio">${esc(contributor.bio)}</span>` : ""}
            ${contributor.createdAt ? `<span class="creator-card-joined">Joined ${new Date(contributor.createdAt).toLocaleDateString("en-US", { month: "long", year: "numeric" })}</span>` : ""}
          </div>
        </${profileTag}>
      </div>`;
  }

  // Claim ownership section — show for logged-in users who don't already own the app
  const showClaimOwnership = currentUser && !app.ownerId && app.addedBy?.uid !== currentUser?.uid;
  const claimHtml = showClaimOwnership ? `
    <div class="detail-section claim-section">
      <h3>Is this your app?</h3>
      <p class="claim-description">If you are the developer or maintainer of ${esc(app.name)}, you can claim ownership to manage its listing.</p>
      <button class="btn btn-claim-ownership" id="claim-ownership-btn" data-app-id="${esc(appId)}">${iconImg("account")} Claim App Ownership</button>
    </div>` : "";

  // Moderation status banner
  const modStatus = app.moderationStatus || "active";
  const modBannerHtml = modStatus !== "active" ? `
    <div class="mod-banner mod-banner-${esc(modStatus)}">
      <span class="mod-banner-icon">${iconImg("alert", "ui-icon mod-icon")}</span>
      <div class="mod-banner-text">
        <strong>This app is currently ${modStatus === "restricted" ? "restricted" : "removed"}.</strong>
        ${app.moderationReason ? `<span>${esc(app.moderationReason)}</span>` : ""}
        ${app.suspendUntil ? `<span>Suspension expires: ${new Date(app.suspendUntil).toLocaleDateString()}</span>` : ""}
      </div>
    </div>` : "";

  detailView.innerHTML = `
    <div class="detail-page">
      <a href="/" class="back-link">← Back to library</a>
      ${modBannerHtml}
      <div class="detail-header">
        ${logoHtml}
        <div class="detail-header-text">
          <h1 class="detail-name">${esc(app.name)} ${rank ? `<span class="rank-badge rank-lg">#${rank}</span>` : ""} ${rankMovement > 0 ? `<span class="rank-move rank-up">↑${rankMovement}</span>` : rankMovement < 0 ? `<span class="rank-move rank-down">↓${Math.abs(rankMovement)}</span>` : ""}</h1>
          ${categoryLinkHtml(app)}
          <span class="maintainer-badge" data-type="${esc(app.maintainer)}">${esc(app.maintainer)}</span>
          ${addedByBadge(app.addedBy)}
        </div>
        <div class="detail-header-actions">
          <button class="bookmark-btn ${bookmarked ? 'bookmarked' : ''}" id="bookmark-btn" data-app-id="${esc(appId)}" title="${bookmarked ? 'Remove bookmark' : 'Save app'}">
            ${bookmarked ? iconImg('star') : iconImg('bookmark')}
          </button>
          <div class="share-dropdown-wrap">
            <button class="share-btn" id="share-btn" title="Share">${iconImg("link")} Share</button>
            <div class="share-dropdown" id="share-dropdown">
              <button class="share-option" data-action="copy" data-url="${esc(shareUrl)}">${iconImg("copy", "share-icon")} Copy Link</button>
              <a class="share-option" href="https://twitter.com/intent/tweet?text=${encodeURIComponent(app.name + ' — Open source alternative to ' + alternativeLabelDescription + '. Check it out on OpenLib!')}&url=${encodeURIComponent(shareUrl)}" target="_blank" rel="noopener">${iconImg("x", "share-icon", "X")} X (Twitter)</a>
              <a class="share-option" href="https://wa.me/?text=${encodeURIComponent(app.name + ' — ' + shareUrl)}" target="_blank" rel="noopener">${iconImg("whatsapp", "share-icon", "WhatsApp")} WhatsApp</a>
              <a class="share-option" href="https://reddit.com/submit?url=${encodeURIComponent(shareUrl)}&title=${encodeURIComponent(app.name + ' — Open Source Alternative to ' + alternativeLabelTitle)}" target="_blank" rel="noopener">${iconImg("reddit", "share-icon", "Reddit")} Reddit</a>
            </div>
          </div>
        </div>
      </div>

      ${tagsHtml ? `<div class="detail-tags">${tagsHtml}</div>` : ""}

      ${versionInfoHtml}

      <div class="detail-body">
        ${expandableDescHtml || `<div class="detail-section"><h3>About</h3><p>${esc(app.description)}</p></div>`}

        ${featuresHtml}
        ${screenshotsHtml}

        <div class="detail-info-grid">
          <div class="detail-section">
            <h3>Uses</h3>
            <p>${esc(app.uses)}</p>
          </div>
          <div class="detail-section">
            <h3>Alternative to</h3>
            <div class="alt-name">${alternativeTargetsHtml || "<span>Open source software</span>"}</div>
            ${compareLinksHtml ? `<div class="detail-compare-links">${compareLinksHtml}</div>` : ""}
          </div>
          <div class="detail-section">
            <h3>Platforms</h3>
            <div class="platforms-row">${plates}${isWebOnly(app.platforms) ? '<span class="web-only-label">Runs in browser</span>' : ''}</div>
          </div>
        </div>

        ${comparisonHtml}
        ${installHtml}
        ${sysreqHtml}
        ${securityHtml}

        <div class="detail-stats-actions">
          <div class="detail-stats">
            <div class="detail-stat-card" data-stat="views"><span class="stat-number">${app.views || 0}</span><span class="stat-label">Views</span></div>
            <div class="detail-stat-card" data-stat="score"><span class="stat-number">${(app.likes || 0) - (app.dislikes || 0)}</span><span class="stat-label">Score</span></div>
            ${isWebOnly(app.platforms)
              ? `<div class="detail-stat-card" data-stat="opens"><span class="stat-number">${app.opens || 0}</span><span class="stat-label">Opens</span></div>`
              : `<div class="detail-stat-card" data-stat="downloads"><span class="stat-number">${app.downloads || 0}</span><span class="stat-label">Downloads</span></div>`}
            <div class="detail-stat-card" data-stat="rating"><span class="stat-number">${ratingData.count > 0 ? "★".repeat(Math.round(ratingData.avg)) + "☆".repeat(5 - Math.round(ratingData.avg)) : "☆☆☆☆☆"}</span><span class="stat-label">${ratingData.count > 0 ? ratingData.avg.toFixed(1) + " (" + ratingData.count + " reviews)" : "No ratings yet"}</span></div>
          </div>

          <div class="detail-actions-row">
            <div class="vote-buttons">
              <button class="vote-btn like-btn ${userVote === 'like' ? 'active' : ''}" data-app-id="${esc(appId)}" data-vote="like">
                ${iconImg("like")} <span class="vote-count" id="vote-score-${esc(appId)}">${(app.likes || 0) - (app.dislikes || 0)}</span>
              </button>
              <button class="vote-btn dislike-btn ${userVote === 'dislike' ? 'active' : ''}" data-app-id="${esc(appId)}" data-vote="dislike">
                ${iconImg("dislike")}
              </button>
            </div>
            <div class="detail-links">
              ${isWebOnly(app.platforms)
                ? `<a href="${esc(getAppPrimaryUrl(app))}" class="btn btn-primary btn-lg btn-open-app open-track-link" target="_blank" rel="noopener" data-app-id="${esc(appId)}" data-app-name="${esc(app.name)}">${iconImg("globe")} Open App</a>`
                : `<a href="${esc(app.download)}" class="btn btn-primary btn-lg download-track-link" target="_blank" rel="noopener" data-app-id="${esc(appId)}" data-app-name="${esc(app.name)}">${iconImg("download")} Download</a>`}
              ${hasWebPlatform(app.platforms) && !isWebOnly(app.platforms) && app.website
                ? `<a href="${esc(app.website)}" class="btn btn-secondary btn-lg btn-open-web" target="_blank" rel="noopener">${iconImg("globe")} Open Web App</a>`
                : ''}
              ${app.website && !isWebOnly(app.platforms) && !hasWebPlatform(app.platforms) ? `<a href="${esc(app.website)}" class="btn btn-secondary btn-lg" target="_blank" rel="noopener">${iconImg("globe")} Website</a>` : ""}
              <a href="${escUrl(app.source)}" class="btn btn-secondary btn-lg" target="_blank" rel="noopener" data-app-id="${esc(appId)}" data-app-name="${esc(app.name)}">&lt;/&gt; ${esc(sourceProviderLabel(app.source))}</a>
              ${app.docs ? `<a href="${esc(app.docs)}" class="btn btn-secondary btn-lg" target="_blank" rel="noopener">${iconImg("link")} Docs</a>` : ""}
            </div>
          </div>
        </div>

        ${app.youtube ? (() => {
          const videoId = extractYouTubeVideoId(app.youtube);
          return videoId ? `
        <div class="detail-section video-section">
          <h3>Video</h3>
          <div class="video-container" data-youtube-url="${esc(app.youtube)}" data-video-id="${esc(videoId)}">
            <iframe class="youtube-embed" 
              src="https://www.youtube.com/embed/${esc(videoId)}?rel=0&modestbranding=1&iv_load_policy=3" 
              title="${esc(app.name)} - YouTube video player"
              frameborder="0" 
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" 
              allowfullscreen>
            </iframe>
          </div>
          <div class="video-fallback" style="display:none; margin-top:8px;">
            <p style="color: var(--text-2); font-size: 13px; margin-bottom: 8px;">Video player unavailable. </p>
            <a href="${esc(app.youtube)}" class="btn btn-secondary btn-sm" target="_blank" rel="noopener">Watch on YouTube</a>
          </div>
        </div>` : `
        <div class="detail-section video-section">
          <h3>Video</h3>
          <div class="video-fallback" style="margin-top:0;">
            <p style="color: var(--text-2); font-size: 13px; margin-bottom: 8px;">Invalid video URL. </p>
            <a href="${esc(app.youtube)}" class="btn btn-secondary btn-sm" target="_blank" rel="noopener">Watch on YouTube</a>
          </div>
        </div>`;
        })() : ""}

        <div class="detail-secondary-actions">
            <button class="report-btn detail-report" data-app-id="${esc(appId)}" data-app-name="${esc(app.name)}">${iconImg("alert")} Report this app</button>
            <button class="btn btn-direct-edit" data-app-id="${esc(appId)}" data-app-name="${esc(app.name)}">${iconImg("edit")} Edit App</button>
          </div>

        <!-- Reviews Section -->
        <div class="detail-section reviews-section" id="reviews-section-${esc(appId)}">
          <div class="reviews-header">
            <h3>Reviews</h3>
            <div class="reviews-header-actions">
              ${currentUser ? `<button class="btn btn-primary btn-sm write-review-btn" id="write-review-btn-${esc(appId)}">${iconImg("edit")} Write a Review</button>` : `<p class="review-signin-hint">Sign in to write a review.</p>`}
            </div>
          </div>
          ${currentUser ? `
          <div class="review-form-wrapper" id="review-form-wrapper-${esc(appId)}" style="display:none;">
            <form class="review-form" id="review-form-${esc(appId)}">
              <div class="review-rating-input">
                <span class="review-star" data-star="1">★</span>
                <span class="review-star" data-star="2">★</span>
                <span class="review-star" data-star="3">★</span>
                <span class="review-star" data-star="4">★</span>
                <span class="review-star" data-star="5">★</span>
                <input type="hidden" id="review-rating-${esc(appId)}" value="5">
              </div>
              <input type="text" class="review-title-input" id="review-title-${esc(appId)}" placeholder="Review title (optional)" maxlength="120">
              <textarea class="review-text-input" id="review-text-${esc(appId)}" rows="2" placeholder="Share your experience with this app…" maxlength="2000" required></textarea>
              <div class="review-form-actions">
                <button type="submit" class="btn btn-primary btn-sm">Submit Review</button>
                <button type="button" class="btn btn-secondary btn-sm review-cancel-btn" id="review-cancel-${esc(appId)}">Cancel</button>
              </div>
              <div class="form-msg review-msg" role="alert"></div>
            </form>
          </div>
          <div class="review-submitted-msg" id="review-submitted-${esc(appId)}" style="display:none;">
            <span class="review-success-icon">${iconImg("verified")}</span> Your review has been submitted. Thank you!
          </div>` : ""}
          <div class="reviews-list reviews-preview" id="reviews-list-${esc(appId)}">
            <p class="er-loading">Loading reviews…</p>
          </div>
          <a class="btn btn-secondary btn-sm view-all-reviews-btn" href="/app/${esc(appId)}/reviews" id="view-all-reviews-${esc(appId)}" style="display:none;">View All Reviews →</a>
        </div>

        <div class="edit-requests-section" id="edit-requests-${esc(appId)}">
          <h3>Edit Requests</h3>
          <div class="er-contributors-wrap" id="er-contributors-${esc(appId)}" hidden></div>
          <div class="edit-requests-list" id="er-list-${esc(appId)}">
            <p class="er-loading">Loading edit requests…</p>
          </div>
          <a class="btn btn-secondary btn-sm view-all-er-btn" href="/app/${esc(appId)}/edit-requests" id="view-all-er-${esc(appId)}" style="display:none;">View All Edit Requests →</a>
        </div>

        <div class="version-history-section">
          <h3>Version History</h3>
          <div class="version-history-list" id="version-history-${esc(appId)}">
            <p class="er-loading">Loading history…</p>
          </div>
          <a class="btn btn-secondary btn-sm view-all-versions-btn" href="/app/${esc(appId)}/versions" id="view-all-versions-${esc(appId)}" style="display:none;">View All Versions →</a>
        </div>

        ${creatorHtml}
        ${claimHtml}
        ${badgeEmbedHtml}
        ${similarHtml}
      </div>
    </div>
  `;

  // Attach event listeners
  detailView.querySelectorAll(".vote-btn").forEach(btn => {
    btn.addEventListener("click", handleVoteClick);
  });

  // Track downloads (debounced to prevent duplicate clicks)
  detailView.querySelectorAll(".download-track-link").forEach(link => {
    let tracking = false;
    link.addEventListener("click", async () => {
      if (tracking) return;
      const trackKey = `download:${currentUser?.uid || getSessionId()}:${appId}`;
      if (!shouldRunClientTrackedEvent(trackKey, 30 * 1000)) return;
      tracking = true;
      const idx = apps.findIndex(a => a.id === appId);
      if (idx >= 0) apps[idx].downloads = (apps[idx].downloads || 0) + 1;
      const dlStat = detailView.querySelector('.detail-stat-card[data-stat="downloads"] .stat-number');
      if (dlStat) dlStat.textContent = (parseInt(dlStat.textContent) || 0) + 1;
      try {
        const newCount = await trackDownload(appId, currentUser?.uid);
        if (newCount != null) {
          if (idx >= 0) apps[idx].downloads = newCount;
          if (dlStat) dlStat.textContent = newCount;
        }
      } finally {
        setTimeout(() => { tracking = false; }, 2000);
      }
    });
  });

  // Track Open App clicks (fire-and-forget to not block navigation)
  detailView.querySelectorAll(".open-track-link").forEach(link => {
    let lastTracked = 0;
    link.addEventListener("click", () => {
      const now = Date.now();
      if (now - lastTracked < 30000) return; // debounce: 1 per 30s
      const trackKey = `open:${currentUser?.uid || getSessionId()}:${appId}`;
      if (!shouldRunClientTrackedEvent(trackKey, 60 * 60 * 1000)) return;
      lastTracked = now;
      // Optimistic UI update
      const openStat = detailView.querySelector('.detail-stat-card[data-stat="opens"] .stat-number');
      if (openStat) openStat.textContent = (parseInt(openStat.textContent) || 0) + 1;
      const idx = apps.findIndex(a => a.id === appId);
      if (idx >= 0) apps[idx].opens = (apps[idx].opens || 0) + 1;
      // Fire-and-forget: don't await, let navigation proceed
      trackOpen(appId, currentUser?.uid).then(newCount => {
        if (newCount != null) {
          if (idx >= 0) apps[idx].opens = newCount;
          if (openStat) openStat.textContent = newCount;
        }
      }).catch(() => {});
    });
  });

  detailView.querySelector(".detail-report")?.addEventListener("click", e => {
    const rb = e.currentTarget;
    openReportModal(rb.dataset.appId, rb.dataset.appName);
  });

  // Edit App button (opens edit request modal for everyone)
  detailView.querySelector(".btn-direct-edit")?.addEventListener("click", e => {
    const btn = e.currentTarget;
    openEditRequestModal(btn.dataset.appId, btn.dataset.appName, app);
  });

  // Bookmark button
  detailView.querySelector("#bookmark-btn")?.addEventListener("click", async e => {
    if (!currentUser) { showToast("Sign in to save apps"); return; }
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const saved = await toggleBookmark(currentUser.uid, appId);
      btn.classList.toggle("bookmarked", saved);
      btn.innerHTML = saved ? iconImg("star") : iconImg("bookmark");
      btn.title = saved ? "Remove bookmark" : "Save app";
      showToast(saved ? "App saved to your library!" : "Removed from library");
    } catch (err) { showToast("Failed to save"); }
    btn.disabled = false;
  });

  // Share dropdown
  const shareBtn = detailView.querySelector("#share-btn");
  const shareDropdown = detailView.querySelector("#share-dropdown");
  shareBtn?.addEventListener("click", e => {
    e.stopPropagation();
    shareDropdown.classList.toggle("open");
  });
  detailView.querySelector("[data-action='copy']")?.addEventListener("click", e => {
    navigator.clipboard.writeText(e.currentTarget.dataset.url);
    showToast("Link copied!");
    shareDropdown.classList.remove("open");
  });
  document.addEventListener("click", () => shareDropdown?.classList.remove("open"), { once: true });

  // Video embed error handling
  const videoContainer = detailView.querySelector(".video-container");
  if (videoContainer) {
    const iframe = videoContainer.querySelector(".youtube-embed");
    const fallback = videoContainer.closest(".video-section")?.querySelector(".video-fallback");
    
    if (iframe && fallback) {
      let iframeLoaded = false;
      
      iframe.addEventListener("load", () => { 
        iframeLoaded = true;
        // YouTube embeds are loaded, but may still have errors
        // Give it a moment to determine if it's an error screen
        setTimeout(() => {
          try {
            // Try to access iframe content to detect errors
            // This won't work due to CORS, but the attempt helps us know if access is blocked
            const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
            if (!iframeDoc) {
              // CORS blocked, likely a valid YouTube embed
            }
          } catch (e) {
            // Expected CORS error for valid YouTube embeds
          }
        }, 1000);
      });
      
      // If iframe doesn't load after 5 seconds, show fallback
      setTimeout(() => {
        if (!iframeLoaded) {
          videoContainer.style.display = "none";
          if (fallback) fallback.style.display = "block";
        }
      }, 5000);
      
      // Handle iframe errors
      iframe.addEventListener("error", () => {
        videoContainer.style.display = "none";
        if (fallback) fallback.style.display = "block";
      });
    }
  }

  // Screenshots lightbox
  const screenshotItems = detailView.querySelectorAll(".screenshot-item");
  screenshotItems.forEach(fig => {
    fig.addEventListener("click", () => {
      const imgs = Array.from(detailView.querySelectorAll(".screenshot-thumb"));
      const srcs = imgs.map(img => img.dataset.full);
      openScreenshotLightbox(srcs, parseInt(fig.dataset.index, 10));
    });
  });

  // Expandable description
  detailView.querySelector("#desc-toggle")?.addEventListener("click", () => {
    const content = detailView.querySelector("#full-desc-content");
    const btn = detailView.querySelector("#desc-toggle");
    content.classList.toggle("collapsed");
    btn.textContent = content.classList.contains("collapsed") ? "Show more ▼" : "Show less ▲";
  });

  // Copy install commands
  detailView.querySelectorAll(".copy-cmd-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.cmd);
      } catch (err) {
        const ta = document.createElement("textarea");
        ta.value = btn.dataset.cmd || "";
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      btn.classList.add("copied");
      setTimeout(() => btn.classList.remove("copied"), 1500);
      showToast("Command copied!");
    });
  });

  // Tag click handler
  detailView.querySelectorAll(".detail-tag").forEach(tag => {
    tag.addEventListener("click", e => {
      e.preventDefault();
      navigateTo(tag.getAttribute("href"));
    });
  });

  // Claim ownership button
  detailView.querySelector("#claim-ownership-btn")?.addEventListener("click", async e => {
    if (!currentUser) { showToast("Sign in to claim ownership"); return; }
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "Submitting…";
    try {
      await submitOwnershipClaim(appId, currentUser);
      showToast("Ownership claim submitted! The team will review it.");
      btn.textContent = "✓ Claim Submitted";
    } catch (err) {
      showToast(err.message || "Failed to submit claim");
      btn.disabled = false;
      btn.innerHTML = `${iconImg("account")} Claim App Ownership`;
    }
  });

  // Reviews — preview mode (top 3)
  loadAppReviewsPreview(appId);
  setupReviewForm(appId);

  // SPA navigation for View All Reviews
  const viewAllLink = document.getElementById(`view-all-reviews-${appId}`);
  if (viewAllLink) {
    viewAllLink.addEventListener("click", e => { e.preventDefault(); navigateTo(`/app/${appId}/reviews`); });
  }

  // SPA navigation for View All Edit Requests
  const viewAllERLink = document.getElementById(`view-all-er-${appId}`);
  if (viewAllERLink) {
    viewAllERLink.addEventListener("click", e => { e.preventDefault(); navigateTo(`/app/${appId}/edit-requests`); });
  }

  // SPA navigation for View All Versions
  const viewAllVersionsLink = document.getElementById(`view-all-versions-${appId}`);
  if (viewAllVersionsLink) {
    viewAllVersionsLink.addEventListener("click", e => { e.preventDefault(); navigateTo(`/app/${appId}/versions`); });
  }

  // Badge snippet interactivity
  const badgeSection = detailView.querySelector(".badge-embed-section");
  if (badgeSection) {
    let currentMetric = "rank";
    let currentTab = "md";

    const updateBadgeSnippet = () => {
      const liveImg = badgeSection.querySelector(".badge-live-img");
      const codeEl = badgeSection.querySelector(".badge-code-block code");
      const rankParam = (currentMetric === "rank" && rank) ? `&rank=${rank}` : "";
      const badgeImgUrl = `${BASE_URL}/badge/${encodeURIComponent(appId)}.svg?metric=${currentMetric}${rankParam}`;
      const appUrl = `${BASE_URL}/app/${encodeURIComponent(appId)}`;

      let badgeAlt = "OpenLib";
      if (currentMetric === "rank") {
        badgeAlt = rank ? `OpenLib: #${rank}` : "OpenLib";
      } else if (currentMetric === "verified") {
        badgeAlt = "OpenLib: Verified FOSS";
      } else if (currentMetric === "rating") {
        badgeAlt = ratingData.count > 0 ? `OpenLib: ${ratingData.avg.toFixed(1)} ★` : "OpenLib: Rating";
      }

      if (liveImg) {
        liveImg.src = `/badge/${encodeURIComponent(appId)}.svg?metric=${currentMetric}${rankParam}`;
      }

      if (codeEl) {
        if (currentTab === "md") {
          codeEl.textContent = `[![${badgeAlt}](${badgeImgUrl})](${appUrl})`;
        } else {
          codeEl.textContent = `<a href="${appUrl}"><img src="${badgeImgUrl}" alt="${esc(badgeAlt)}"></a>`;
        }
      }
    };

    badgeSection.querySelectorAll(".badge-metric-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        badgeSection.querySelectorAll(".badge-metric-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        currentMetric = btn.dataset.metric;
        updateBadgeSnippet();
      });
    });

    badgeSection.querySelectorAll(".badge-tab-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        badgeSection.querySelectorAll(".badge-tab-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        currentTab = btn.dataset.tab;
        updateBadgeSnippet();
      });
    });

    const copyBtn = badgeSection.querySelector(".copy-badge-btn");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        const codeEl = badgeSection.querySelector(".badge-code-block code");
        const textToCopy = codeEl ? codeEl.textContent : "";
        try {
          await navigator.clipboard.writeText(textToCopy);
        } catch {
          const ta = document.createElement("textarea");
          ta.value = textToCopy;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          document.body.removeChild(ta);
        }
        copyBtn.classList.add("copied");
        const origHtml = copyBtn.innerHTML;
        copyBtn.innerHTML = `${iconImg("verified")} Copied!`;
        showToast("Badge snippet copied to clipboard!");
        setTimeout(() => {
          copyBtn.classList.remove("copied");
          copyBtn.innerHTML = origHtml;
        }, 2000);
      });
    }
  }

  // Load edit requests and version history for this app
  loadEditRequestsForDetail(appId);
  loadVersionHistory(appId);
  } catch (err) {
    console.error("Error rendering app detail view:", err);
    detailView.innerHTML = `<div class="empty-state"><h3>Failed to load app</h3><p>${esc(err.message || 'An error occurred while loading this app.')}</p><p><a href="/">← Back to library</a></p></div>`;
  }
}

// ── Edit Request (PR-style) ──────────────────────────────────────────────────

// ── Similar Apps ─────────────────────────────────────────────────────────────
function getSimilarApps(app) {
  return apps
    .filter(a => a.id !== app.id && (
      a.category === app.category ||
      (app.subcategory && a.subcategory === app.subcategory) ||
      (app.tags || []).some(t => (a.tags || []).includes(t))
    ))
    .sort((a, b) => (b.likes || 0) - (a.likes || 0))
    .slice(0, 6);
}

// ── Previous Rank (for rank movement indicator) ──────────────────────────────
function getAppPreviousRank(appId) {
  // Simple heuristic: use score without most recent view changes
  return null; // Would need historical data; returns null for now
}

// ── Screenshot Lightbox ──────────────────────────────────────────────────────
function openScreenshotLightbox(srcs, startIndex) {
  let current = startIndex || 0;
  const total = srcs.length;

  const overlay = document.createElement("div");
  overlay.className = "lightbox-overlay";

  function render() {
    const prevDisabled = total <= 1 ? ' style="display:none"' : "";
    const nextDisabled = total <= 1 ? ' style="display:none"' : "";
    overlay.innerHTML = `
      <button class="lightbox-nav lightbox-prev"${prevDisabled} aria-label="Previous">‹</button>
      <div class="lightbox-content">
        <img src="${escUrl(srcs[current])}" alt="Screenshot ${current + 1} of ${total}" class="lightbox-img" draggable="false">
        <button class="lightbox-close" aria-label="Close">✕</button>
        ${total > 1 ? `<span class="lightbox-counter">${current + 1} / ${total}</span>` : ""}
      </div>
      <button class="lightbox-nav lightbox-next"${nextDisabled} aria-label="Next">›</button>
    `;
  }

  function navigate(dir) {
    current = (current + dir + total) % total;
    render();
  }

  overlay.addEventListener("click", e => {
    if (e.target === overlay) { overlay.remove(); document.removeEventListener("keydown", onKey); return; }
    if (e.target.closest(".lightbox-close")) { overlay.remove(); document.removeEventListener("keydown", onKey); return; }
    if (e.target.closest(".lightbox-prev")) { navigate(-1); return; }
    if (e.target.closest(".lightbox-next")) { navigate(1); return; }
  });

  function onKey(e) {
    if (e.key === "Escape") { overlay.remove(); document.removeEventListener("keydown", onKey); }
    else if (e.key === "ArrowLeft") navigate(-1);
    else if (e.key === "ArrowRight") navigate(1);
  }
  document.addEventListener("keydown", onKey);

  render();
  document.body.appendChild(overlay);
}

// ── Reviews ──────────────────────────────────────────────────────────────────
function renderReviewCard(r, showVoteState = false) {
  const stars = "★".repeat(r.rating) + "☆".repeat(5 - r.rating);
  const date = new Date(r.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const helpfulActive = r._userVote === "helpful" ? " review-vote-active" : "";
  const unhelpfulActive = r._userVote === "unhelpful" ? " review-vote-active" : "";
  return `
    <div class="review-card">
      <div class="review-card-header">
        <div class="review-author">
          ${r.authorPhoto ? `<img class="review-avatar" src="${escUrl(r.authorPhoto)}" alt="" referrerpolicy="no-referrer">` : `<div class="review-avatar-fallback">${esc((r.authorName || "U").charAt(0))}</div>`}
          <span class="review-author-name">${esc(r.authorName)}</span>
          <span class="review-date">${date}</span>
        </div>
        <span class="review-stars">${stars}</span>
      </div>
      ${r.title ? `<h4 class="review-title">${esc(r.title)}</h4>` : ""}
      <p class="review-text">${esc(r.text)}</p>
      <div class="review-actions">
        <button class="review-helpful-btn${helpfulActive}" data-review-id="${esc(r.id)}" data-vote-type="helpful">${iconImg("like")} Helpful (${r.helpful || 0})</button>
        <button class="review-helpful-btn${unhelpfulActive}" data-review-id="${esc(r.id)}" data-vote-type="unhelpful">${iconImg("dislike")} Not Helpful (${r.unhelpful || 0})</button>
        ${canModerateContent ? `<button class="review-remove-btn" data-review-id="${esc(r.id)}">${iconImg("alert")} Remove</button>` : ""}
      </div>
    </div>`;
}

function bindReviewVoteButtons(container, reloadFn) {
  container.querySelectorAll(".review-helpful-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!currentUser) { showToast("Sign in to rate reviews"); return; }
      btn.disabled = true;
      try {
        await toggleReviewVote(btn.dataset.reviewId, currentUser.uid, btn.dataset.voteType);
        await reloadFn();
      } catch (e) {
        showToast("Could not register vote");
      }
      btn.disabled = false;
    });
  });
  container.querySelectorAll(".review-remove-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const reason = await showInputModal("Reason for removing this review:");
      if (!reason) return;
      btn.disabled = true;
      try {
        await removeAppReview(btn.dataset.reviewId, currentUser.uid, reason);
        showToast("Review removed");
        await reloadFn();
      } catch (e) {
        showToast(e.message || "Could not remove review");
      } finally {
        btn.disabled = false;
      }
    });
  });
}

async function loadAppReviewsPreview(appId) {
  const container = document.getElementById(`reviews-list-${appId}`);
  const viewAllBtn = document.getElementById(`view-all-reviews-${appId}`);
  if (!container) return;
  try {
    const reviews = await getAppReviews(appId, "helpful");
    if (!reviews.length) {
      container.innerHTML = `<p class="er-empty">No reviews yet. Be the first to review!</p>`;
      if (viewAllBtn) viewAllBtn.style.display = "none";
      return;
    }
    // Load user votes for preview reviews
    const preview = reviews.slice(0, 3);
    if (currentUser) {
      await Promise.all(preview.map(async r => {
        r._userVote = await getUserReviewVote(r.id, currentUser.uid);
      }));
    }
    container.innerHTML = preview.map(r => renderReviewCard(r)).join("");
    bindReviewVoteButtons(container, () => loadAppReviewsPreview(appId));
    if (viewAllBtn) viewAllBtn.style.display = reviews.length > 3 ? "" : "none";
  } catch (e) {
    container.innerHTML = `<p class="er-empty">Could not load reviews.</p>`;
  }
}

async function loadAppReviews(appId, sortBy = "latest") {
  const container = document.getElementById(`reviews-list-full-${appId}`);
  if (!container) return;
  try {
    const reviews = await getAppReviews(appId, sortBy);
    if (!reviews.length) {
      container.innerHTML = `<p class="er-empty">No reviews yet. Be the first to review!</p>`;
      return;
    }
    if (currentUser) {
      await Promise.all(reviews.map(async r => {
        r._userVote = await getUserReviewVote(r.id, currentUser.uid);
      }));
    }
    container.innerHTML = reviews.map(r => renderReviewCard(r, true)).join("");
    bindReviewVoteButtons(container, () => loadAppReviews(appId, sortBy));
  } catch (e) {
    container.innerHTML = `<p class="er-empty">Could not load reviews.</p>`;
  }
}

function setupReviewForm(appId) {
  const form = document.getElementById(`review-form-${appId}`);
  const wrapper = document.getElementById(`review-form-wrapper-${appId}`);
  const writeBtn = document.getElementById(`write-review-btn-${appId}`);
  const cancelBtn = document.getElementById(`review-cancel-${appId}`);
  const submittedMsg = document.getElementById(`review-submitted-${appId}`);
  if (!form) return;

  // Check if user already reviewed this app
  if (currentUser) {
    getUserReviewForApp(appId, currentUser.uid).then(existing => {
      if (existing && writeBtn) {
        writeBtn.innerHTML = `${iconImg("verified")} Already Reviewed`;
        writeBtn.disabled = true;
        writeBtn.classList.add("review-already-done");
      }
    });
  }

  // Write a Review button toggle
  if (writeBtn) {
    writeBtn.addEventListener("click", () => {
      if (wrapper) wrapper.style.display = "";
      writeBtn.style.display = "none";
    });
  }
  if (cancelBtn) {
    cancelBtn.addEventListener("click", () => {
      if (wrapper) wrapper.style.display = "none";
      if (writeBtn) writeBtn.style.display = "";
    });
  }

  // Star rating
  const stars = form.querySelectorAll(".review-star");
  const ratingInput = document.getElementById(`review-rating-${appId}`);
  let selectedRating = 5;

  function updateStars(rating) {
    stars.forEach((s, i) => s.classList.toggle("selected", i < rating));
  }
  updateStars(5);

  stars.forEach(star => {
    star.addEventListener("click", () => {
      selectedRating = parseInt(star.dataset.star);
      ratingInput.value = selectedRating;
      updateStars(selectedRating);
    });
    star.addEventListener("mouseenter", () => updateStars(parseInt(star.dataset.star)));
    star.addEventListener("mouseleave", () => updateStars(selectedRating));
  });

  form.addEventListener("submit", async e => {
    e.preventDefault();
    const title = document.getElementById(`review-title-${appId}`).value.trim();
    const text = document.getElementById(`review-text-${appId}`).value.trim();
    const msg = form.querySelector(".review-msg");

    if (!text) { msg.textContent = "Please write a review."; msg.className = "form-msg review-msg error"; return; }

    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    btn.textContent = "Submitting…";
    try {
      await addAppReview(appId, { rating: selectedRating, title, text }, currentUser);
      // Hide form, show confirmation
      if (wrapper) wrapper.style.display = "none";
      if (submittedMsg) submittedMsg.style.display = "";
      if (writeBtn) { writeBtn.innerHTML = `${iconImg("verified")} Already Reviewed`; writeBtn.disabled = true; writeBtn.classList.add("review-already-done"); }
      // Reload preview
      loadAppReviewsPreview(appId);
    } catch (err) {
      msg.textContent = err.message;
      msg.className = "form-msg review-msg error";
      btn.disabled = false;
      btn.textContent = "Submit Review";
    }
  });
}

function openEditRequestModal(appId, appName, app, directEdit = false) {
  if (!currentUser) {
    showToast("Sign in to edit app");
    return;
  }
  const modal = document.getElementById("edit-request-modal");
  const form = document.getElementById("edit-request-form");
  form.reset();
  clearFormMsg(form);

  // Set app ID
  document.getElementById("er-app-id").value = appId;
  setupCategorySubcategorySelect("er-category", "er-subcategory", "— No change —", app.category || "");
  modal.querySelector(".modal-title").innerHTML = `${iconImg("edit", "ui-icon modal-title-icon")} Edit App — ${esc(appName)}`;

  // Pre-fill placeholders with current data
  document.getElementById("er-name").placeholder = app.name || "App name";
  document.getElementById("er-description").placeholder = app.description || "Description";
  document.getElementById("er-uses").placeholder = app.uses || "Uses";
  document.getElementById("er-alternative").placeholder = formatAlternativeTargets(app, "e.g. WhatsApp, Telegram");
  document.getElementById("er-logo").placeholder = app.logo || "Logo URL";
  document.getElementById("er-download").placeholder = app.download || "Download URL";
  document.getElementById("er-source").placeholder = app.source || "Source URL";
  document.getElementById("er-website").placeholder = app.website || "Website URL";
  document.getElementById("er-docs").placeholder = app.docs || "Docs URL";
  document.getElementById("er-youtube").placeholder = app.youtube || "YouTube URL";
  document.getElementById("er-version").placeholder = app.version || "Version";
  document.getElementById("er-filesize").placeholder = app.fileSize || "File size";
  document.getElementById("er-developer").placeholder = app.developer || "Developer";
  document.getElementById("er-developer-url").placeholder = app.developerUrl || "Developer URL";
  document.getElementById("er-full-description").placeholder = app.fullDescription || "Extended description";
  document.getElementById("er-features").placeholder = (app.features || []).join("\n") || "Features (one per line)";
  document.getElementById("er-tags").placeholder = (app.tags || []).join(", ") || "Tags";
  document.getElementById("er-screenshots").placeholder = "Paste additional screenshot URLs, one per line";
  document.getElementById("er-install-methods").placeholder = (app.installMethods || []).map(m => m.label + " | " + m.command).join("\n") || "Installation methods";
  document.getElementById("er-sysreq").placeholder = app.systemRequirements || "System requirements";
  document.getElementById("er-license").value = "";

  // Pre-check current platforms
  form.querySelectorAll("input[name='er-platforms']").forEach(cb => {
    cb.checked = (app.platforms || []).includes(cb.value);
  });

  // Web-only platform detection for edit request
  updateFormWebOnlyState("er", "er-platforms", { enforceRequired: false, defaultDownloadPlaceholder: "https://…", defaultWebsitePlaceholder: "https://…" });

  // Initialize screenshot uploader
  clearScreenshotUploader("er");
  prefillScreenshotUrls("er", app.screenshots || []);
  initScreenshotUploader("er");

  // Comparison editor
  const erCompContainer = document.getElementById("er-comparison-editor");
  const erCompInitBtn = document.getElementById("er-comp-init");
  if (erCompContainer) {
    erCompContainer.innerHTML = "";
    if (app.comparisonData?.columns?.length) {
      initComparisonEditor(erCompContainer, app.comparisonData);
      if (erCompInitBtn) erCompInitBtn.style.display = "none";
    } else {
      if (erCompInitBtn) {
        erCompInitBtn.style.display = "";
        erCompInitBtn.onclick = () => {
          const appName = app.name || "This App";
          const alt = getAlternativeTargets(app);
          initComparisonEditor(erCompContainer, manualComparisonSeed(appName, alt));
          erCompInitBtn.style.display = "none";
        };
      }
    }
  }

  // Show submitter info
  const submitterEl = document.getElementById("edit-request-submitter");
  submitterEl.innerHTML = `
    <div class="er-submitter-card">
      ${currentUser.photoURL
        ? `<img class="er-avatar" src="${escUrl(currentUser.photoURL)}" alt="" referrerpolicy="no-referrer">`
        : `<div class="er-avatar-fallback">${esc((currentUser.displayName || currentUser.email || "U").charAt(0))}</div>`}
      <div class="er-submitter-info">
        <span class="er-submitter-name">${esc(currentUser.displayName || "User")}</span>
        <span class="er-submitter-email">${esc(currentUser.email || "")}</span>
      </div>
      <span class="er-provider-badge">${esc(currentUser.providerData?.[0]?.providerId === "github.com" ? "GitHub" : "Google")}</span>
    </div>
  `;

  modal.classList.add("open");
  markFormClean(form);
}

async function handleEditRequestSubmit(e) {
  e.preventDefault();
  const form = e.target;
  const btn = form.querySelector(".btn-submit");

  const appId = document.getElementById("er-app-id").value;
  const reason = document.getElementById("er-reason").value.trim();
  const app = apps.find(a => a.id === appId);

  if (!reason) { showFormError(form, "Please explain why this edit is needed."); return; }
  if (reason.length < 5) { showFormError(form, "Reason must be at least 5 characters."); return; }

  // Gather only changed fields
  const changes = {};
  const fields = [
    { id: "er-name", key: "name" },
    { id: "er-description", key: "description" },
    { id: "er-uses", key: "uses" },
    { id: "er-alternative", key: "alternative" },
    { id: "er-logo", key: "logo" },
    { id: "er-download", key: "download" },
    { id: "er-source", key: "source" },
    { id: "er-category", key: "category" },
    { id: "er-website", key: "website" },
    { id: "er-docs", key: "docs" },
    { id: "er-youtube", key: "youtube" },
    { id: "er-version", key: "version" },
    { id: "er-license", key: "license" },
    { id: "er-filesize", key: "fileSize" },
    { id: "er-developer", key: "developer" },
    { id: "er-developer-url", key: "developerUrl" },
    { id: "er-full-description", key: "fullDescription" },
    { id: "er-sysreq", key: "systemRequirements" }
  ];

  fields.forEach(({ id, key }) => {
    const val = key === "alternative"
      ? normalizeAlternativeInput(document.getElementById(id).value)
      : document.getElementById(id).value.trim();
    if (val) changes[key] = val;
  });

  const erCategory = document.getElementById("er-category").value.trim();
  const erSubcategory = document.getElementById("er-subcategory").value.trim();
  if (erSubcategory) {
    changes.subcategory = erSubcategory;
  } else if (erCategory) {
    changes.subcategory = "";
  }

  // Validate logo URL if provided
  if (changes.logo && !isValidLogoURL(changes.logo)) {
    showFormError(form, "Logo URL must be a valid image link (.jpg, .jpeg, .png, .svg, or .webp).");
    return;
  }

  // Handle logo file upload for edit request
  const erLogoFile = document.getElementById("er-logo-file")?._selectedFile;
  if (erLogoFile) {
    btn.disabled = true;
    btn.textContent = "Uploading logo…";
    try {
      changes.logo = await uploadLogoToStorage(erLogoFile, appId);
    } catch (err) {
      showFormError(form, err.message || "Logo upload failed.");
      btn.disabled = false;
      btn.textContent = btn.getAttribute("data-original") || "Submit Edit Request";
      return;
    }
  }

  // Multi-line / parsed fields
  const erFeatures = document.getElementById("er-features").value.trim();
  if (erFeatures) changes.features = erFeatures.split("\n").map(f => f.trim()).filter(Boolean);

  const erTags = document.getElementById("er-tags").value.trim();
  if (erTags) changes.tags = erTags.split(",").map(t => t.trim().toLowerCase()).filter(Boolean);

  // Process screenshot uploads + URLs (processScreenshotUploads already reads the textarea)
  let screenshots = [];
  try {
    screenshots = await processScreenshotUploads("er", appId, msg => { btn.textContent = msg; });
  } catch (err) {
    showFormError(form, err.message || "Screenshot upload failed.");
    btn.disabled = false;
    btn.textContent = btn.getAttribute("data-original") || "Submit Edit Request";
    return;
  }
  const currentScreenshots = app?.screenshots || [];
  const screenshotsChanged = screenshots.length !== currentScreenshots.length ||
    screenshots.some((url, i) => url !== currentScreenshots[i]);
  if (screenshotsChanged) changes.screenshots = screenshots;

  const erInstall = document.getElementById("er-install-methods").value.trim();
  if (erInstall) changes.installMethods = erInstall.split("\n").map(line => {
    const parts = line.split("|").map(p => p.trim());
    return parts.length >= 2 ? { label: parts[0], command: parts[1] } : null;
  }).filter(Boolean);

  const platforms = [...form.querySelectorAll("input[name='er-platforms']:checked")].map(el => el.value);
  // Find the app to compare platforms
  const currentPlatforms = app?.platforms || [];
  const platformsChanged = platforms.length !== currentPlatforms.length ||
    platforms.some(p => !currentPlatforms.includes(p)) ||
    currentPlatforms.some(p => !platforms.includes(p));
  if (platformsChanged && platforms.length > 0) {
    changes.platforms = platforms;
  }

  // Platform-aware URL validation for edit requests
  const effectivePlatforms = (platformsChanged && platforms.length > 0) ? platforms : currentPlatforms;
  const erWebOnly = isWebOnly(effectivePlatforms);
  const erWebsite = document.getElementById("er-website").value.trim();
  const erDownload = document.getElementById("er-download").value.trim();
  if (erWebOnly && platformsChanged && !erWebsite && !app?.website) {
    showFormError(form, "Website URL is required when changing to web-only. This app has no existing website URL.");
    return;
  }
  if (!erWebOnly && platformsChanged && !erDownload && !app?.download) {
    showFormError(form, "Download URL is required for installable apps. This app has no existing download URL.");
    return;
  }

  // Comparison data — only include if actually changed from original
  const erCompEl = document.getElementById("er-comparison-editor");
  if (erCompEl && erCompEl.querySelector(".comp-editor")) {
    const compErr = validateComparisonEditor(erCompEl);
    if (compErr) { showFormError(form, compErr); return; }
    const compData = getComparisonData(erCompEl);
    const origComp = app?.comparisonData;
    let compChanged = false;
    if (compData && !origComp) {
      compChanged = true;
    } else if (compData && origComp) {
      const oCols = origComp.columns || [];
      const nCols = compData.columns || [];
      const oRows = origComp.rows || [];
      const nRows = compData.rows || [];
      if (oCols.length !== nCols.length || oRows.length !== nRows.length) {
        compChanged = true;
      } else if (oCols.some((c, i) => c !== nCols[i])) {
        compChanged = true;
      } else {
        for (let i = 0; i < oRows.length; i++) {
          if (oRows[i].feature !== nRows[i].feature) { compChanged = true; break; }
          const oVals = oRows[i].values || [];
          const nVals = nRows[i].values || [];
          if (oVals.length !== nVals.length) { compChanged = true; break; }
          for (let j = 0; j < oVals.length; j++) {
            if (oVals[j] !== nVals[j]) { compChanged = true; break; }
          }
          if (compChanged) break;
        }
      }
    }
    if (compChanged) changes.comparisonData = compData;
  }

  if (Object.keys(changes).length === 0) {
    showFormError(form, "No changes detected. Edit at least one field.");
    return;
  }

  changes.reason = reason;

  btn.disabled = true;
  btn.setAttribute("data-original", btn.textContent);
  btn.textContent = "Submitting…";

  try {
    await submitEditRequest(appId, changes, currentUser);
    markFormClean(form);
    showFormSuccess(form, "Edit request submitted! It will be reviewed by the team.");
    setTimeout(() => {
      closeModal("edit-request-modal");
      // Reload edit requests list
      loadEditRequestsForDetail(appId);
    }, 2000);
  } catch (err) {
    showFormError(form, err.message || "Failed to submit edit request.");
  } finally {
    btn.disabled = false;
    btn.textContent = btn.getAttribute("data-original") || "Submit Edit Request";
  }
}

// ── Verified / Team Badges ───────────────────────────────────────────────────
function verifiedBadge(record) {
  if (!record) return "";
  let badges = "";
  if (record.teamAccount) badges += `<span class="badge badge-team" title="Team Account">${iconImg("account")} Team</span>`;
  if (record.verified) badges += '<span class="badge badge-verified" title="Verified">✓ Verified</span>';
  return badges;
}

function roleBadge(role) {
  const labels = {
    "openlib-team": "OpenLib",
    "admin": "Admin",
    "maintainer": "Maintainer",
    "contributor": "Contributor"
  };
  if (!labels[role]) return '';
  const cls = ["admin", "openlib-team"].includes(role)
    ? "badge-admin"
    : role === "maintainer"
      ? "badge-maintainer"
      : role === "contributor"
        ? "badge-contributor"
        : "";
  return `<span class="badge badge-role ${cls}">${esc(labels[role] || role)}</span>`;
}

// ── Roles / Achievements Page ────────────────────────────────────────────────
const ROLE_PROGRESS_STEPS = ["user", "contributor", "maintainer", "openlib-team", "admin"];

function roleLabel(role) {
  const labels = {
    "user": "User",
    "contributor": "Contributor",
    "maintainer": "Maintainer",
    "openlib-team": "OpenLib Team",
    "admin": "Admin"
  };
  return labels[role] || role || "User";
}

function roleProgressIndex(role) {
  const index = ROLE_PROGRESS_STEPS.indexOf(role || "user");
  return index === -1 ? 0 : index;
}

function roleGlyph(role) {
  return {
    user: "U",
    contributor: "C",
    maintainer: "M",
    "openlib-team": "OL",
    admin: "A"
  }[role] || "U";
}

function renderRolesLadder(record, roles) {
  const currentRole = record?.role || "user";
  const currentIndex = Math.min(roleProgressIndex(currentRole), roles.length - 1);
  const progress = roles.length > 1 ? Math.round((currentIndex / (roles.length - 1)) * 100) : 0;

  return `
    <section class="roles-ladder-panel" style="--roles-progress:${progress}%">
      <div class="roles-ladder-track" aria-hidden="true"></div>
      <div class="roles-ladder-steps">
        ${roles.map((item, index) => {
          const unlocked = record ? roleProgressIndex(currentRole) >= index : index === 0;
          const current = record
            ? (item.role === currentRole || (currentRole === "admin" && item.role === "openlib-team"))
            : index === 0;
          return `
            <div class="roles-ladder-step ${unlocked ? "unlocked" : ""} ${current ? "current" : ""}">
              <span class="roles-ladder-dot">${esc(roleGlyph(item.role))}</span>
              <strong>${esc(item.title)}</strong>
              <small>${record ? (current ? "Current" : unlocked ? "Unlocked" : "Locked") : (index === 0 ? "Start here" : "Locked")}</small>
            </div>`;
        }).join("")}
      </div>
    </section>`;
}

function accountAgeDaysFromRecord(record) {
  if (!record?.createdAt) return 0;
  const created = new Date(record.createdAt).getTime();
  if (!Number.isFinite(created)) return 0;
  return Math.max(0, Math.floor((Date.now() - created) / 86400000));
}

function roleRequirementItem(done, label, detail = "") {
  return `
    <li class="${done ? "complete" : ""}">
      <span class="roles-check">${done ? "✓" : ""}</span>
      <span>
        <strong>${esc(label)}</strong>
        ${detail ? `<small>${esc(detail)}</small>` : ""}
      </span>
    </li>`;
}

function roleApplicationTitle(targetRole) {
  return targetRole === "openlib-team" ? "OpenLib Team" : "Maintainer";
}

function latestApplicationFor(applications, targetRole) {
  return applications.find(app => app.targetRole === targetRole) || null;
}

function canApplyForRole(record, targetRole, applications) {
  if (!record) return { allowed: false, label: "Sign in to apply" };
  const pending = applications.some(app => app.targetRole === targetRole && app.status === "pending");
  if (pending) return { allowed: false, label: "Pending review" };
  if (targetRole === "maintainer" && roleCanModerateContent(record.role)) {
    return { allowed: false, label: "Already unlocked" };
  }
  if (targetRole === "openlib-team" && roleCanManageSite(record.role)) {
    return { allowed: false, label: "Already on team" };
  }
  return { allowed: true, label: `Apply for ${roleApplicationTitle(targetRole)}` };
}

function renderRoleApplicationHistory(applications) {
  if (!applications.length) return `<p class="roles-empty">No role applications yet.</p>`;
  return `
    <div class="roles-application-list">
      ${applications.slice(0, 6).map(app => `
        <div class="roles-application-row">
          <span>${esc(roleApplicationTitle(app.targetRole))}</span>
          <span class="badge badge-role badge-status-${esc(app.status || "pending")}">${esc(app.status || "pending")}</span>
          <small>${app.createdAt ? esc(new Date(app.createdAt).toLocaleDateString()) : ""}</small>
        </div>
      `).join("")}
    </div>`;
}

function renderRolePathCard({ role, title, subtitle, powers, requirements, applyTarget, record, applications }) {
  const currentIndex = roleProgressIndex(record?.role || "user");
  const cardIndex = roleProgressIndex(role);
  const unlocked = currentIndex >= cardIndex;
  const current = record ? (record.role === role || (record.role === "admin" && role === "openlib-team")) : role === "user";
  const latestApplication = applyTarget ? latestApplicationFor(applications, applyTarget) : null;
  const applyState = applyTarget ? canApplyForRole(record, applyTarget, applications) : null;

  return `
    <article class="role-path-card role-card-${esc(role)} ${unlocked ? "unlocked" : ""} ${current ? "current" : ""}">
      <div class="role-path-head">
        <span class="role-card-mark">${esc(roleGlyph(role))}</span>
        <div>
          <div class="role-card-eyebrow">
            <span>Level ${cardIndex + 1}</span>
            <span class="role-card-state">${record ? (current ? "Current" : unlocked ? "Unlocked" : "Locked") : (role === "user" ? "Start" : "Locked")}</span>
          </div>
          <h3>${esc(title)} ${roleBadge(role)}</h3>
          <p>${esc(subtitle)}</p>
        </div>
      </div>
      <div class="role-path-body">
        <div>
          <h4>Unlocks</h4>
          <ul>${powers.map(item => `<li>${esc(item)}</li>`).join("")}</ul>
        </div>
        <div>
          <h4>Requirements</h4>
          <ul>${requirements.map(item => `<li>${esc(item)}</li>`).join("")}</ul>
        </div>
      </div>
      ${applyTarget ? `
        <div class="role-apply-box">
          ${latestApplication ? `<p class="role-apply-note">Latest application: <strong>${esc(latestApplication.status || "pending")}</strong>${latestApplication.reviewedAt ? ` on ${esc(new Date(latestApplication.reviewedAt).toLocaleDateString())}` : ""}</p>` : ""}
          <button class="btn ${applyState.allowed ? "btn-primary" : "btn-secondary"} role-apply-btn" data-target-role="${esc(applyTarget)}" ${applyState.allowed ? "" : "disabled"}>${esc(applyState.label)}</button>
        </div>
      ` : ""}
    </article>`;
}

async function showRolesPage() {
  switchView("roles-view");
  const rolesView = document.getElementById("roles-view");
  rolesView.style.display = "block";
  rolesView.innerHTML = `<div class="detail-loading">Loading roles…</div>`;

  const record = currentUser ? (userRecord || await getUserRecord(currentUser.uid)) : null;
  let applications = [];
  if (currentUser) {
    try {
      applications = await getUserRoleApplications(currentUser.uid);
    } catch (e) {
      console.warn("Could not load role applications:", e);
    }
  }

  const ageDays = accountAgeDaysFromRecord(record);
  const reputation = Number(record?.reputation?.score || 0);
  const approvedApps = Number(record?.approvedAppSubmissions || 0);
  const moderationActions = Number(record?.moderationActions || 0);
  const emailVerified = record?.emailVerified === true || currentUser?.emailVerified === true;
  const contributorHistoryMet = approvedApps >= 3 || ageDays >= 30;
  const maintainerReady = ageDays >= 90 && reputation >= 250 && approvedApps >= 10 && moderationActions === 0;

  const roleCards = [
    {
      role: "user",
      title: "User",
      subtitle: "Default account after signup.",
      powers: ["Submit apps", "Write reviews", "Edit your own submissions", "Bookmark and follow"],
      requirements: ["Create an account", "Use Google or GitHub SSO"]
    },
    {
      role: "contributor",
      title: "Contributor",
      subtitle: "Trusted community member, promoted automatically.",
      powers: ["Contributor badge", "Higher trust in community activity", "Clear path toward maintainer review"],
      requirements: ["Email verified", "Account age 14+ days", "Reputation 50+", "3 approved apps or account age 30+ days", "No moderation actions"]
    },
    {
      role: "maintainer",
      title: "Maintainer",
      subtitle: "Content moderator focused on app quality.",
      powers: ["Edit app metadata", "Approve or reject submissions", "Moderate reviews", "Lock or restrict spammed app pages"],
      requirements: ["Account age 90+ days", "Reputation 250+", "10 approved apps", "Manual admin approval"],
      applyTarget: "maintainer"
    },
    {
      role: "openlib-team",
      title: "OpenLib Team",
      subtitle: "Staff member trusted with broader platform operations.",
      powers: ["Site settings", "Team profile management", "Staff-level moderation tools", "Official OpenLib attribution"],
      requirements: ["Manual admin approval", "Strong content moderation history", "Clear platform stewardship need"],
      applyTarget: "openlib-team"
    }
  ];

  rolesView.innerHTML = `
    <div class="roles-page ${record ? "signed-in" : "signed-out"}">
      <section class="roles-hero">
        <div class="roles-hero-copy">
          <div class="roles-hero-top">
            <a href="/" class="back-link">← Back to library</a>
            <span class="roles-kicker">Trust path</span>
          </div>
          <div class="roles-hero-main">
            <h1>Earn trust. Unlock stewardship.</h1>
            <p>OpenLib roles are a progression from regular community use to content moderation and official team work. Contributor is automatic; Maintainer and OpenLib Team stay human-approved.</p>
            <div class="roles-hero-actions">
              ${record
                ? `<a href="/profile" class="btn btn-secondary roles-profile-link">${iconImg("account")} View profile</a>`
                : `<button class="btn btn-primary" id="roles-signin-btn">${iconImg("account")} Sign in to start</button>`}
              <a href="/team" class="btn btn-secondary roles-team-link">${iconImg("protect")} Meet the team</a>
            </div>
          </div>
        </div>
        <aside class="roles-current-panel">
          <span class="roles-panel-label">Your status</span>
          <h2>${record ? `${esc(roleLabel(record.role || "user"))} ${roleBadge(record.role || "user")}` : "Signed out"}</h2>
          <p>${record ? `Signed in as ${esc(record.displayName || record.email || "OpenLib user")}` : "Sign in to track achievements, see readiness checks, and apply for trusted roles."}</p>
          <div class="roles-stats-grid">
            <div><strong>${record ? ageDays : 4}</strong><span>${record ? "Account days" : "Role levels"}</span></div>
            <div><strong>${record ? reputation : "Auto"}</strong><span>${record ? "Reputation" : "Contributor"}</span></div>
            <div><strong>${record ? approvedApps : "2"}</strong><span>${record ? "Approved apps" : "Apply paths"}</span></div>
            <div><strong>${record ? moderationActions : "0"}</strong><span>${record ? "Moderation actions" : "Auto staff roles"}</span></div>
          </div>
        </aside>
      </section>

      ${renderRolesLadder(record, roleCards)}

      ${record ? `
        <section class="roles-progress-panel">
          <div>
            <h2>Contributor Progress</h2>
            <ul class="roles-checklist">
              ${roleRequirementItem(emailVerified, "Email verified", emailVerified ? "Verified" : "Required before app submissions and promotion")}
              ${roleRequirementItem(ageDays >= 14, "Account age >= 14 days", `${ageDays}/14 days`)}
              ${roleRequirementItem(reputation >= 50, "Reputation >= 50", `${reputation}/50 points`)}
              ${roleRequirementItem(contributorHistoryMet, "Approved apps or account history", `${approvedApps}/3 approved apps or ${ageDays}/30 days`)}
              ${roleRequirementItem(moderationActions === 0, "No moderation actions", `${moderationActions} recorded`)}
            </ul>
          </div>
          <div>
            <h2>Maintainer Readiness</h2>
            <ul class="roles-checklist">
              ${roleRequirementItem(ageDays >= 90, "Account age >= 90 days", `${ageDays}/90 days`)}
              ${roleRequirementItem(reputation >= 250, "Reputation >= 250", `${reputation}/250 points`)}
              ${roleRequirementItem(approvedApps >= 10, "10 approved apps", `${approvedApps}/10 apps`)}
              ${roleRequirementItem(moderationActions === 0, "Clean moderation history", `${moderationActions} actions`)}
              ${roleRequirementItem(maintainerReady, "Ready for manual review", maintainerReady ? "Strong candidate" : "Keep building your record")}
            </ul>
          </div>
        </section>
      ` : ""}

      <section class="roles-path-grid">
        ${roleCards.map(card => renderRolePathCard({ ...card, record, applications })).join("")}
      </section>

      ${record ? `
        <section class="roles-applications-panel">
          <h2>Your Applications</h2>
          ${renderRoleApplicationHistory(applications)}
        </section>
      ` : ""}
    </div>
  `;

  rolesView.querySelector("#roles-signin-btn")?.addEventListener("click", () => {
    document.getElementById("auth-trigger")?.click();
  });
  rolesView.querySelectorAll(".roles-profile-link, .roles-team-link").forEach(link => {
    link.addEventListener("click", e => {
      e.preventDefault();
      navigateTo(link.getAttribute("href"));
    });
  });

  rolesView.querySelectorAll(".role-apply-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!currentUser) {
        document.getElementById("auth-trigger")?.click();
        return;
      }
      const targetRole = btn.dataset.targetRole;
      const message = await showInputModal(`Apply for ${roleApplicationTitle(targetRole)}`, "Tell admins why you are ready for this role…");
      if (!message) return;
      btn.disabled = true;
      const original = btn.textContent;
      btn.textContent = "Submitting…";
      try {
        await submitRoleApplication(currentUser.uid, targetRole, message);
        showToast("Application submitted");
        await showRolesPage();
      } catch (err) {
        showToast(err.message || "Could not submit application");
        btn.disabled = false;
        btn.textContent = original;
      }
    });
  });
}

// ── Trending Apps ────────────────────────────────────────────────────────────
function getTrendingApps(period = "week") {
  const now = Date.now();
  const cutoffs = { today: 86400000, week: 7 * 86400000, month: 30 * 86400000 };
  const cutoff = cutoffs[period] || cutoffs.week;

  return [...apps]
    .map(app => {
      const age = app.createdAt ? (now - new Date(app.createdAt).getTime()) : Infinity;
      const freshness = Math.max(0, 1 - (age / (30 * 86400000))); // 0-1 over 30 days
      const isRecent = age < cutoff;

      // Engagement velocity: weight recent activity higher
      const engagement = ((app.likes || 0) * 3) + ((app.views || 0) * 0.05) + ((app.opens || 0) * 2) + ((app.downloads || 0) * 2);

      // For time-filtered periods, heavily favor recently created/active apps
      const recencyMultiplier = isRecent ? 2.5 : 0.3;

      // Velocity bonus: ratio of engagement to age (in days) - rewards fast growth
      const ageDays = Math.max(1, age / 86400000);
      const velocity = engagement / ageDays;

      return { ...app, _trendScore: (engagement * recencyMultiplier) + (freshness * 20) + (velocity * 5) };
    })
    .filter(app => app._trendScore > 0)
    .sort((a, b) => b._trendScore - a._trendScore);
}

function showTrending(period = "week") {
  switchView("trending-view");
  const view = document.getElementById("trending-view");
  view.style.display = "block";

  const renderList = (p) => {
    const trending = getTrendingApps(p);
    const listEl = view.querySelector(".rankings-list");
    if (!listEl) return;
    listEl.innerHTML = trending.slice(0, 50).map((app, i) => {
      const logoHtml = app.logo
        ? `<img class="rank-logo" src="${escUrl(app.logo)}" alt="" data-fallback-char="${esc(app.name.charAt(0))}">`
        : `<div class="rank-logo-fallback">${esc(app.name.charAt(0))}</div>`;
      return `
        <a href="/app/${esc(app.id)}" class="ranking-item ${i < 3 ? 'top-' + (i+1) : ''}">
          <span class="ranking-pos">${i + 1}</span>
          ${logoHtml}
          <div class="ranking-info">
            <span class="ranking-name">${esc(app.name)}</span>
            <span class="ranking-cat">${esc(categoryDisplayText(app))}</span>
          </div>
          <div class="ranking-metrics">
            <span title="Score">${iconImg("like")} ${(app.likes || 0) - (app.dislikes || 0)}</span>
            <span title="Views">${iconImg("time")} ${app.views || 0}</span>
            ${isWebOnly(app.platforms) ? `<span title="Opens">${iconImg("globe")} ${app.opens || 0}</span>` : `<span title="Downloads">${iconImg("download")} ${app.downloads || 0}</span>`}
          </div>
        </a>`;
    }).join("") || '<div class="empty-state"><h3>No trending apps for this period</h3></div>';
  };

  const periodLabels = { today: "Today", week: "This Week", month: "This Month" };
  view.innerHTML = `
    <div class="rankings-page">
      <a href="/" class="back-link">← Back to library</a>
      <h1 class="rankings-title">${iconImg("time", "ui-icon title-icon")} Trending Apps</h1>
      <p class="rankings-subtitle">Most active apps based on views, likes, and usage</p>
      <div class="trending-filters">
        ${["today", "week", "month"].map(p => `<button class="trending-filter-btn${p === period ? " active" : ""}" data-period="${p}">${periodLabels[p]}</button>`).join("")}
      </div>
      <div class="rankings-list"></div>
    </div>
  `;

  renderList(period);

  view.querySelectorAll(".trending-filter-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      view.querySelectorAll(".trending-filter-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      renderList(btn.dataset.period);
    });
  });
}

// ── Profile View ─────────────────────────────────────────────────────────────
async function showProfile(uid) {
  switchView("profile-view");
  const profileView = document.getElementById("profile-view");
  profileView.style.display = "block";
  profileView.innerHTML = `<div class="detail-loading">Loading profile…</div>`;

  const isOwnProfile = !uid || uid === currentUser?.uid;
  const targetUid = uid || currentUser?.uid;
  if (!targetUid) {
    profileView.innerHTML = `<div class="empty-state"><h3>Sign in to view your profile</h3><a href="/">← Back</a></div>`;
    return;
  }

  const record = isOwnProfile ? (userRecord || await getUserRecord(targetUid)) : await getUserRecord(targetUid);
  if (!record) {
    profileView.innerHTML = `<div class="empty-state"><h3>Profile not found</h3><a href="/">← Back</a></div>`;
    return;
  }
  autoUpdatePageMeta(location.pathname, { user: record });

  const orgs = await getUserOrganizations(targetUid);
  const userApps = await getAppsByOwner(targetUid);
  const editReqs = await getUserEditRequests(targetUid);
  const userSubs = isOwnProfile ? await getUserSubmissions(targetUid) : [];
  const bookmarkedIds = isOwnProfile && currentUser ? await getUserBookmarks(currentUser.uid) : [];
  const bookmarkedApps = bookmarkedIds.length ? apps.filter(a => bookmarkedIds.includes(a.id)) : [];
  const linkedAuthProviders = isOwnProfile
    ? [...new Set([...(record.linkedProviders || []), ...getLinkedProviders()])]
    : (record.linkedProviders || (record.provider ? [record.provider] : []));
  const linkedAuthProviderSet = new Set(linkedAuthProviders);
  const preferredCategories = record.preferences?.categories || [];
  const profileCategories = [
    ...APP_CATEGORIES,
    ...preferredCategories.filter(category => category && !APP_CATEGORIES.includes(category))
  ];

  // Follow state
  const followersCount = record.followersCount || 0;
  const followingCount = record.followingCount || 0;
  let currentlyFollowing = false;
  if (!isOwnProfile && currentUser) {
    currentlyFollowing = await isFollowing(currentUser.uid, targetUid);
  }

  const avatarHtml = record.photoURL
    ? `<img class="profile-avatar" src="${escUrl(record.photoURL)}" alt="" referrerpolicy="no-referrer">`
    : `<div class="profile-avatar-fallback">${esc((record.displayName || "U").charAt(0))}</div>`;

  profileView.innerHTML = `
    <div class="profile-page">
      <a href="/" class="back-link">← Back to library</a>
      <div class="profile-header">
        ${avatarHtml}
        <div class="profile-header-text">
          <h1 class="profile-name">${esc(record.displayName)} ${verifiedBadge(record)} ${roleBadge(record.role)}</h1>
          <p class="profile-email">${esc(record.email)}</p>
          ${record.bio ? `<p class="profile-bio">${esc(record.bio)}</p>` : ""}
          ${record.website ? `<a href="${esc(record.website)}" class="profile-website" target="_blank" rel="noopener">${esc(record.website)}</a>` : ""}
          <p class="profile-joined">Joined ${new Date(record.createdAt).toLocaleDateString("en-US", { month: "long", year: "numeric" })}</p>
          <div class="profile-follow-info">
            <span class="follow-count"><strong id="followers-count">${followersCount}</strong> Followers</span>
            <span class="follow-count"><strong id="following-count">${followingCount}</strong> Following</span>
          </div>
          ${!isOwnProfile && currentUser ? `
            <button class="btn btn-follow ${currentlyFollowing ? 'following' : ''}" id="follow-btn" data-uid="${esc(targetUid)}">
              ${currentlyFollowing ? '✓ Following' : '+ Follow'}
            </button>
          ` : ""}
          ${!isOwnProfile && !currentUser ? `<button class="btn btn-follow" id="follow-btn-guest">+ Follow</button>` : ""}
        </div>
      </div>

      <div class="profile-stats">
        <div class="profile-stat"><span class="stat-number">${record.activity?.appsSubmitted || 0}</span><span class="stat-label">Apps Submitted</span></div>
        <div class="profile-stat"><span class="stat-number">${record.approvedAppSubmissions || 0}</span><span class="stat-label">Apps Approved</span></div>
        <div class="profile-stat"><span class="stat-number">${record.reputation?.score || 0}</span><span class="stat-label">Reputation</span></div>
        <div class="profile-stat"><span class="stat-number">${record.activity?.editsProposed || 0}</span><span class="stat-label">Edits Proposed</span></div>
        <div class="profile-stat"><span class="stat-number">${record.activity?.reviewsDone || 0}</span><span class="stat-label">Reviews</span></div>
      </div>

      ${isOwnProfile && roleCanModerateContent(record.role) ? `
        <div class="profile-team-actions">
          <a href="/verify" class="btn btn-primary btn-verify-submissions" id="verify-submissions-btn">${iconImg("protect")} Review App Submissions</a>
        </div>
      ` : ""}

      ${isOwnProfile ? `
        <div class="profile-section profile-auth-section">
          <h3>Sign-in Methods</h3>
          <p class="profile-auth-help">Use either connected provider to sign in to this same OpenLib account.</p>
          <div class="profile-list">
            ${AUTH_PROVIDER_IDS.map(providerId => {
              const linked = linkedAuthProviderSet.has(providerId);
              const disabledProvider = providerId === "github.com" && !isGitHubAuthEnabled();
              return `
                <div class="profile-list-item profile-auth-method">
                  <span class="org-icon">${iconImg(providerId === "github.com" ? "link" : "account", "ui-icon title-icon")}</span>
                  <div class="profile-list-info">
                    <span class="profile-list-name">${esc(authProviderName(providerId))}</span>
                    <span class="profile-list-meta">${linked ? "Connected" : disabledProvider ? "Temporarily disabled" : "Not connected yet"}</span>
                  </div>
                  ${linked
                    ? `<span class="profile-list-role">Connected</span>`
                    : disabledProvider
                      ? `<span class="profile-list-role">Disabled</span>`
                      : `<button type="button" class="btn btn-secondary btn-sm profile-link-provider-btn" data-provider="${esc(providerId)}">Connect</button>`}
                </div>`;
            }).join("")}
          </div>
        </div>

      ` : ""}

      ${isOwnProfile ? `
        <div class="profile-edit-section">
          <h3>Edit Profile</h3>
          <form id="profile-edit-form" class="profile-form">
            <div class="form-group"><label for="profile-bio">Bio</label><textarea id="profile-bio" rows="2" maxlength="200" placeholder="A short bio…">${esc(record.bio || "")}</textarea></div>
            <div class="form-group"><label for="profile-website">Website</label><input type="url" id="profile-website" placeholder="https://…" value="${esc(record.website || "")}"></div>
            <div class="form-group">
              <label>Preferred Categories</label>
              <div class="checkbox-group">
                ${profileCategories.map(c =>
                  `<label class="checkbox-label"><input type="checkbox" name="pref-cat" value="${esc(c)}" ${preferredCategories.includes(c) ? "checked" : ""}> ${esc(APP_CATEGORIES.includes(c) ? c : `${c} (legacy)`)}</label>`
                ).join("")}
              </div>
            </div>
            <div class="form-group">
              <label>Preferred Platforms</label>
              <div class="checkbox-group">
                ${["Linux","Windows","macOS","Android","iOS","Web"].map(p =>
                  `<label class="checkbox-label"><input type="checkbox" name="pref-plat" value="${p}" ${(record.preferences?.platforms || []).includes(p) ? "checked" : ""}> ${p}</label>`
                ).join("")}
              </div>
            </div>
            <div class="form-msg" role="alert"></div>
            <button type="submit" class="btn btn-primary">Save Profile</button>
          </form>
        </div>
      ` : ""}

      <div class="profile-section">
        <h3>Organizations (${orgs.length})</h3>
        ${isOwnProfile ? `<button class="btn btn-secondary btn-sm" id="create-org-btn">+ Create Organization</button>` : ""}
        <div class="profile-list">
          ${orgs.length ? orgs.map(org => `
            <a href="/org/${esc(org.id)}" class="profile-list-item">
              <span class="org-icon">${iconImg("account", "ui-icon title-icon")}</span>
              <div class="profile-list-info">
                <span class="profile-list-name">${esc(org.name)} ${org.verified ? '<span class="badge badge-verified">✓</span>' : ""}</span>
                <span class="profile-list-meta">${org.members?.length || 0} members · ${org.apps?.length || 0} apps</span>
              </div>
              <span class="profile-list-role">${esc(org.members?.find(m => m.uid === targetUid)?.role || "member")}</span>
            </a>
          `).join("") : `<p class="profile-empty">No organizations yet.</p>`}
        </div>
      </div>

      <div class="profile-section">
        <h3>Apps (${userApps.length})</h3>
        <div class="profile-list" id="profile-apps-list">
          ${userApps.length ? userApps.slice(0, 10).map(app => `
            <a href="/app/${esc(app.id)}" class="profile-list-item">
              <span class="org-icon">${iconImg("verified", "ui-icon title-icon")}</span>
              <div class="profile-list-info">
                <span class="profile-list-name">${esc(app.name)}</span>
                <span class="profile-list-meta">${esc(categoryDisplayText(app))} · ${app.views || 0} views</span>
              </div>
            </a>
          `).join("") : `<p class="profile-empty">No apps yet.</p>`}
        </div>
        ${userApps.length > 10 ? `
          <div class="profile-apps-expand-wrap" style="margin-top: 10px;">
            <button type="button" class="btn btn-secondary btn-sm" id="profile-toggle-apps-btn">
              Show all ${userApps.length} apps
            </button>
          </div>
        ` : ""}
      </div>

      <div class="profile-section">
        <h3>Edit Requests (${editReqs.length})</h3>
        <div class="profile-list">
          ${editReqs.length ? editReqs.slice(0, 10).map(er => {
            const statusIcon = statusIconFor(er.status);
            return `
              <div class="profile-list-item">
                <span class="org-icon">${statusIcon}</span>
                <div class="profile-list-info">
                  <span class="profile-list-name">${esc(er.appId)} — ${esc(er.changes?.reason || "Edit")}</span>
                  <span class="profile-list-meta">${esc(er.status)} · ${new Date(er.createdAt).toLocaleDateString()}</span>
                </div>
              </div>`;
          }).join("") : `<p class="profile-empty">No edit requests yet.</p>`}
        </div>
      </div>

      ${isOwnProfile ? `
      <div class="profile-section">
        <h3>Saved Apps (${bookmarkedApps.length})</h3>
        <div class="profile-list">
          ${bookmarkedApps.length ? bookmarkedApps.map(app => `
            <a href="/app/${esc(app.id)}" class="profile-list-item">
              <span class="org-icon">★</span>
              <div class="profile-list-info">
                <span class="profile-list-name">${esc(app.name)}</span>
                <span class="profile-list-meta">${esc(categoryDisplayText(app))} · ${iconImg("like")} ${app.likes || 0}</span>
              </div>
            </a>
          `).join("") : `<p class="profile-empty">No saved apps yet. Bookmark apps to find them here.</p>`}
        </div>
      </div>
      ` : ""}

      ${isOwnProfile && userSubs.length ? `
      <div class="profile-section">
        <h3>My Submissions (${userSubs.length})</h3>
        <div class="profile-list">
          ${userSubs.map(sub => {
            const statusIcon = statusIconFor(sub.status);
            const statusLabel = sub.status === "changes_requested" ? "Changes Requested" : sub.status.charAt(0).toUpperCase() + sub.status.slice(1);
            return `
              <div class="profile-list-item submission-item" data-sub-id="${esc(sub.id)}">
                <span class="org-icon">${statusIcon}</span>
                <div class="profile-list-info">
                  <span class="profile-list-name">${esc(sub.name)}</span>
                  <span class="profile-list-meta">${esc(statusLabel)} · ${esc(categoryDisplayText(sub))} · ${new Date(sub.createdAt || sub.timestamp).toLocaleDateString()}</span>
                  ${sub.status === "changes_requested" && sub.changesComment ? `<span class="profile-list-feedback">${iconImg("edit")} "${esc(sub.changesComment)}"</span>` : ""}
                  ${sub.status === "rejected" && sub.rejectReason ? `<span class="profile-list-feedback">${iconImg("alert")} "${esc(sub.rejectReason)}"</span>` : ""}
                </div>
                ${sub.status === "changes_requested" ? `<button class="btn btn-sm btn-primary sub-edit-btn" data-sub-id="${esc(sub.id)}">Edit & Resubmit</button>` : ""}
              </div>`;
          }).join("")}
        </div>
      </div>
      ` : isOwnProfile ? `
      <div class="profile-section">
        <h3>My Submissions (0)</h3>
        <p class="profile-empty">No submissions yet. <a href="/" class="link">Submit an app</a> to get started!</p>
      </div>
      ` : ""}
    </div>
  `;

  // Attach handlers
  if (isOwnProfile) {
    document.getElementById("profile-edit-form")?.addEventListener("submit", async e => {
      e.preventDefault();
      const form = e.target;
      const bio = document.getElementById("profile-bio").value.trim();
      const website = document.getElementById("profile-website").value.trim();
      const categories = [...form.querySelectorAll("input[name='pref-cat']:checked")].map(el => el.value);
      const platforms = [...form.querySelectorAll("input[name='pref-plat']:checked")].map(el => el.value);

      try {
        await updateUserProfile(currentUser.uid, { bio, website, preferences: { categories, platforms } });
        userRecord = await getUserRecord(currentUser.uid);
        showFormSuccess(form, "Profile updated!");
      } catch (err) {
        showFormError(form, err.message);
      }
    });

    document.getElementById("create-org-btn")?.addEventListener("click", () => {
      const form = document.getElementById("create-org-form");
      form?.reset();
      if (form) clearFormMsg(form);
      document.getElementById("create-org-modal")?.classList.add("open");
      markFormClean(form);
    });

    profileView.querySelectorAll(".profile-link-provider-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const providerId = btn.dataset.provider;
        btn.disabled = true;
        const originalText = btn.textContent;
        btn.textContent = "Connecting...";
        try {
          const linkedUser = await linkProviderToCurrentUser(providerId);
          if (linkedUser) {
            await updateAuthUI(linkedUser);
            await showProfile(null);
            showToast(`${authProviderName(providerId)} connected to your account`);
          } else {
            showToast(`Finish connecting ${authProviderName(providerId)} in the provider window`);
          }
        } catch (err) {
          if (err.code === "auth/popup-closed-by-user" || err.code === "auth/cancelled-popup-request") return;
          showToast(err.message || `Could not connect ${authProviderName(providerId)}`);
        } finally {
          btn.disabled = false;
          btn.textContent = originalText;
        }
      });
    });

    // Edit & Resubmit handlers
    profileView.querySelectorAll(".sub-edit-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const subId = btn.dataset.subId;
        const sub = userSubs.find(s => s.id === subId);
        if (!sub) return;
        openResubmitModal(sub);
      });
    });
  }

  // Follow button handler
  document.getElementById("follow-btn")?.addEventListener("click", async e => {
    const btn = e.currentTarget;
    const followeeUid = btn.dataset.uid;
    btn.disabled = true;
    try {
      if (btn.classList.contains("following")) {
        await unfollowUser(currentUser.uid, followeeUid);
        btn.classList.remove("following");
        btn.textContent = "+ Follow";
        const el = document.getElementById("followers-count");
        if (el) el.textContent = Math.max(0, parseInt(el.textContent) - 1);
      } else {
        await followUser(currentUser.uid, followeeUid);
        btn.classList.add("following");
        btn.textContent = "✓ Following";
        const el = document.getElementById("followers-count");
        if (el) el.textContent = parseInt(el.textContent) + 1;
      }
    } catch (err) {
      showToast(err.message || "Follow action failed");
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("follow-btn-guest")?.addEventListener("click", () => {
    showToast("Sign in to follow users");
  });

  const toggleAppsBtn = profileView.querySelector("#profile-toggle-apps-btn");
  if (toggleAppsBtn) {
    let appsExpanded = false;
    toggleAppsBtn.addEventListener("click", () => {
      appsExpanded = !appsExpanded;
      const appsList = profileView.querySelector("#profile-apps-list");
      if (appsList) {
        const appsToShow = appsExpanded ? userApps : userApps.slice(0, 10);
        appsList.innerHTML = appsToShow.map(app => `
          <a href="/app/${esc(app.id)}" class="profile-list-item">
            <span class="org-icon">${iconImg("verified", "ui-icon title-icon")}</span>
            <div class="profile-list-info">
              <span class="profile-list-name">${esc(app.name)}</span>
              <span class="profile-list-meta">${esc(categoryDisplayText(app))} · ${app.views || 0} views</span>
            </div>
          </a>
        `).join("");
      }
      toggleAppsBtn.textContent = appsExpanded ? "Show fewer apps" : `Show all ${userApps.length} apps`;
    });
  }
}

// ── Organization View ────────────────────────────────────────────────────────
async function showOrgView(orgId) {
  switchView("org-view");
  const orgView = document.getElementById("org-view");
  orgView.style.display = "block";
  orgView.innerHTML = `<div class="detail-loading">Loading organization…</div>`;

  const org = await getOrganization(orgId);
  if (!org) {
    orgView.innerHTML = `<div class="empty-state"><h3>Organization not found</h3><a href="/">← Back</a></div>`;
    return;
  }
  autoUpdatePageMeta(location.pathname, { org });

  const orgApps = await getAppsByOwner(orgId);
  const isOwner = currentUser && org.ownerId === currentUser.uid;
  const isMember = currentUser && org.members?.some(m => m.uid === currentUser.uid);
  const memberRole = org.members?.find(m => m.uid === currentUser?.uid)?.role;
  const canManage = isOwner || memberRole === "maintainer";

  orgView.innerHTML = `
    <div class="org-page">
      <a href="/" class="back-link">← Back to library</a>
      <div class="org-header">
        ${org.logoURL ? `<img class="org-logo" src="${escUrl(org.logoURL)}" alt="" data-fallback-char="?">` : `<div class="org-logo-fallback">${iconImg("account", "ui-icon title-icon")}</div>`}
        <div class="org-header-text">
          <h1 class="org-name">${esc(org.name)} ${org.verified ? '<span class="badge badge-verified">✓ Verified</span>' : ""}</h1>
          ${org.ownerType === "corporation" ? `<span class="badge badge-corp">${iconImg("account")} Corporation: ${esc(org.corporationName || "")}</span>` : ""}
          ${org.description ? `<p class="org-desc">${esc(org.description)}</p>` : ""}
          ${org.website ? `<a href="${esc(org.website)}" class="org-website" target="_blank" rel="noopener">${esc(org.website)}</a>` : ""}
          <p class="org-meta">Created ${new Date(org.createdAt).toLocaleDateString("en-US", { month: "long", year: "numeric" })}</p>
        </div>
      </div>

      <div class="org-stats">
        <div class="profile-stat"><span class="stat-number">${org.members?.length || 0}</span><span class="stat-label">Members</span></div>
        <div class="profile-stat"><span class="stat-number">${orgApps.length}</span><span class="stat-label">Apps</span></div>
      </div>

      <div class="org-section">
        <h3>Members</h3>
        ${canManage ? `
          <div class="org-add-member">
            <input type="email" id="org-add-email" placeholder="user@email.com" class="org-member-input">
            <select id="org-add-role" class="org-member-select">
              <option value="contributor">Contributor</option>
              <option value="maintainer">Maintainer</option>
            </select>
            <button class="btn btn-secondary btn-sm" id="org-add-member-btn">Add Member</button>
          </div>
        ` : ""}
        <div class="org-members-list">
          ${(org.members || []).map(m => `
            <div class="org-member-item" data-uid="${esc(m.uid)}">
              <span class="org-member-name">${esc(m.displayName || "User")}</span>
              <span class="badge badge-role">${esc(m.role)}</span>
              ${canManage && m.uid !== org.ownerId ? `<button class="btn-icon btn-remove-member" data-uid="${esc(m.uid)}" title="Remove">✕</button>` : ""}
            </div>
          `).join("")}
        </div>
      </div>

      ${isOwner ? `
        <div class="org-section">
          <h3>Ownership</h3>
          <div class="org-ownership-actions">
            <div class="org-transfer-row">
              <select id="transfer-member-select" class="org-member-select">
                <option value="">Transfer to member…</option>
                ${org.members.filter(m => m.uid !== org.ownerId).map(m =>
                  `<option value="${esc(m.uid)}">${esc(m.displayName)}</option>`
                ).join("")}
              </select>
              <button class="btn btn-secondary btn-sm" id="transfer-ownership-btn">Transfer</button>
            </div>
            <div class="org-transfer-row">
              <input type="text" id="corp-name-input" placeholder="Corporation name" class="org-member-input">
              <button class="btn btn-secondary btn-sm" id="transfer-corp-btn">Transfer to Corporation</button>
            </div>
          </div>
        </div>
      ` : ""}

      <div class="org-section">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <h3>Apps (${orgApps.length})</h3>
          ${isMember ? `<button class="btn btn-primary btn-sm" id="org-add-app-btn">+ Add App</button>` : ""}
        </div>
        <div class="profile-list">
          ${orgApps.length ? orgApps.map(app => `
            <a href="/app/${esc(app.id)}" class="profile-list-item">
              <span class="org-icon">${iconImg("verified", "ui-icon title-icon")}</span>
              <div class="profile-list-info">
                <span class="profile-list-name">${esc(app.name)}</span>
                <span class="profile-list-meta">${esc(categoryDisplayText(app))} · ${iconImg("like")} ${app.likes || 0}</span>
              </div>
            </a>
          `).join("") : `<p class="profile-empty">No apps yet.</p>`}
        </div>
      </div>
    </div>
  `;

  // Event handlers
  document.getElementById("org-add-member-btn")?.addEventListener("click", async () => {
    const email = document.getElementById("org-add-email").value.trim();
    const role = document.getElementById("org-add-role").value;
    if (!email) { showToast("Enter an email"); return; }
    try {
      await addOrgMember(orgId, email, role, currentUser.uid);
      showToast("Member added!");
      showOrgView(orgId);
    } catch (err) { showToast(err.message); }
  });

  orgView.querySelectorAll(".btn-remove-member").forEach(btn => {
    btn.addEventListener("click", async () => {
      try {
        await removeOrgMember(orgId, btn.dataset.uid, currentUser.uid);
        showToast("Member removed");
        showOrgView(orgId);
      } catch (err) { showToast(err.message); }
    });
  });

  document.getElementById("transfer-ownership-btn")?.addEventListener("click", async () => {
    const newOwner = document.getElementById("transfer-member-select").value;
    if (!newOwner) { showToast("Select a member"); return; }
    try {
      await transferOwnership(orgId, newOwner, currentUser.uid);
      showToast("Ownership transferred!");
      showOrgView(orgId);
    } catch (err) { showToast(err.message); }
  });

  document.getElementById("transfer-corp-btn")?.addEventListener("click", async () => {
    const corpName = document.getElementById("corp-name-input").value.trim();
    if (!corpName) { showToast("Enter corporation name"); return; }
    try {
      await transferToCorporation(orgId, corpName, currentUser.uid);
      showToast("Transferred to corporation!");
      showOrgView(orgId);
    } catch (err) { showToast(err.message); }
  });

  document.getElementById("org-add-app-btn")?.addEventListener("click", () => {
    openSubmitModal(orgId);
  });
}

// ── Verify Submissions (content moderator screen) ────────────────────────────
async function showVerifySubmissions() {
  switchView("verify-view");
  const verifyView = document.getElementById("verify-view");
  verifyView.style.display = "block";

  // Access check — server-verified maintainer / team / admin
  const serverAuthz = currentUser ? await verifyAdminAccessServerSide({ requireSiteAdmin: false }) : { authorized: false };
  if (!currentUser || !canModerateContent || !serverAuthz.authorized) {
    verifyView.innerHTML = `<div class="empty-state"><h3>Access Denied</h3><p>Maintainer access is required to verify submissions.</p><a href="/">← Back to library</a></div>`;
    return;
  }

  verifyView.innerHTML = `<div class="detail-loading">Loading submissions for review…</div>`;

  let submissions = [];
  let loadError = null;
  try {
    submissions = await getAllSubmissions();
    console.log("[Verify] Loaded", submissions.length, "submissions");
  } catch (e) {
    console.error("[Verify] Failed to load submissions:", e);
    loadError = e.message;
  }

  if (loadError) {
    verifyView.innerHTML = `
      <div class="verify-page">
        <a href="/profile" class="back-link">← Back to profile</a>
        <h1 class="verify-title">${iconImg("protect", "ui-icon title-icon")} Verify App Submissions</h1>
        <div class="admin-error-banner">
          <strong>${iconImg("alert")} Failed to load submissions:</strong> ${esc(loadError)}
          <p>This may be caused by missing Firestore indexes or permission issues. Check the browser console for details.</p>
        </div>
      </div>`;
    return;
  }

  const pendingCount = submissions.filter(s => s.status === "pending").length;
  const changesCount = submissions.filter(s => s.status === "changes_requested").length;
  const approvedCount = submissions.filter(s => s.status === "approved").length;
  const rejectedCount = submissions.filter(s => s.status === "rejected").length;

  verifyView.innerHTML = `
    <div class="verify-page">
      <a href="/profile" class="back-link">← Back to profile</a>
      <h1 class="verify-title">${iconImg("protect", "ui-icon title-icon")} Verify App Submissions</h1>
      <p class="verify-subtitle">Review, accept, reject, or request changes on submitted apps.</p>

      <div class="verify-stats">
        <div class="verify-stat-card verify-stat-pending"><span class="stat-number">${pendingCount}</span><span class="stat-label">Pending</span></div>
        <div class="verify-stat-card verify-stat-changes"><span class="stat-number">${changesCount}</span><span class="stat-label">Changes Requested</span></div>
        <div class="verify-stat-card verify-stat-approved"><span class="stat-number">${approvedCount}</span><span class="stat-label">Approved</span></div>
        <div class="verify-stat-card verify-stat-rejected"><span class="stat-number">${rejectedCount}</span><span class="stat-label">Rejected</span></div>
      </div>

      <div class="sub-filters" id="verify-filters">
        <button class="sub-filter-btn active" data-filter="pending">Pending (${pendingCount})</button>
        <button class="sub-filter-btn" data-filter="changes_requested">Changes Requested (${changesCount})</button>
        <button class="sub-filter-btn" data-filter="approved">Approved (${approvedCount})</button>
        <button class="sub-filter-btn" data-filter="rejected">Rejected (${rejectedCount})</button>
        <button class="sub-filter-btn" data-filter="all">All (${submissions.length})</button>
      </div>

      <div class="verify-list" id="verify-list">
        ${renderVerifyCards(submissions, "pending")}
      </div>
    </div>
  `;

  // Store submissions for filter switching
  verifyView._submissions = submissions;

  // Filter buttons
  verifyView.querySelectorAll(".sub-filter-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      verifyView.querySelectorAll(".sub-filter-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      const filter = btn.dataset.filter;
      document.getElementById("verify-list").innerHTML = renderVerifyCards(submissions, filter);
      attachVerifyHandlers();
    });
  });

  attachVerifyHandlers();
}

function renderVerifyCards(submissions, filter) {
  const filtered = filter === "all" ? submissions : submissions.filter(s => s.status === filter);
  if (!filtered.length) return `<p class="admin-empty">No ${filter === "all" ? "" : filter.replace("_", " ")} submissions.</p>`;

  return filtered.map(sub => {
    const statusIcon = sub.status === "approved" ? iconImg("verified") : sub.status === "rejected" ? iconImg("alert") : iconImg("time");
    const statusLabel = sub.status === "changes_requested" ? "Changes Requested" : (sub.status || "unknown").charAt(0).toUpperCase() + (sub.status || "unknown").slice(1);
    const canAct = sub.status === "pending" || sub.status === "changes_requested";

    // Helper: safe field display with "—" fallback
    const sf = (val) => val != null && val !== "" ? esc(val) : "—";

    return `
    <div class="verify-card" data-id="${esc(sub.id)}" data-status="${esc(sub.status)}">
      <div class="verify-card-header">
        <div class="verify-card-title">
          ${sub.logo ? `<img class="verify-card-logo" src="${escUrl(sub.logo)}" alt="" data-fallback-char="?">` : `<div class="verify-card-logo-fallback">${esc((sub.name || "?").charAt(0))}</div>`}
          <div>
            <strong class="verify-card-name">${sf(sub.name)}</strong>
            <span class="badge badge-role">${sf(categoryDisplayText(sub))}</span>
            <span class="sub-status-badge sub-status-${esc(sub.status)}">${statusIcon} ${statusLabel}</span>
          </div>
        </div>
        <span class="verify-card-date">${(sub.createdAt || sub.timestamp) ? new Date(sub.createdAt || sub.timestamp).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—"}</span>
      </div>

      <div class="verify-card-body">
        <div class="verify-field"><label>Description</label><p>${sf(sub.description)}</p></div>
        ${sub.fullDescription ? `<div class="verify-field"><label>Full Description</label><p>${sf(sub.fullDescription)}</p></div>` : ""}
        <div class="verify-field"><label>Uses / Problem solved</label><p>${sf(sub.uses)}</p></div>
        <div class="verify-field-row">
          <div class="verify-field"><label>Alternative to</label><p>${sf(sub.alternative)}</p></div>
          <div class="verify-field"><label>Maintainer</label><p>${sf(sub.maintainer)}</p></div>
        </div>
        <div class="verify-field-row">
          <div class="verify-field"><label>Download</label><p>${sub.download ? `<a href="${esc(sub.download)}" target="_blank" rel="noopener">${esc(sub.download)}</a>` : "—"}</p></div>
          <div class="verify-field"><label>Source Code</label><p>${sub.source ? `<a href="${esc(sub.source)}" target="_blank" rel="noopener">${esc(sub.source)}</a>` : "—"}</p></div>
        </div>
        ${isWebOnly(sub.platforms) ? `<div class="verify-web-notice"><span class="web-only-label">${iconImg("globe")} Runs in browser</span> — This is a web-only app. Website URL is the primary access link.</div>` : ''}
        <div class="verify-field-row">
          <div class="verify-field"><label>Website</label><p>${sub.website ? `<a href="${esc(sub.website)}" target="_blank" rel="noopener">${esc(sub.website)}</a>` : "—"}</p></div>
          <div class="verify-field"><label>Documentation</label><p>${sub.docs ? `<a href="${esc(sub.docs)}" target="_blank" rel="noopener">${esc(sub.docs)}</a>` : "—"}</p></div>
        </div>
        <div class="verify-field-row">
          <div class="verify-field"><label>Developer</label><p>${sf(sub.developer)}</p></div>
          <div class="verify-field"><label>Developer URL</label><p>${sub.developerUrl ? `<a href="${esc(sub.developerUrl)}" target="_blank" rel="noopener">${esc(sub.developerUrl)}</a>` : "—"}</p></div>
        </div>
        <div class="verify-field-row">
          <div class="verify-field"><label>License</label><p>${sf(sub.license)}</p></div>
          <div class="verify-field"><label>Version</label><p>${sf(sub.version)}</p></div>
          <div class="verify-field"><label>File Size</label><p>${sf(sub.fileSize)}</p></div>
        </div>
        ${sub.logo ? `<div class="verify-field"><label>Logo</label><p><img class="verify-card-logo-preview" src="${escUrl(sub.logo)}" alt="" data-fallback-char="?"> <a href="${escUrl(sub.logo)}" target="_blank" rel="noopener">View</a></p></div>` : ""}
        <div class="verify-field">
          <label>Platforms</label>
          <div class="verify-platforms">${(sub.platforms || []).length ? sub.platforms.map(p => `<span class="platform-tag">${platformIcon(p)} ${esc(p)}</span>`).join(" ") : "—"}</div>
        </div>
        ${(sub.tags || []).length ? `<div class="verify-field"><label>Tags</label><div class="verify-tags">${sub.tags.map(t => `<span class="card-tag">${esc(t)}</span>`).join(" ")}</div></div>` : ""}
        ${(sub.features || []).length ? `<div class="verify-field"><label>Features</label><ul class="sub-features-list">${sub.features.map(f => `<li>${esc(f)}</li>`).join("")}</ul></div>` : ""}
        ${(sub.screenshots || []).length ? `<div class="verify-field"><label>Screenshots</label><div class="verify-screenshots">${sub.screenshots.map(s => `<a href="${escUrl(s)}" target="_blank" rel="noopener"><img class="verify-screenshot-thumb" src="${escUrl(s)}" alt="" data-fallback-char="?"></a>`).join(" ")}</div></div>` : ""}
        ${(sub.installMethods || []).length ? `<div class="verify-field"><label>Install Methods</label><div class="verify-install-methods">${sub.installMethods.map(m => `<code>${esc(m.label)}: ${esc(m.command)}</code>`).join("<br>")}</div></div>` : ""}
        ${sub.systemRequirements ? `<div class="verify-field"><label>System Requirements</label><pre class="verify-sysreq">${esc(sub.systemRequirements)}</pre></div>` : ""}
        <div class="verify-field-row">
          <div class="verify-field"><label>Submitted by</label><p>${esc(sub.userId ? sub.userId.slice(0, 16) : "—")}… ${isSiteAdmin && (sub.userEmail || sub.submitterEmail) ? `(${esc(sub.userEmail || sub.submitterEmail)})` : ""}</p></div>
          <div class="verify-field"><label>Date</label><p>${(sub.createdAt || sub.timestamp) ? new Date(sub.createdAt || sub.timestamp).toLocaleString() : "—"}</p></div>
        </div>
        ${sub.ownerType === "organization" ? `
        <div class="verify-field-row">
          <div class="verify-field"><label>Owner Type</label><p>${iconImg("account")} Organization</p></div>
          <div class="verify-field"><label>Organization</label><p>${sub.orgName ? `<a href="/org/${esc(sub.ownerId)}">${esc(sub.orgName)}</a>` : esc(sub.ownerId || "—")}</p></div>
          ${sub.submittedByName ? `<div class="verify-field"><label>Submitted by member</label><p>${esc(sub.submittedByName)}</p></div>` : ""}
        </div>
        ` : ""}
        ${sub.updatedAt && sub.updatedAt !== (sub.createdAt || sub.timestamp) ? `<div class="verify-field"><label>Last updated</label><p>${new Date(sub.updatedAt).toLocaleString()}</p></div>` : ""}
      </div>

      ${sub.status === "changes_requested" && sub.changesComment ? `
        <div class="verify-feedback verify-feedback-changes">
          <strong>${iconImg("edit")} Requested changes:</strong> ${esc(sub.changesComment)}
        </div>
      ` : ""}
      ${sub.status === "rejected" && sub.rejectReason ? `
        <div class="verify-feedback verify-feedback-rejected">
          <strong>${iconImg("alert")} Rejection reason:</strong> ${esc(sub.rejectReason)}
        </div>
      ` : ""}
      ${sub.status === "approved" && sub.reviewedBy ? `
        <div class="verify-feedback verify-feedback-approved">
          <strong>${iconImg("verified")} Approved</strong> on ${sub.reviewedAt ? new Date(sub.reviewedAt).toLocaleDateString() : ""}
        </div>
      ` : ""}

      <div class="verify-comments" id="verify-comments-${esc(sub.id)}"></div>

      <div class="verify-comment-form">
        <input type="text" class="verify-comment-input" data-sub-id="${esc(sub.id)}" placeholder="Leave a review comment…" maxlength="500">
        <button class="btn btn-sm btn-secondary verify-comment-btn" data-sub-id="${esc(sub.id)}">Comment</button>
      </div>

      ${canAct ? `
        <div class="verify-actions">
          <button class="btn btn-primary verify-accept-btn" data-id="${esc(sub.id)}">✓ Accept App</button>
          <button class="btn btn-warning verify-changes-btn" data-id="${esc(sub.id)}">↺ Ask Changes</button>
          <button class="btn btn-danger verify-reject-btn" data-id="${esc(sub.id)}">✕ Reject</button>
        </div>
      ` : ""}
    </div>`;
  }).join("");
}

function attachVerifyHandlers() {
  // Load comments for each card
  document.querySelectorAll(".verify-card").forEach(card => {
    loadVerifyComments(card.dataset.id);
  });

  // Comment
  document.querySelectorAll(".verify-comment-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const input = document.querySelector(`.verify-comment-input[data-sub-id="${btn.dataset.subId}"]`);
      const text = input?.value.trim();
      if (!text) return;
      btn.disabled = true;
      try {
        await addSubmissionComment(btn.dataset.subId, text, currentUser);
        input.value = "";
        loadVerifyComments(btn.dataset.subId);
      } catch (err) { showToast(err.message); }
      btn.disabled = false;
    });
  });

  // Accept
  document.querySelectorAll(".verify-accept-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      btn.textContent = "Accepting…";
      try {
        await approveSubmission(btn.dataset.id, currentUser.uid);
        showToast("App accepted & published!");
        await loadApps({ force: true });
        showVerifySubmissions();
      } catch (err) {
        showToast(err.message);
        btn.disabled = false;
        btn.textContent = "✓ Accept App";
      }
    });
  });

  // Request Changes
  document.querySelectorAll(".verify-changes-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const comment = await showInputModal("Describe the changes needed for this submission:");
      if (!comment) return;
      btn.disabled = true;
      btn.textContent = "Sending…";
      try {
        await requestChangesOnSubmission(btn.dataset.id, currentUser.uid, comment);
        showToast("Changes requested — submitter will be notified");
        showVerifySubmissions();
      } catch (err) {
        showToast(err.message);
        btn.disabled = false;
        btn.textContent = "↺ Ask Changes";
      }
    });
  });

  // Reject
  document.querySelectorAll(".verify-reject-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const reason = await showInputModal("Reason for rejection:");
      if (!reason) return;
      btn.disabled = true;
      btn.textContent = "Rejecting…";
      try {
        await rejectSubmission(btn.dataset.id, currentUser.uid, reason);
        showToast("Submission rejected");
        showVerifySubmissions();
      } catch (err) {
        showToast(err.message);
        btn.disabled = false;
        btn.textContent = "✕ Reject";
      }
    });
  });
}

async function loadVerifyComments(submissionId) {
  const container = document.getElementById(`verify-comments-${submissionId}`);
  if (!container) return;
  try {
    const comments = await getSubmissionComments(submissionId);
    if (!comments.length) { container.innerHTML = ""; return; }
    container.innerHTML = `<div class="verify-comments-list">${comments.map(c => {
      const typeClass = c.type === "changes_requested" ? "comment-changes-requested" :
                        c.type === "resubmission" ? "comment-resubmission" : "";
      return `
        <div class="er-comment ${typeClass}">
          ${c.authorPhoto ? `<img class="changelog-avatar" src="${escUrl(c.authorPhoto)}" alt="" referrerpolicy="no-referrer">` : ""}
          <span class="er-comment-author">${esc(c.authorName)}</span>
          <span class="er-comment-text">${esc(c.text)}</span>
          <span class="er-comment-time">${new Date(c.createdAt).toLocaleDateString()}</span>
        </div>`;
    }).join("")}</div>`;
  } catch (e) {
    container.innerHTML = "";
  }
}

// ── Public OpenLib Team Page ─────────────────────────────────────────────────
async function showOpenLibTeamPage() {
  switchView("team-view");
  const teamView = document.getElementById("team-view");
  teamView.style.display = "block";

  teamView.innerHTML = `<div class="detail-loading">Loading OpenLib team…</div>`;

  let config, members, stats;
  try {
    [config, members, stats] = await Promise.all([
      getOpenLibConfig(),
      getTeamMembers(),
      getTeamStats()
    ]);
  } catch (e) {
    teamView.innerHTML = `<div class="empty-state"><h3>Failed to load</h3><p>${esc(e.message)}</p><a href="/">← Back</a></div>`;
    return;
  }

  if (!config) config = { displayName: "OpenLib", bio: "A curated open-source app library.", website: "", github: "" };
  if (!members) members = [];

  const admins = members.filter(m => m.role === "admin");
  const teamMembers = members.filter(m => m.role === "openlib-team");
  const canManage = isAdmin;

  // Count apps curated by team
  const teamApps = apps.filter(a => isOfficialApp(a));

  teamView.innerHTML = `
    <div class="team-page">
      <a href="/" class="back-link">← Back to library</a>

      <!-- OpenLib Profile Header -->
      <div class="team-profile-header">
        <div class="team-profile-avatar">
          <div class="creator-card-avatar-fallback openlib-avatar team-avatar-lg">${esc(config.avatarText || "OL")}</div>
        </div>
        <div class="team-profile-info">
          <h1 class="team-profile-name">${esc(config.displayName || "OpenLib")} <span class="badge badge-role badge-admin">Official</span></h1>
          <p class="team-profile-bio">${esc(config.bio || "")}</p>
          <div class="team-profile-links">
            ${config.website ? `<a href="${esc(config.website)}" target="_blank" rel="noopener" class="team-link">${iconImg("globe")} Website</a>` : ""}
            ${config.github ? `<a href="${esc(config.github)}" target="_blank" rel="noopener" class="team-link">${iconImg("link")} GitHub</a>` : ""}
            ${config.established ? `<span class="team-link-text">${iconImg("time")} Est. ${esc(config.established)}</span>` : ""}
          </div>
        </div>
        ${canManage ? `<a href="/team/manage" class="btn btn-secondary team-manage-btn" id="team-manage-link">${iconImg("settings")} Manage Team</a>` : ""}
      </div>

      <!-- Team Stats -->
      <div class="team-stats-grid">
        <div class="team-stat-card">
          <span class="stat-number">${stats?.appsCurated || teamApps.length}</span>
          <span class="stat-label">Apps Curated</span>
        </div>
        <div class="team-stat-card">
          <span class="stat-number">${stats?.totalApps || apps.length}</span>
          <span class="stat-label">Total Apps</span>
        </div>
        <div class="team-stat-card">
          <span class="stat-number">${admins.length}</span>
          <span class="stat-label">Admins</span>
        </div>
        <div class="team-stat-card">
          <span class="stat-number">${teamMembers.length}</span>
          <span class="stat-label">Team Members</span>
        </div>
      </div>

      <!-- Admins Section -->
      <div class="team-section">
        <h2 class="team-section-title">${iconImg("protect", "ui-icon title-icon")} Admins</h2>
        <p class="team-section-desc">Full platform control — manage apps, users, teams, and all settings.</p>
        <div class="team-members-grid">
          ${admins.length ? admins.map(m => renderTeamMemberCard(m, "admin")).join("") : `<p class="team-empty">No admins configured.</p>`}
        </div>
      </div>

      <!-- Team Members Section -->
      <div class="team-section">
        <h2 class="team-section-title">${iconImg("account", "ui-icon title-icon")} Team Members</h2>
        <p class="team-section-desc">Review submissions, curate apps, and assist with platform moderation. Permissions set by admins.</p>
        <div class="team-members-grid">
          ${teamMembers.length ? teamMembers.map(m => renderTeamMemberCard(m, "openlib-team")).join("") : `<p class="team-empty">No team members yet.</p>`}
        </div>
      </div>

      <!-- Curated Apps Preview -->
      <div class="team-section">
        <h2 class="team-section-title">${iconImg("verified", "ui-icon title-icon")} Recently Curated</h2>
        <div class="team-curated-grid">
          ${teamApps.slice(0, 8).map(a => `
            <a href="/app/${esc(a.id)}" class="team-curated-card">
              ${a.logo ? `<img class="team-curated-logo" src="${escUrl(a.logo)}" alt="" data-fallback-char="?">` : `<div class="team-curated-logo-fallback">${esc(a.name.charAt(0))}</div>`}
              <span class="team-curated-name">${esc(a.name)}</span>
              <span class="team-curated-cat">${esc(a.category)}</span>
            </a>
          `).join("")}
          ${teamApps.length === 0 ? `<p class="team-empty">No curated apps yet.</p>` : ""}
        </div>
      </div>
    </div>
  `;

  // Manage link click handler
  teamView.querySelector("#team-manage-link")?.addEventListener("click", e => {
    e.preventDefault();
    navigateTo("/team/manage");
  });

  // Member profile links
  teamView.querySelectorAll(".team-member-link").forEach(link => {
    link.addEventListener("click", e => {
      e.preventDefault();
      navigateTo(link.getAttribute("href"));
    });
  });

  // Curated app links
  teamView.querySelectorAll(".team-curated-card").forEach(link => {
    link.addEventListener("click", e => {
      e.preventDefault();
      navigateTo(link.getAttribute("href"));
    });
  });
}

function renderTeamMemberCard(member, role) {
  const avatarHtml = member.photoURL
    ? `<img class="team-member-avatar" src="${escUrl(member.photoURL)}" alt="" referrerpolicy="no-referrer">`
    : `<div class="team-member-avatar-fallback">${esc((member.displayName || "?").charAt(0))}</div>`;
  const roleLabel = role === "admin" ? "Admin" : "Team";
  const roleClass = role === "admin" ? "badge-admin" : "badge-team-role";
  const joinDate = member.createdAt ? new Date(member.createdAt).toLocaleDateString("en-US", { month: "short", year: "numeric" }) : "";

  return `
    <a href="/profile/${esc(member.id)}" class="team-member-card team-member-link">
      ${avatarHtml}
      <div class="team-member-info">
        <span class="team-member-name">
          ${esc(member.displayName || "Anonymous")}
          <span class="badge badge-role ${roleClass}">${roleLabel}</span>
          ${member.verified ? '<span class="badge badge-verified" title="Verified">✓</span>' : ""}
        </span>
        ${member.bio ? `<span class="team-member-bio">${esc(member.bio)}</span>` : ""}
        <span class="team-member-meta">
          ${joinDate ? `Joined ${joinDate}` : ""}
          ${member.activity ? ` · ${member.activity.appsAdded || 0} apps added` : ""}
        </span>
      </div>
    </a>`;
}

// ── Team Management Page (Admin-only) ────────────────────────────────────────
async function showTeamManagePage() {
  switchView("team-manage-view");
  const manageView = document.getElementById("team-manage-view");
  manageView.style.display = "block";

  const serverAuthz = currentUser ? await verifyAdminAccessServerSide({ requireSiteAdmin: true }) : { authorized: false };
  if (!currentUser || !isAdmin || !serverAuthz.authorized) {
    manageView.innerHTML = `<div class="empty-state"><h3>Access Denied</h3><p>Only admins can manage the team.</p><a href="/team">← Back to team page</a></div>`;
    return;
  }

  manageView.innerHTML = `<div class="detail-loading">Loading team management…</div>`;

  let config, members, allUsers;
  try {
    [config, members, allUsers] = await Promise.all([
      getOpenLibConfig(),
      getTeamMembers(),
      getAllUsers()
    ]);
  } catch (e) {
    manageView.innerHTML = `<div class="empty-state"><h3>Failed to load</h3><p>${esc(e.message)}</p><a href="/team">← Back</a></div>`;
    return;
  }

  if (!config) config = {};
  const nonTeamUsers = allUsers.filter(u => !["admin", "openlib-team"].includes(u.role));

  // Load permissions for all team members
  const memberPermissions = {};
  for (const m of members) {
    try {
      memberPermissions[m.id] = await getTeamMemberPermissions(m.id);
    } catch (e) {
      memberPermissions[m.id] = null;
    }
  }

  manageView.innerHTML = `
    <div class="team-manage-page">
      <a href="/team" class="back-link">← Back to team page</a>
      <h1 class="admin-title">${iconImg("settings", "ui-icon title-icon")} Team Management</h1>

      <!-- Tabs -->
      <div class="admin-tabs">
        <button class="admin-tab active" data-tab="tm-profile">OpenLib Profile</button>
        <button class="admin-tab" data-tab="tm-members">Team Members (${members.length})</button>
        <button class="admin-tab" data-tab="tm-permissions">Permissions</button>
        <button class="admin-tab" data-tab="tm-add">Add Member</button>
      </div>

      <div class="admin-tab-content" id="tm-tab-content">
        ${renderTMProfileTab(config)}
      </div>
    </div>
  `;

  // Tab switching
  manageView.querySelectorAll(".admin-tab").forEach(tab => {
    tab.addEventListener("click", () => {
      manageView.querySelectorAll(".admin-tab").forEach(t => t.classList.remove("active"));
      tab.classList.add("active");
      const panel = document.getElementById("tm-tab-content");
      switch (tab.dataset.tab) {
        case "tm-profile": panel.innerHTML = renderTMProfileTab(config); break;
        case "tm-members": panel.innerHTML = renderTMMembersTab(members); break;
        case "tm-permissions": panel.innerHTML = renderTMPermissionsTab(members, memberPermissions); break;
        case "tm-add": panel.innerHTML = renderTMAddMemberTab(nonTeamUsers); break;
      }
      attachTMHandlers(tab.dataset.tab, { config, members, memberPermissions, nonTeamUsers });
    });
  });

  attachTMHandlers("tm-profile", { config, members, memberPermissions, nonTeamUsers });
}

function renderTMProfileTab(config) {
  return `
    <div class="tm-section">
      <h3>OpenLib Account Settings</h3>
      <p class="tm-desc">Configure the public OpenLib profile shown on the team page and contributor attribution.</p>
      <form id="tm-profile-form" class="tm-form">
        <div class="form-group">
          <label for="tm-display-name">Display Name</label>
          <input type="text" id="tm-display-name" value="${esc(config.displayName || "OpenLib")}" maxlength="50">
        </div>
        <div class="form-group">
          <label for="tm-bio">Bio / Description</label>
          <textarea id="tm-bio" rows="3" maxlength="500">${esc(config.bio || "")}</textarea>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="tm-website">Website</label>
            <input type="url" id="tm-website" value="${esc(config.website || "")}" placeholder="https://…">
          </div>
          <div class="form-group">
            <label for="tm-github">GitHub</label>
            <input type="url" id="tm-github" value="${esc(config.github || "")}" placeholder="https://github.com/…">
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="tm-avatar-text">Avatar Text</label>
            <input type="text" id="tm-avatar-text" value="${esc(config.avatarText || "OL")}" maxlength="4">
          </div>
          <div class="form-group">
            <label for="tm-established">Established</label>
            <input type="text" id="tm-established" value="${esc(config.established || "")}" maxlength="10" placeholder="2024">
          </div>
        </div>
        <div class="form-msg" role="alert"></div>
        <button type="submit" class="btn btn-primary">Save Profile</button>
      </form>
    </div>`;
}

function renderTMMembersTab(members) {
  const admins = members.filter(m => m.role === "admin");
  const team = members.filter(m => m.role === "openlib-team");

  return `
    <div class="tm-section">
      <h3>Current Team (${members.length})</h3>

      <h4 class="tm-sub-title">${iconImg("protect")} Admins (${admins.length})</h4>
      <div class="tm-members-list">
        ${admins.map(m => renderTMMemberRow(m, false)).join("")}
      </div>

      <h4 class="tm-sub-title" style="margin-top:20px">${iconImg("account")} Team Members (${team.length})</h4>
      <div class="tm-members-list">
        ${team.length ? team.map(m => renderTMMemberRow(m, true)).join("") : `<p class="team-empty">No team members. Use the "Add Member" tab.</p>`}
      </div>
    </div>`;
}

function renderTMMemberRow(member, canRemove) {
  const avatarHtml = member.photoURL
    ? `<img class="tm-member-avatar" src="${escUrl(member.photoURL)}" alt="" referrerpolicy="no-referrer">`
    : `<div class="tm-member-avatar-fallback">${esc((member.displayName || "?").charAt(0))}</div>`;
  const roleLabel = member.role === "admin" ? "Admin" : "Team";
  const roleClass = member.role === "admin" ? "badge-admin" : "badge-team-role";
  const lastLogin = member.lastLoginAt ? new Date(member.lastLoginAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "Never";

  return `
    <div class="tm-member-row" data-uid="${esc(member.id)}">
      ${avatarHtml}
      <div class="tm-member-info">
        <span class="tm-member-name">${esc(member.displayName || "Anonymous")} <span class="badge badge-role ${roleClass}">${roleLabel}</span></span>
        <span class="tm-member-email">${esc(member.email || "")}</span>
        <span class="tm-member-meta">Last active: ${lastLogin}</span>
      </div>
      <div class="tm-member-actions">
        ${canRemove ? `<button class="btn btn-sm btn-danger tm-remove-btn" data-uid="${esc(member.id)}" data-name="${esc(member.displayName)}">Remove</button>` : `<span class="tm-role-fixed">Protected</span>`}
      </div>
    </div>`;
}

function renderTMPermissionsTab(members, memberPermissions) {
  const team = members.filter(m => m.role === "openlib-team");
  if (!team.length) {
    return `<div class="tm-section"><h3>Permissions</h3><p class="team-empty">No team members to configure. Add members first.</p></div>`;
  }

  const permLabels = {
    canApproveSubmissions: "Approve Submissions",
    canRejectSubmissions: "Reject Submissions",
    canRequestChanges: "Request Changes",
    canAddApps: "Add Apps Directly",
    canEditApps: "Edit Apps",
    canDeleteApps: "Delete Apps",
    canManageUsers: "Manage Users",
    canManageOrgs: "Manage Organizations",
    canViewReports: "View Reports",
    canMergeEditRequests: "Merge Edit Requests",
    canManageTeam: "Manage Team"
  };

  return `
    <div class="tm-section">
      <h3>Team Permissions</h3>
      <p class="tm-desc">Configure what each team member can do. Admins always have full access.</p>

      ${team.map(m => {
        const perms = memberPermissions[m.id] || {};
        return `
          <div class="tm-perm-card" data-uid="${esc(m.id)}">
            <div class="tm-perm-header">
              ${m.photoURL ? `<img class="tm-member-avatar-sm" src="${escUrl(m.photoURL)}" alt="" referrerpolicy="no-referrer">` : ""}
              <strong>${esc(m.displayName || "Anonymous")}</strong>
            </div>
            <div class="tm-perm-grid">
              ${Object.entries(permLabels).map(([key, label]) => `
                <label class="tm-perm-toggle">
                  <input type="checkbox" class="tm-perm-check" data-uid="${esc(m.id)}" data-perm="${esc(key)}" ${perms[key] ? "checked" : ""}>
                  <span>${label}</span>
                </label>
              `).join("")}
            </div>
            <button class="btn btn-sm btn-primary tm-save-perms-btn" data-uid="${esc(m.id)}">Save Permissions</button>
          </div>`;
      }).join("")}
    </div>`;
}

function renderTMAddMemberTab(nonTeamUsers) {
  return `
    <div class="tm-section">
      <h3>Add Team Member</h3>
      <p class="tm-desc">Select a registered user to add to the OpenLib team. They'll get the "openlib-team" role with default permissions (which you can customize in the Permissions tab).</p>

      <div class="tm-search-wrap">
        <input type="search" id="tm-user-search" placeholder="Search by name or email…" class="tm-search-input" autocomplete="off">
      </div>

      <div class="tm-user-list" id="tm-user-list">
        ${nonTeamUsers.slice(0, 20).map(u => renderTMUserRow(u)).join("")}
        ${nonTeamUsers.length > 20 ? `<p class="tm-more-note">Showing 20 of ${nonTeamUsers.length} users. Use search to find specific users.</p>` : ""}
        ${nonTeamUsers.length === 0 ? `<p class="team-empty">No eligible users found.</p>` : ""}
      </div>
    </div>`;
}

function renderTMUserRow(user) {
  const avatarHtml = user.photoURL
    ? `<img class="tm-member-avatar-sm" src="${escUrl(user.photoURL)}" alt="" referrerpolicy="no-referrer">`
    : `<div class="tm-member-avatar-fallback-sm">${esc((user.displayName || "?").charAt(0))}</div>`;
  return `
    <div class="tm-user-row" data-uid="${esc(user.id)}">
      ${avatarHtml}
      <div class="tm-user-info">
        <span class="tm-user-name">${esc(user.displayName || "Anonymous")}</span>
        <span class="tm-user-email">${esc(user.email || "")}</span>
      </div>
      <button class="btn btn-sm btn-primary tm-add-user-btn" data-uid="${esc(user.id)}" data-name="${esc(user.displayName || "this user")}">+ Add to Team</button>
    </div>`;
}

function attachTMHandlers(tab, data) {
  const manageView = document.getElementById("team-manage-view");

  switch (tab) {
    case "tm-profile": {
      const form = document.getElementById("tm-profile-form");
      form?.addEventListener("submit", async e => {
        e.preventDefault();
        const btn = form.querySelector(".btn-primary");
        btn.disabled = true;
        btn.textContent = "Saving…";
        try {
          await updateOpenLibConfig({
            displayName: document.getElementById("tm-display-name").value.trim(),
            bio: document.getElementById("tm-bio").value.trim(),
            website: document.getElementById("tm-website").value.trim(),
            github: document.getElementById("tm-github").value.trim(),
            avatarText: document.getElementById("tm-avatar-text").value.trim() || "OL",
            established: document.getElementById("tm-established").value.trim()
          }, currentUser.uid);
          showFormSuccess(form, "Profile saved!");
        } catch (err) {
          showFormError(form, err.message);
        } finally {
          btn.disabled = false;
          btn.textContent = "Save Profile";
        }
      });
      break;
    }

    case "tm-members": {
      manageView.querySelectorAll(".tm-remove-btn").forEach(btn => {
        btn.addEventListener("click", async () => {
          const name = btn.dataset.name || "this member";
          if (!confirm(`Remove ${name} from the OpenLib team? Their role will revert to "user".`)) return;
          btn.disabled = true;
          btn.textContent = "Removing…";
          try {
            await removeTeamMember(btn.dataset.uid, currentUser.uid);
            showToast(`${name} removed from team`);
            showTeamManagePage();
          } catch (err) {
            showToast(err.message);
            btn.disabled = false;
            btn.textContent = "Remove";
          }
        });
      });
      break;
    }

    case "tm-permissions": {
      manageView.querySelectorAll(".tm-save-perms-btn").forEach(btn => {
        btn.addEventListener("click", async () => {
          const uid = btn.dataset.uid;
          const checks = manageView.querySelectorAll(`.tm-perm-check[data-uid="${uid}"]`);
          const perms = {};
          checks.forEach(c => { perms[c.dataset.perm] = c.checked; });
          btn.disabled = true;
          btn.textContent = "Saving…";
          try {
            await updateTeamMemberPermissions(uid, perms, currentUser.uid);
            showToast("Permissions updated");
          } catch (err) {
            showToast(err.message);
          } finally {
            btn.disabled = false;
            btn.textContent = "Save Permissions";
          }
        });
      });
      break;
    }

    case "tm-add": {
      const searchInput = document.getElementById("tm-user-search");
      const userList = document.getElementById("tm-user-list");

      searchInput?.addEventListener("input", () => {
        const term = searchInput.value.trim().toLowerCase();
        const filtered = data.nonTeamUsers.filter(u =>
          (u.displayName || "").toLowerCase().includes(term) ||
          (u.email || "").toLowerCase().includes(term)
        ).slice(0, 20);
        userList.innerHTML = filtered.length
          ? filtered.map(u => renderTMUserRow(u)).join("")
          : `<p class="team-empty">No matching users.</p>`;
        attachTMAddButtons();
      });

      attachTMAddButtons();
      break;
    }
  }
}

function attachTMAddButtons() {
  document.querySelectorAll(".tm-add-user-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const name = btn.dataset.name || "this user";
      if (!confirm(`Add ${name} to the OpenLib team?`)) return;
      btn.disabled = true;
      btn.textContent = "Adding…";
      try {
        await addTeamMember(btn.dataset.uid, currentUser.uid);
        showToast(`${name} added to the team!`);
        showTeamManagePage();
      } catch (err) {
        showToast(err.message);
        btn.disabled = false;
        btn.textContent = "+ Add to Team";
      }
    });
  });
}

// ── Admin Dashboard ──────────────────────────────────────────────────────────
async function showAdminDashboard() {
  switchView("admin-view");
  const adminView = document.getElementById("admin-view");
  adminView.style.display = "block";

  const serverAuthz = currentUser ? await verifyAdminAccessServerSide({ requireSiteAdmin: false }) : { authorized: false };
  if (!currentUser || !canModerateContent || !serverAuthz.authorized) {
    adminView.innerHTML = `<div class="empty-state"><h3>Access Denied</h3><p>Maintainer access required.</p><a href="/">← Back</a></div>`;
    console.warn("[Admin] Access denied — currentUser:", !!currentUser, "canModerateContent:", canModerateContent, "serverAuthorized:", serverAuthz.authorized);
    return;
  }

  adminView.innerHTML = `<div class="detail-loading">Loading review dashboard…</div>`;

  let submissions = [], editRequests = [], users = [], orgs = [], reports = [], roleApplications = [];
  let loadErrors = [];

  try {
    [submissions, editRequests, users, orgs, reports, roleApplications] = await Promise.all([
      getAllSubmissions().catch(e => { loadErrors.push("submissions: " + e.message); console.error("[Admin] Failed to load submissions:", e); return []; }),
      getAllEditRequests("open").catch(e => { loadErrors.push("edit requests: " + e.message); console.error("[Admin] Failed to load edit requests:", e); return []; }),
      isSiteAdmin ? getAllUsers().catch(e => { loadErrors.push("users: " + e.message); console.error("[Admin] Failed to load users:", e); return []; }) : Promise.resolve([]),
      isAdmin ? getAllOrganizations().catch(e => { loadErrors.push("organizations: " + e.message); console.error("[Admin] Failed to load orgs:", e); return []; }) : Promise.resolve([]),
      getAllReports().catch(e => { loadErrors.push("reports: " + e.message); console.error("[Admin] Failed to load reports:", e); return []; }),
      isSiteAdmin ? getAllRoleApplications("pending").catch(e => { loadErrors.push("role applications: " + e.message); console.error("[Admin] Failed to load role applications:", e); return []; }) : Promise.resolve([])
    ]);
  } catch (e) {
    console.error("[Admin] Critical load error:", e);
    loadErrors.push("critical: " + e.message);
  }

  // Auto-restore expired suspensions
  restoreExpiredSuspensions(currentUser.uid).catch(() => {});

  const pendingCount = submissions.filter(s => s.status === "pending").length;
  const changesCount = submissions.filter(s => s.status === "changes_requested").length;
  const pendingReports = reports.filter(r => r.status === "pending" || r.status === "under_review").length;
  const pendingRoleApplications = roleApplications.filter(a => a.status === "pending").length;
  const adminModeLabel = isAdmin ? "Admin Dashboard" : "Review Dashboard";
  const adminRole = roleLabel(userRecord?.role || "user");
  const refreshedAt = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  const errorBanner = loadErrors.length ? `
    <div class="admin-error-banner">
      <strong>${iconImg("alert")} Some data failed to load:</strong>
      <ul>${loadErrors.map(e => `<li>${esc(e)}</li>`).join("")}</ul>
      <p>This may be caused by missing Firestore indexes or permission issues. Check the browser console for details.</p>
    </div>` : "";

  console.log("[Admin] Loaded:", { submissions: submissions.length, editRequests: editRequests.length, users: users.length, orgs: orgs.length, errors: loadErrors });

  adminView.innerHTML = `
    <div class="admin-page">
      <div class="admin-hero">
        <div class="admin-hero-main">
          <a href="/" class="admin-back-link">${iconImg("back")} Back to library</a>
          <div class="admin-title-row">
            <span class="admin-title-icon">${iconImg(isAdmin ? "settings" : "protect", "ui-icon title-icon")}</span>
            <div>
              <h1 class="admin-title">${adminModeLabel}</h1>
              <p class="admin-subtitle">Signed in as ${esc(currentUser.displayName || currentUser.email || "OpenLib staff")} · ${esc(adminRole)}</p>
            </div>
          </div>
        </div>
        <div class="admin-hero-aside">
          <span class="admin-refresh-meta">Updated ${esc(refreshedAt)}</span>
          <span class="admin-health-pill">${pendingCount + changesCount + pendingReports + pendingRoleApplications} open item${pendingCount + changesCount + pendingReports + pendingRoleApplications === 1 ? "" : "s"}</span>
        </div>
      </div>
      ${errorBanner}

      <div class="admin-stats">
        <div class="admin-stat-card stat-pending ${pendingCount ? "is-attention" : ""}"><span class="stat-icon">${iconImg("upload")}</span><span class="stat-number">${pendingCount}</span><span class="stat-label">Pending Submissions</span></div>
        <div class="admin-stat-card stat-changes ${changesCount ? "is-warning" : ""}"><span class="stat-icon">${iconImg("edit")}</span><span class="stat-number">${changesCount}</span><span class="stat-label">Changes Requested</span></div>
        <div class="admin-stat-card stat-edits ${editRequests.length ? "is-active" : ""}"><span class="stat-icon">${iconImg("copy")}</span><span class="stat-number">${editRequests.length}</span><span class="stat-label">Open Edit Requests</span></div>
        <div class="admin-stat-card stat-reports ${pendingReports ? "is-danger" : ""}"><span class="stat-icon">${iconImg("alert")}</span><span class="stat-number">${pendingReports}</span><span class="stat-label">Open Reports</span></div>
        ${isSiteAdmin ? `<div class="admin-stat-card stat-roles ${pendingRoleApplications ? "is-active" : ""}"><span class="stat-icon">${iconImg("roles")}</span><span class="stat-number">${pendingRoleApplications}</span><span class="stat-label">Role Applications</span></div>` : ""}
        ${isSiteAdmin ? `<div class="admin-stat-card stat-users"><span class="stat-icon">${iconImg("account")}</span><span class="stat-number">${users.length}</span><span class="stat-label">Users</span></div>` : ""}
        ${isAdmin ? `<div class="admin-stat-card stat-orgs"><span class="stat-icon">${iconImg("home")}</span><span class="stat-number">${orgs.length}</span><span class="stat-label">Organizations</span></div>` : ""}
        <div class="admin-stat-card stat-apps"><span class="stat-icon">${iconImg("filter")}</span><span class="stat-number">${apps.length}</span><span class="stat-label">Apps</span></div>
      </div>

      <div class="admin-workspace">
        <div class="admin-tabs" role="tablist" aria-label="Admin sections">
          <button class="admin-tab active" type="button" role="tab" aria-selected="true" data-tab="submissions">${iconImg("upload")} Submissions</button>
          <button class="admin-tab" type="button" role="tab" aria-selected="false" data-tab="edit-requests">${iconImg("edit")} Edit Requests</button>
          <button class="admin-tab" type="button" role="tab" aria-selected="false" data-tab="reports">${iconImg("alert")} Reports${pendingReports ? ` <span class="tab-badge">${pendingReports}</span>` : ""}</button>
          ${isSiteAdmin ? `<button class="admin-tab" type="button" role="tab" aria-selected="false" data-tab="role-applications">${iconImg("roles")} Role Applications${pendingRoleApplications ? ` <span class="tab-badge">${pendingRoleApplications}</span>` : ""}</button>` : ""}
          ${isSiteAdmin ? `<button class="admin-tab" type="button" role="tab" aria-selected="false" data-tab="users">${iconImg("account")} Users</button>` : ""}
          ${isSiteAdmin ? `<button class="admin-tab" type="button" role="tab" aria-selected="false" data-tab="taxonomy">${iconImg("filter")} Categories</button>` : ""}
          ${isAdmin ? `<button class="admin-tab" type="button" role="tab" aria-selected="false" data-tab="add-app">${iconImg("upload")} Add App</button>` : ""}
        </div>

        <div class="admin-tab-content" id="admin-tab-content">
          ${renderAdminSubmissions(submissions)}
        </div>
      </div>
    </div>
  `;

  // Tab switching
  adminView.querySelectorAll(".admin-tab").forEach(tab => {
    tab.addEventListener("click", async () => {
      adminView.querySelectorAll(".admin-tab").forEach(t => {
        t.classList.remove("active");
        t.setAttribute("aria-selected", "false");
      });
      tab.classList.add("active");
      tab.setAttribute("aria-selected", "true");
      const panel = document.getElementById("admin-tab-content");

      switch (tab.dataset.tab) {
        case "submissions": panel.innerHTML = renderAdminSubmissions(submissions); break;
        case "edit-requests": panel.innerHTML = renderAdminEditRequests(editRequests); break;
        case "reports": panel.innerHTML = renderAdminReports(reports); break;
        case "role-applications": panel.innerHTML = renderAdminRoleApplications(roleApplications); break;
        case "users": panel.innerHTML = renderAdminUsers(users); break;
        case "taxonomy": panel.innerHTML = renderAdminTaxonomy(); break;
        case "add-app": panel.innerHTML = renderAdminAddApp(); break;
      }
      attachAdminHandlers(tab.dataset.tab);
    });
  });

  attachAdminHandlers("submissions");
}

function renderAdminSubmissions(submissions) {
  if (!submissions.length) return `<p class="admin-empty">No submissions yet.</p>`;

  const statusFilters = `
    <div class="sub-filters">
      <button class="sub-filter-btn active" data-filter="all">All (${submissions.length})</button>
      <button class="sub-filter-btn" data-filter="pending">Pending (${submissions.filter(s => s.status === "pending").length})</button>
      <button class="sub-filter-btn" data-filter="changes_requested">Changes Requested (${submissions.filter(s => s.status === "changes_requested").length})</button>
      <button class="sub-filter-btn" data-filter="approved">Approved (${submissions.filter(s => s.status === "approved").length})</button>
      <button class="sub-filter-btn" data-filter="rejected">Rejected (${submissions.filter(s => s.status === "rejected").length})</button>
    </div>
  `;

  const cards = submissions.map(sub => {
    const statusIcon = statusIconFor(sub.status);
    const statusLabel = sub.status === "changes_requested" ? "Changes Requested" : (sub.status || "unknown").charAt(0).toUpperCase() + (sub.status || "unknown").slice(1);
    const canAct = sub.status === "pending" || sub.status === "changes_requested";
    const dateFormatted = (sub.createdAt || sub.timestamp) ? new Date(sub.createdAt || sub.timestamp).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—";
    const hasTechnicalSpecs = (sub.installMethods && sub.installMethods.length > 0) || sub.systemRequirements || sub.comparisonData;

    return `
    <div class="admin-card sub-review-card" data-id="${esc(sub.id)}" data-status="${esc(sub.status)}">
      <div class="sub-card-header">
        <div class="sub-card-identity">
          ${sub.logo ? `<img class="sub-review-logo" src="${escUrl(sub.logo)}" alt="${esc(sub.name)}" onerror="this.style.display='none'">` : `<div class="sub-review-logo-fallback">${esc((sub.name || "?").charAt(0).toUpperCase())}</div>`}
          <div class="sub-card-titles">
            <div class="sub-card-title-row">
              <h3 class="sub-app-name">${esc(sub.name || "(No name)")}</h3>
              <span class="sub-status-badge sub-status-${esc(sub.status || "unknown")}">${statusIcon} ${statusLabel}</span>
            </div>
            <div class="sub-card-meta-row">
              <span class="badge badge-role">${esc(categoryDisplayText(sub) || "—")}</span>
              ${sub.version ? `<span class="sub-meta-pill">v${esc(sub.version)}</span>` : ""}
              ${sub.license ? `<span class="sub-meta-pill">${esc(sub.license)}</span>` : ""}
              <span class="admin-card-date">${dateFormatted}</span>
            </div>
          </div>
        </div>

        <div class="sub-submitter-badge">
          <div class="sub-submitter-info">
            <span class="sub-submitter-label">Submitted by</span>
            <span class="sub-submitter-uid" title="${esc(sub.userId || "")}">${esc(sub.userId ? sub.userId.slice(0, 10) + "…" : "Anonymous")}</span>
            ${isSiteAdmin && (sub.userEmail || sub.submitterEmail) ? `<span class="sub-submitter-email">(${esc(sub.userEmail || sub.submitterEmail)})</span>` : ""}
          </div>
          ${isSiteAdmin && sub.userId ? `<button type="button" class="btn btn-sm btn-secondary sub-lookup-user-btn" data-uid="${esc(sub.userId)}" title="Lookup submitter profile">${iconImg("account")} Lookup</button>` : ""}
        </div>
      </div>

      <div class="sub-card-body">
        <div class="sub-card-primary">
          <div class="sub-desc-box">
            <p class="sub-short-desc">${esc(sub.description || "No description provided.")}</p>
            ${sub.fullDescription && sub.fullDescription !== sub.description ? `
              <div class="sub-full-desc">
                <details class="sub-details-toggle">
                  <summary class="sub-desc-toggle">Full Description</summary>
                  <div class="sub-full-desc-text">${esc(sub.fullDescription)}</div>
                </details>
              </div>
            ` : ""}
          </div>

          ${sub.uses ? `
            <div class="sub-callout sub-uses-callout">
              <div class="sub-callout-icon">${iconImg("info")}</div>
              <div class="sub-callout-content">
                <strong>Uses &amp; Problem Solved</strong>
                <p>${esc(sub.uses)}</p>
              </div>
            </div>
          ` : ""}

          ${(sub.features || []).length ? `
            <div class="sub-features-panel">
              <span class="sub-section-title">Key Features</span>
              <ul class="sub-features-checklist">
                ${sub.features.map(f => `<li><span class="feat-check">✓</span> ${esc(f)}</li>`).join("")}
              </ul>
            </div>
          ` : ""}

          ${(sub.screenshots || []).length ? `
            <div class="sub-screenshots-panel">
              <span class="sub-section-title">Screenshots (${sub.screenshots.length})</span>
              <div class="sub-screenshots-strip">
                ${sub.screenshots.map((s, idx) => `
                  <a href="${escUrl(s)}" target="_blank" rel="noopener" class="sub-screenshot-thumb-wrap" title="View screenshot ${idx + 1}">
                    <img src="${escUrl(s)}" alt="Screenshot ${idx + 1}" class="sub-screenshot-thumb" loading="lazy">
                  </a>
                `).join("")}
              </div>
            </div>
          ` : ""}
        </div>

        <div class="sub-card-sidebar">
          <div class="sub-links-group">
            ${sub.download ? `<a href="${esc(sub.download)}" target="_blank" rel="noopener" class="sub-link-chip download">${iconImg("download")} Download</a>` : ""}
            ${sub.source ? `<a href="${esc(sub.source)}" target="_blank" rel="noopener" class="sub-link-chip source">${iconImg("link")} Source Code</a>` : ""}
            ${sub.website ? `<a href="${esc(sub.website)}" target="_blank" rel="noopener" class="sub-link-chip website">${iconImg("globe")} Website</a>` : ""}
            ${sub.docs ? `<a href="${esc(sub.docs)}" target="_blank" rel="noopener" class="sub-link-chip docs">${iconImg("docs")} Documentation</a>` : ""}
          </div>

          <div class="sub-specs-table">
            ${sub.alternative ? `
              <div class="sub-spec-row">
                <span class="sub-spec-key">Alternative to</span>
                <span class="sub-spec-val">${esc(sub.alternative)}</span>
              </div>` : ""}
            ${(sub.platforms || []).length ? `
              <div class="sub-spec-row">
                <span class="sub-spec-key">Platforms</span>
                <span class="sub-spec-val">${sub.platforms.map(p => `<span class="platform-tag">${platformIcon(p)} ${esc(p)}</span>`).join(" ")}</span>
              </div>` : ""}
            ${sub.developer ? `
              <div class="sub-spec-row">
                <span class="sub-spec-key">Developer</span>
                <span class="sub-spec-val">${sub.developerUrl ? `<a href="${esc(sub.developerUrl)}" target="_blank" rel="noopener">${esc(sub.developer)}</a>` : esc(sub.developer)}</span>
              </div>` : ""}
            ${sub.maintainer ? `
              <div class="sub-spec-row">
                <span class="sub-spec-key">Maintainer</span>
                <span class="sub-spec-val">${esc(sub.maintainer)}</span>
              </div>` : ""}
            ${sub.fileSize ? `
              <div class="sub-spec-row">
                <span class="sub-spec-key">File Size</span>
                <span class="sub-spec-val">${esc(sub.fileSize)}</span>
              </div>` : ""}
          </div>

          ${(sub.tags || []).length ? `
            <div class="sub-tags-wrap">
              ${sub.tags.map(t => `<span class="card-tag">${esc(t)}</span>`).join(" ")}
            </div>
          ` : ""}
        </div>
      </div>

      ${hasTechnicalSpecs ? `
        <details class="sub-tech-details">
          <summary class="sub-tech-summary">${iconImg("settings")} Technical Specifications &amp; Requirements</summary>
          <div class="sub-tech-content">
            ${sub.installMethods && sub.installMethods.length ? `
              <div class="sub-tech-group">
                <span class="sub-tech-title">Installation Methods</span>
                <div class="sub-tech-install-list">
                  ${sub.installMethods.map(m => `<code><span class="install-method-label">${esc(m.label)}:</span> ${esc(m.command)}</code>`).join("")}
                </div>
              </div>` : ""}
            ${sub.systemRequirements ? `
              <div class="sub-tech-group">
                <span class="sub-tech-title">System Requirements</span>
                <p class="sub-tech-text">${esc(sub.systemRequirements)}</p>
              </div>` : ""}
            ${sub.comparisonData ? `
              <div class="sub-tech-group">
                <span class="sub-tech-title">Comparison Table</span>
                ${formatComparisonDataDiff(sub.comparisonData)}
              </div>` : ""}
          </div>
        </details>
      ` : ""}

      ${sub.updatedAt ? `<div class="sub-updated-meta">Last updated: ${new Date(sub.updatedAt).toLocaleString()}</div>` : ""}

      ${sub.status === "changes_requested" && sub.changesComment ? `
        <div class="sub-review-feedback">
          <strong>${iconImg("edit")} Requested changes:</strong> ${esc(sub.changesComment)}
        </div>
      ` : ""}
      ${sub.status === "rejected" && sub.rejectReason ? `
        <div class="sub-review-feedback sub-review-rejected">
          <strong>${iconImg("alert")} Rejection reason:</strong> ${esc(sub.rejectReason)}
        </div>
      ` : ""}

      <div class="sub-comments-section" id="sub-comments-${esc(sub.id)}">
        <div class="sub-comments-loading">Loading comments…</div>
      </div>

      ${currentUser ? `
        <div class="sub-comment-form">
          <input type="text" class="sub-comment-input" data-sub-id="${esc(sub.id)}" placeholder="Add a review comment…" maxlength="500">
          <button type="button" class="btn btn-sm btn-secondary sub-comment-btn" data-sub-id="${esc(sub.id)}">Comment</button>
        </div>
      ` : ""}

      ${canAct ? `
        <div class="admin-card-actions">
          <button type="button" class="btn btn-primary btn-sm admin-approve-sub" data-id="${esc(sub.id)}">✓ Accept &amp; Publish</button>
          <button type="button" class="btn btn-warning btn-sm admin-request-changes-sub" data-id="${esc(sub.id)}">↺ Ask Changes</button>
          <button type="button" class="btn btn-danger btn-sm admin-reject-sub" data-id="${esc(sub.id)}">✕ Reject</button>
        </div>
      ` : ""}
    </div>
    `;
  }).join("");

  return statusFilters + `<div class="sub-review-list">${cards}</div>`;
}

function renderAdminEditRequests(editRequests) {
  if (!editRequests.length) return `<p class="admin-empty">No open edit requests.</p>`;
  return editRequests.map(er => {
    const changedFields = Object.keys(er.changes || {}).filter(k => k !== "reason");
    return `
      <div class="admin-card" data-id="${esc(er.id)}">
        <div class="admin-card-header">
          <strong>App: ${esc(er.appId)}</strong>
          <span class="changelog-type changelog-status-open">${statusIconFor("open")} open</span>
          <span class="admin-card-date">${new Date(er.createdAt).toLocaleDateString()}</span>
        </div>
        <div class="changelog-tags">
          ${changedFields.map(f => `<span class="changelog-field-tag">${esc(FIELD_LABELS[f] || f)}</span>`).join("")}
          <button class="btn btn-sm btn-secondary changelog-diff-toggle er-diff-toggle" data-er-id="${esc(er.id)}" data-app-id="${esc(er.appId)}" data-changes="${encodeURIComponent(JSON.stringify(er.changes || {}))}">${iconImg("edit")} View Changes (${changedFields.length})</button>
        </div>
        <div class="changelog-diff-panel er-diff-container" id="er-diff-${esc(er.id)}"></div>
        ${er.changes?.reason ? `<p class="changelog-message" style="font-style:italic;color:var(--text-2);padding-left:10px;border-left:2px solid var(--border-2);">"${esc(er.changes.reason)}"</p>` : ""}
        <div class="admin-card-actions">
          <button class="btn btn-primary btn-sm admin-merge-er" data-id="${esc(er.id)}">Merge</button>
          <button class="btn btn-secondary btn-sm admin-approve-er" data-id="${esc(er.id)}">Approve</button>
          <button class="btn btn-secondary btn-sm admin-reject-er" data-id="${esc(er.id)}">Reject</button>
        </div>
      </div>`;
  }).join("");
}

function renderAdminRoleApplications(applications) {
  if (!applications.length) return `<p class="admin-empty">No pending role applications.</p>`;
  return `
    <div class="role-application-admin-list">
      ${applications.map(app => {
        const date = app.createdAt ? new Date(app.createdAt).toLocaleString() : "Unknown date";
        return `
          <div class="admin-card role-application-card" data-id="${esc(app.id)}">
            <div class="admin-card-header">
              <strong>${esc(app.displayName || app.uid || "Unknown user")}</strong>
              <span class="badge badge-role">${esc(roleApplicationTitle(app.targetRole))}</span>
              <span class="badge badge-status-${esc(app.status || "pending")}">${esc(app.status || "pending")}</span>
              <span class="admin-card-date">${esc(date)}</span>
            </div>
            <p class="admin-card-desc">${esc(app.message || "No application message provided.")}</p>
            <div class="admin-card-meta">
              <span>Current role: ${esc(roleLabel(app.currentRole || "user"))}</span>
              <span>Reputation: ${Number(app.reputationScore || 0)}</span>
              <span>Approved apps: ${Number(app.approvedAppSubmissions || 0)}</span>
              <span>Moderation actions: ${Number(app.moderationActions || 0)}</span>
              ${app.email ? `<span>Email: ${esc(app.email)}</span>` : ""}
            </div>
            <div class="admin-card-actions">
              <a href="/profile/${esc(app.uid)}" class="btn btn-secondary btn-sm role-app-profile-link">View Profile</a>
              <button class="btn btn-primary btn-sm role-app-approve-btn" data-id="${esc(app.id)}" data-target-role="${esc(app.targetRole)}">Approve</button>
              <button class="btn btn-danger btn-sm role-app-reject-btn" data-id="${esc(app.id)}">Reject</button>
            </div>
          </div>`;
      }).join("")}
    </div>`;
}

function renderAdminUsers(users) {
  return `
    <div class="admin-users-list">
      ${users.map(u => `
        <div class="admin-user-card" data-uid="${esc(u.uid)}">
          <div class="admin-user-header">
            ${u.photoURL ? `<img class="admin-user-avatar" src="${escUrl(u.photoURL)}" alt="" referrerpolicy="no-referrer">` : `<div class="admin-user-avatar-fallback">${esc((u.displayName || "U").charAt(0))}</div>`}
            <div class="admin-user-info">
              <span class="admin-user-name">${esc(u.displayName)} ${verifiedBadge(u)}</span>
              <span class="admin-user-email">${esc(u.email)}</span>
            </div>
          </div>
          <div class="admin-user-controls">
            <select class="admin-role-select" data-uid="${esc(u.uid)}">
              ${["user","contributor","maintainer","admin","openlib-team"].map(r =>
                `<option value="${r}" ${u.role === r ? "selected" : ""}>${r}</option>`
              ).join("")}
            </select>
            <button class="btn btn-sm ${u.verified ? 'btn-active' : 'btn-secondary'} admin-toggle-verified" data-uid="${esc(u.uid)}" data-verified="${u.verified}">
              ${u.verified ? "✓ Verified" : "Verify"}
            </button>
            <button class="btn btn-sm ${u.teamAccount ? 'btn-active' : 'btn-secondary'} admin-toggle-team" data-uid="${esc(u.uid)}" data-team="${u.teamAccount}">
              ${u.teamAccount ? `${iconImg("account")} Team` : "Set Team"}
            </button>
          </div>
        </div>
      `).join("")}
    </div>`;
}

function taxonomySubcategoryKey(category, subcategory) {
  return `${category}\u001f${subcategory}`;
}

function getTaxonomyUsageCounts() {
  return apps.reduce((counts, app) => {
    if (!app.category) return counts;
    const subcategory = appSubcategory(app);
    counts.categories.set(app.category, (counts.categories.get(app.category) || 0) + 1);
    const key = taxonomySubcategoryKey(app.category, subcategory);
    counts.subcategories.set(key, (counts.subcategories.get(key) || 0) + 1);
    return counts;
  }, { categories: new Map(), subcategories: new Map() });
}

function renderAdminTaxonomy() {
  const usage = getTaxonomyUsageCounts();
  const categoryCards = CATEGORY_GROUPS.map(group => {
    const categoryCount = usage.categories.get(group.name) || 0;
    const subcategories = getSubcategoriesForCategory(group.name);
    return `
      <div class="taxonomy-card" data-category="${escAttr(group.name)}">
        <div class="taxonomy-card-header">
          <div class="taxonomy-card-title">
            <strong>${esc(group.name)}</strong>
            <span>${categoryCount} app${categoryCount === 1 ? "" : "s"}</span>
          </div>
          <button type="button" class="taxonomy-icon-action taxonomy-delete-category" data-category="${escAttr(group.name)}" title="Delete category" aria-label="Delete ${escAttr(group.name)}">
            ${iconImg("cancel")} Delete
          </button>
        </div>

        <form class="taxonomy-subcategory-form" data-category="${escAttr(group.name)}">
          <input type="text" name="subcategory" maxlength="80" placeholder="New subcategory" aria-label="New subcategory for ${escAttr(group.name)}">
          <button type="submit" class="taxonomy-add-action">Add</button>
        </form>

        <div class="taxonomy-subcategory-list">
          ${subcategories.map(subcategory => {
            const subcategoryCount = usage.subcategories.get(taxonomySubcategoryKey(group.name, subcategory)) || 0;
            const isGeneral = taxonomyLabelsEqual(subcategory, GENERAL_SUBCATEGORY);
            return `
              <div class="taxonomy-subcategory-row${isGeneral ? " is-fixed" : ""}">
                <span class="taxonomy-subcategory-name">${esc(subcategory)}</span>
                <span class="taxonomy-count">${subcategoryCount} app${subcategoryCount === 1 ? "" : "s"}</span>
                ${isGeneral
                  ? `<span class="taxonomy-fixed-label">Default</span>`
                  : `<button type="button" class="taxonomy-row-action taxonomy-delete-subcategory" data-category="${escAttr(group.name)}" data-subcategory="${escAttr(subcategory)}" title="Delete subcategory" aria-label="Delete ${escAttr(subcategory)}">${iconImg("cancel")}</button>`}
              </div>`;
          }).join("")}
        </div>
      </div>`;
  }).join("");

  return `
    <div class="taxonomy-manager">
      <div class="admin-card taxonomy-create-card">
        <div class="taxonomy-create-header">
          <div>
            <strong>New Category</strong>
            <span>${CATEGORY_GROUPS.length} active categor${CATEGORY_GROUPS.length === 1 ? "y" : "ies"}</span>
          </div>
        </div>
        <form id="taxonomy-category-form" class="taxonomy-category-form">
          <div class="taxonomy-create-grid">
            <div class="form-group">
              <label for="taxonomy-category-name">Category name</label>
              <input type="text" id="taxonomy-category-name" maxlength="80" required placeholder="Developer Tools">
            </div>
            <div class="form-group">
              <label for="taxonomy-category-subcategories">Subcategories <span class="optional">(comma separated)</span></label>
              <input type="text" id="taxonomy-category-subcategories" maxlength="400" placeholder="IDEs, API Tools, DevOps">
            </div>
            <button type="submit" class="btn btn-primary taxonomy-create-action">Create</button>
          </div>
          <div class="form-msg" role="alert"></div>
        </form>
      </div>

      <div class="taxonomy-list">
        ${categoryCards}
      </div>
    </div>`;
}

function renderAdminAddApp() {
  return `
    <form id="admin-add-app-form" class="admin-form admin-form-full">
      <!-- ── Section: Basic Info ── -->
      <fieldset class="admin-fieldset">
        <legend class="admin-fieldset-legend">Basic Info</legend>
        <div class="form-row">
          <div class="form-group"><label for="aa-name">App Name <span class="required">*</span></label><input type="text" id="aa-name" required maxlength="100" placeholder="e.g. Inkscape"></div>
          <div class="form-group"><label for="aa-alternative">Alternative to <span class="required">*</span> <span class="optional">(comma separated)</span></label><input type="text" id="aa-alternative" required maxlength="200" placeholder="e.g. WhatsApp, Telegram"></div>
        </div>
        <div class="category-picker-panel">
          <div class="form-row category-picker-row">
            <div class="form-group"><label for="aa-category">Category <span class="required">*</span></label>
              <select id="aa-category" required>
                ${categoryOptionsHtml("— Pick —")}
              </select>
            </div>
            <div class="form-group"><label for="aa-subcategory">Subcategory <span class="optional">(defaults to General)</span></label>
              <select id="aa-subcategory" disabled>
                <option value="">— Pick a category first —</option>
              </select>
            </div>
          </div>
        </div>
        <div class="form-group">
          <label for="aa-logo">Logo <span class="optional">(URL or upload — .jpg, .jpeg, .png, .webp, .svg)</span></label>
          <div class="logo-input-group">
            <input type="url" id="aa-logo" placeholder="https://…/logo.png" class="logo-url-input">
            <span class="logo-or">or</span>
            <label class="logo-upload-label" for="aa-logo-file">${iconImg("upload")} Upload</label>
            <input type="file" id="aa-logo-file" accept=".jpg,.jpeg,.png,.webp,.svg" class="logo-file-input">
            <span class="logo-file-name" id="aa-logo-filename"></span>
          </div>
        </div>
        <div class="form-group"><label for="aa-description">Short Description <span class="required">*</span></label><textarea id="aa-description" rows="2" required maxlength="300" placeholder="One-sentence app description."></textarea></div>
        <div class="form-group"><label for="aa-full-description">Full Description <span class="optional">(optional)</span></label><textarea id="aa-full-description" rows="4" maxlength="5000" placeholder="Detailed description with features, highlights, who it's for…"></textarea></div>
        <div class="form-group"><label for="aa-uses">Uses / Problem it solves <span class="required">*</span></label><textarea id="aa-uses" rows="2" required maxlength="300" placeholder="What specific problem does this app solve?"></textarea></div>
      </fieldset>

      <!-- ── Section: Links ── -->
      <fieldset class="admin-fieldset">
        <legend class="admin-fieldset-legend">Links</legend>
        <div class="form-row">
          <div class="form-group" id="aa-download-group"><label for="aa-download"><span id="aa-download-label">Download URL</span> <span class="required" id="aa-download-required">*</span></label><input type="url" id="aa-download" required placeholder="https://appname.org/download"></div>
          <div class="form-group"><label for="aa-source">Source URL <span class="required">*</span></label><input type="url" id="aa-source" required placeholder="https://github.com/…"></div>
        </div>
        <div class="form-row">
          <div class="form-group" id="aa-website-group"><label for="aa-website"><span id="aa-website-label">Website URL</span> <span class="optional" id="aa-website-optional">(optional)</span><span class="required initially-hidden" id="aa-website-required">*</span></label><input type="url" id="aa-website" placeholder="https://appname.org"></div>
          <div class="form-group"><label for="aa-docs">Docs URL <span class="optional">(optional)</span></label><input type="url" id="aa-docs" placeholder="https://docs.appname.org"></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="aa-youtube">YouTube Video <span class="optional">(optional)</span></label><input type="url" id="aa-youtube" placeholder="https://youtube.com/watch?v=…"></div>
        </div>
      </fieldset>

      <!-- ── Section: Developer Info ── -->
      <fieldset class="admin-fieldset">
        <legend class="admin-fieldset-legend">Developer Info</legend>
        <div class="form-row">
          <div class="form-group"><label for="aa-maintainer">Maintainer Type <span class="required">*</span></label>
            <select id="aa-maintainer" required>
              <option value="individual">Individual</option>
              <option value="organization">Organization</option>
              <option value="admin">Admin / OpenLib Team</option>
            </select>
          </div>
          <div class="form-group"><label for="aa-developer">Developer Name <span class="optional">(optional)</span></label><input type="text" id="aa-developer" maxlength="100" placeholder="e.g. OBS Project"></div>
        </div>
        <div class="form-group"><label for="aa-developer-url">Developer URL <span class="optional">(optional)</span></label><input type="url" id="aa-developer-url" placeholder="https://github.com/developer"></div>
      </fieldset>

      <!-- ── Section: Metadata ── -->
      <fieldset class="admin-fieldset">
        <legend class="admin-fieldset-legend">Metadata</legend>
        <div class="form-row">
          <div class="form-group"><label for="aa-version">Version <span class="optional">(optional)</span></label><input type="text" id="aa-version" maxlength="30" placeholder="e.g. 3.4.1"></div>
          <div class="form-group"><label for="aa-license">License <span class="required">*</span></label>
            <select id="aa-license" required>
              <option value="">— Select —</option>
              <option value="MIT">MIT</option>
              <option value="GPL-3.0">GPL-3.0</option>
              <option value="GPL-2.0">GPL-2.0</option>
              <option value="Apache-2.0">Apache-2.0</option>
              <option value="BSD-3-Clause">BSD-3-Clause</option>
              <option value="BSD-2-Clause">BSD-2-Clause</option>
              <option value="MPL-2.0">MPL-2.0</option>
              <option value="AGPL-3.0">AGPL-3.0</option>
              <option value="LGPL-3.0">LGPL-3.0</option>
              <option value="ISC">ISC</option>
              <option value="Unlicense">Unlicense</option>
              <option value="Proprietary">Proprietary</option>
              <option value="Other">Other</option>
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="aa-filesize">File Size <span class="optional">(optional)</span></label><input type="text" id="aa-filesize" maxlength="30" placeholder="e.g. 45 MB"></div>
          <div class="form-group"><label for="aa-tags">Tags <span class="optional">(comma-separated)</span></label><input type="text" id="aa-tags" maxlength="200" placeholder="privacy, encryption, chat"></div>
        </div>
        <div class="form-group"><label for="aa-features">Key Features <span class="optional">(one per line)</span></label><textarea id="aa-features" rows="4" maxlength="2000" placeholder="Live streaming&#10;Audio mixing&#10;Multi-scene support"></textarea></div>
      </fieldset>

      <!-- ── Section: Media ── -->
      <fieldset class="admin-fieldset">
        <legend class="admin-fieldset-legend">Media</legend>
        <div class="form-group">
          <label for="aa-screenshots">Screenshots <span class="optional">(upload files or paste URLs)</span></label>
          <div class="screenshot-upload-area" id="aa-screenshot-area">
            <div class="screenshot-previews" id="aa-screenshot-previews"></div>
            <div class="screenshot-controls">
              <label class="btn btn-secondary btn-sm screenshot-upload-btn" for="aa-screenshot-files">${iconImg("upload")} Upload Images</label>
              <input type="file" id="aa-screenshot-files" accept=".jpg,.jpeg,.png,.webp" multiple class="screenshot-file-input">
              <span class="screenshot-hint">JPG, PNG, WebP · Max 5 MB each · Up to 8 screenshots</span>
            </div>
            <div class="screenshot-url-fallback">
              <details>
                <summary class="screenshot-url-toggle">Or paste URLs manually</summary>
                <textarea id="aa-screenshots" rows="3" maxlength="2000" placeholder="https://…/screenshot1.png&#10;https://…/screenshot2.png"></textarea>
              </details>
            </div>
          </div>
        </div>
      </fieldset>

      <!-- ── Section: Comparison ── -->
      <fieldset class="admin-fieldset">
        <legend class="admin-fieldset-legend">Comparison Table <span class="optional">(optional)</span></legend>
        <p class="comp-editor-hint">Build a manual feature comparison between this app and alternatives. Use ✔/✖ for booleans, Text for free input, — for N/A.</p>
        <div id="aa-comparison-editor"></div>
        <button type="button" class="btn btn-sm btn-secondary" id="aa-comp-init" style="margin-top:6px">+ Create Comparison Table</button>
      </fieldset>

      <!-- ── Section: System & Installation ── -->
      <fieldset class="admin-fieldset">
        <legend class="admin-fieldset-legend">System &amp; Installation</legend>
        <div class="form-group">
          <label>Supported Platforms <span class="required">*</span></label>
          <div class="checkbox-group">
            <label class="checkbox-label"><input type="checkbox" name="aa-platforms" value="Linux"> ${platformIcon("Linux")} Linux</label>
            <label class="checkbox-label"><input type="checkbox" name="aa-platforms" value="Windows"> ${platformIcon("Windows")} Windows</label>
            <label class="checkbox-label"><input type="checkbox" name="aa-platforms" value="macOS"> ${platformIcon("macOS")} macOS</label>
            <label class="checkbox-label"><input type="checkbox" name="aa-platforms" value="Android"> ${platformIcon("Android")} Android</label>
            <label class="checkbox-label"><input type="checkbox" name="aa-platforms" value="iOS"> ${platformIcon("iOS")} iOS</label>
            <label class="checkbox-label"><input type="checkbox" name="aa-platforms" value="Web"> ${platformIcon("Web")} Web</label>
          </div>
          <span class="web-only-label initially-hidden" id="aa-web-only-badge">${iconImg("globe")} Web-only app detected</span>
          <p class="web-only-hint initially-hidden" id="aa-web-only-hint">This app runs in the browser — users will open it instead of downloading.<br><span class="web-only-preview-hint">Detail page button will show "Open App" instead of "Download"</span></p>
        </div>
        <div class="form-group"><label for="aa-install-methods">Installation Methods <span class="optional">(one per line: label | command or URL)</span></label><textarea id="aa-install-methods" rows="3" maxlength="2000" placeholder="apt | sudo apt install appname&#10;brew | brew install appname&#10;winget | winget install AppName"></textarea></div>
        <div class="form-group"><label for="aa-sysreq">System Requirements <span class="optional">(optional)</span></label><textarea id="aa-sysreq" rows="2" maxlength="1000" placeholder="RAM: 4 GB minimum&#10;Storage: 500 MB&#10;OS: Windows 10+, macOS 11+"></textarea></div>
      </fieldset>

      <!-- ── Section: Admin / Moderation ── -->
      <fieldset class="admin-fieldset admin-fieldset-mod">
        <legend class="admin-fieldset-legend">${iconImg("settings")} Admin Controls</legend>
        <div class="form-row">
          <div class="form-group"><label for="aa-added-by">Added By <span class="required">*</span></label>
            <select id="aa-added-by" required>
              <option value="openlib" selected>OpenLib (Official)</option>
              <option value="admin">Admin (current user)</option>
              <option value="user">Specific User</option>
              <option value="organization">Organization</option>
            </select>
          </div>
          <div class="form-group" id="aa-owner-id-group" style="display:none;">
            <label for="aa-owner-id">Owner UID / Org ID</label>
            <input type="text" id="aa-owner-id" maxlength="128" placeholder="User UID or Organization ID">
          </div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="aa-visibility">Visibility</label>
            <select id="aa-visibility">
              <option value="active" selected>Public (Active)</option>
              <option value="restricted">Restricted</option>
            </select>
          </div>
          <div class="form-group"><label for="aa-verified">Open-Source Verified</label>
            <select id="aa-verified">
              <option value="true" selected>Yes</option>
              <option value="false">No</option>
            </select>
          </div>
        </div>
      </fieldset>

      <div class="form-msg" role="alert"></div>
      <div class="admin-form-actions">
        <button type="submit" class="btn btn-primary btn-lg">${iconImg("upload")} Publish App (Admin)</button>
        <button type="reset" class="btn btn-secondary">Reset Form</button>
      </div>
    </form>`;
}

// ── Admin Reports Tab ────────────────────────────────────────────────────────
function renderAdminReports(reports) {
  if (!reports.length) return `<p class="admin-empty">No reports submitted yet.</p>`;

  const statusFilters = `
    <div class="sub-filters">
      <button class="sub-filter-btn active" data-filter="all">All (${reports.length})</button>
      <button class="sub-filter-btn" data-filter="pending">Pending (${reports.filter(r => r.status === "pending").length})</button>
      <button class="sub-filter-btn" data-filter="under_review">Under Review (${reports.filter(r => r.status === "under_review").length})</button>
      <button class="sub-filter-btn" data-filter="resolved">Resolved (${reports.filter(r => r.status === "resolved").length})</button>
      <button class="sub-filter-btn" data-filter="rejected">Rejected (${reports.filter(r => r.status === "rejected").length})</button>
    </div>`;

  const cards = reports.map(r => {
    const statusIcon = statusIconFor(r.status);
    const statusLabel = r.status === "under_review" ? "Under Review" : (r.status || "unknown").charAt(0).toUpperCase() + (r.status || "unknown").slice(1);
    const canAct = r.status === "pending" || r.status === "under_review";
    const date = (r.createdAt || r.timestamp) ? new Date(r.createdAt || r.timestamp).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
    const reportedApp = apps.find(a => a.id === r.appId);
    const appModStatus = reportedApp?.moderationStatus || "active";

    return `
      <div class="report-card" data-report-id="${esc(r.id)}" data-status="${esc(r.status)}">
        <div class="report-card-header">
          <div class="report-card-title">
            <span class="report-status-icon">${statusIcon}</span>
            <strong>${esc(r.appName || r.appId)}</strong>
            <span class="badge badge-role">${esc(statusLabel)}</span>
            ${appModStatus !== "active" ? `<span class="badge badge-mod-${esc(appModStatus)}">${iconImg("alert")} ${appModStatus === "restricted" ? "Restricted" : "Removed"}</span>` : ""}
          </div>
          <span class="report-card-date">${date}</span>
        </div>
        <div class="report-card-body">
          <div class="report-field"><span class="report-field-label">Reason:</span> <span class="report-field-value">${esc(r.reason)}</span></div>
          <div class="report-field"><span class="report-field-label">Details:</span> <span class="report-field-value">${esc(r.details || "No additional details")}</span></div>
          <div class="report-field"><span class="report-field-label">Reporter:</span> <span class="report-field-value">${esc(r.userId ? r.userId.slice(0, 12) + "…" : "Anonymous")}</span> ${isSiteAdmin ? `<button class="btn btn-secondary btn-xs report-lookup-user" data-uid="${esc(r.userId || "")}">${iconImg("account")} Lookup</button>` : ""}</div>
          <div class="report-field"><span class="report-field-label">App:</span> <a href="/app/${esc(r.appId)}" class="report-app-link">${esc(r.appName || r.appId)} →</a></div>
          ${r.adminNotes ? `<div class="report-field"><span class="report-field-label">Admin Notes:</span> <span class="report-field-value">${esc(r.adminNotes)}</span></div>` : ""}
          ${r.resolvedBy ? `<div class="report-field"><span class="report-field-label">Resolved by:</span> <span class="report-field-value">${esc(r.resolvedBy)}</span></div>` : ""}
        </div>
        ${canAct ? `
        <div class="report-card-actions">
          <div class="report-actions-row">
            <button class="btn btn-primary btn-sm report-resolve-btn" data-id="${esc(r.id)}">${iconImg("verified")} Resolve</button>
            <button class="btn btn-secondary btn-sm report-reject-btn" data-id="${esc(r.id)}">${iconImg("alert")} Reject</button>
            <button class="btn btn-secondary btn-sm report-review-btn" data-id="${esc(r.id)}">${iconImg("info")} Mark Under Review</button>
          </div>
          <div class="report-enforcement-row">
            <span class="report-enforcement-label">Enforcement:</span>
            <button class="btn btn-warning btn-sm report-restrict-btn" data-app-id="${esc(r.appId)}" data-app-name="${esc(r.appName || r.appId)}">${iconImg("alert")} Restrict App</button>
            <button class="btn btn-danger btn-sm report-remove-btn" data-app-id="${esc(r.appId)}" data-app-name="${esc(r.appName || r.appId)}">${iconImg("alert")} Remove App</button>
            <button class="btn btn-secondary btn-sm report-suspend-btn" data-app-id="${esc(r.appId)}" data-app-name="${esc(r.appName || r.appId)}">${iconImg("time")} Timed Suspension</button>
            ${appModStatus !== "active" ? `<button class="btn btn-secondary btn-sm report-restore-btn" data-app-id="${esc(r.appId)}" data-app-name="${esc(r.appName || r.appId)}">${iconImg("verified")} Restore App</button>` : ""}
          </div>
        </div>` : ""}
      </div>`;
  }).join("");

  return statusFilters + `<div class="report-cards">${cards}</div>`;
}

async function saveAdminTaxonomy(nextGroups) {
  const taxonomy = await updateOpenLibTaxonomy(nextGroups, currentUser.uid);
  setCategoryGroups(taxonomy.categories);
  populateCategorySelects();
  return taxonomy;
}

function refreshAdminTaxonomyPanel() {
  const panel = document.getElementById("admin-tab-content");
  if (!panel) return;
  panel.innerHTML = renderAdminTaxonomy();
  attachAdminHandlers("taxonomy");
}

function attachAdminHandlers(tab) {
  if (tab === "submissions") {
    // Status filter buttons
    document.querySelectorAll(".sub-filter-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".sub-filter-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        const filter = btn.dataset.filter;
        document.querySelectorAll(".sub-review-card").forEach(card => {
          if (filter === "all" || card.dataset.status === filter) {
            card.style.display = "";
          } else {
            card.style.display = "none";
          }
        });
      });
    });

    // Load comments for each submission
    document.querySelectorAll(".sub-review-card").forEach(card => {
      loadSubComments(card.dataset.id);
    });

    // Comment form handlers
    document.querySelectorAll(".sub-comment-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const input = document.querySelector(`.sub-comment-input[data-sub-id="${btn.dataset.subId}"]`);
        const text = input?.value.trim();
        if (!text) return;
        btn.disabled = true;
        try {
          await addSubmissionComment(btn.dataset.subId, text, currentUser);
          input.value = "";
          loadSubComments(btn.dataset.subId);
        } catch (err) { showToast(err.message); }
        btn.disabled = false;
      });
    });

    document.querySelectorAll(".admin-request-changes-sub").forEach(btn => {
      btn.addEventListener("click", async () => {
        const comment = await showInputModal("Describe the required changes for this submission:");
        if (!comment) return;
        btn.disabled = true;
        try {
          await requestChangesOnSubmission(btn.dataset.id, currentUser.uid, comment);
          btn.closest(".admin-card").remove();
          showToast("Requested changes on submission");
        } catch (err) { showToast(err.message); }
        btn.disabled = false;
      });
    });
    document.querySelectorAll(".admin-approve-sub").forEach(btn => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await approveSubmission(btn.dataset.id, currentUser.uid);
          btn.closest(".admin-card").remove();
          showToast("Submission approved & app created!");
          await loadApps({ force: true });
        } catch (err) { showToast(err.message); }
        btn.disabled = false;
      });
    });
    document.querySelectorAll(".admin-reject-sub").forEach(btn => {
      btn.addEventListener("click", async () => {
        const reason = await showInputModal("Reason for rejection:");
        if (!reason) return;
        btn.disabled = true;
        try {
          await rejectSubmission(btn.dataset.id, currentUser.uid, reason);
          btn.closest(".admin-card").remove();
          showToast("Submission rejected");
        } catch (err) { showToast(err.message); }
        btn.disabled = false;
      });
    });

    // Lookup submitter user record
    document.querySelectorAll(".sub-lookup-user-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const uid = btn.dataset.uid;
        if (!uid) { showToast("No submitter UID"); return; }
        btn.disabled = true;
        btn.textContent = "Loading…";
        try {
          const record = await getUserRecord(uid);
          if (record) {
            // [VULN-H FIX] Display in inline panel instead of alert() to prevent data capture
            showProfileLookupModal("Submitter Profile", record);
          } else {
            showToast("User record not found for UID: " + uid.slice(0, 12));
          }
        } catch (err) {
          console.error("[Admin] User lookup failed:", err);
          showToast("Lookup failed: " + err.message);
        }
        btn.disabled = false;
        btn.innerHTML = `${iconImg("account")} Lookup`;
      });
    });
  }

  if (tab === "edit-requests") {
    document.querySelectorAll(".admin-card .er-diff-toggle").forEach(btn => {
      btn.addEventListener("click", () => {
        toggleDiffView(btn.dataset.erId, btn.dataset.appId, btn.dataset.changes, btn);
      });
    });
    document.querySelectorAll(".admin-merge-er").forEach(btn => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await mergeEditRequest(btn.dataset.id, currentUser.uid);
          btn.closest(".admin-card").remove();
          showToast("Edit request merged!");
          await loadApps({ force: true });
        } catch (err) { showToast(err.message); }
        btn.disabled = false;
      });
    });
    document.querySelectorAll(".admin-approve-er").forEach(btn => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await approveEditRequest(btn.dataset.id, currentUser.uid);
          showToast("Edit request approved!");
        } catch (err) { showToast(err.message); }
        btn.disabled = false;
      });
    });
    document.querySelectorAll(".admin-reject-er").forEach(btn => {
      btn.addEventListener("click", async () => {
        const reason = await showInputModal("Reason for rejection:");
        if (!reason) return;
        btn.disabled = true;
        try {
          await rejectEditRequest(btn.dataset.id, currentUser.uid, reason);
          btn.closest(".admin-card").remove();
          showToast("Edit request rejected");
        } catch (err) { showToast(err.message); }
        btn.disabled = false;
      });
    });
  }

  if (tab === "users") {
    document.querySelectorAll(".admin-role-select").forEach(select => {
      select.addEventListener("change", async () => {
        try {
          await updateUserRole(select.dataset.uid, select.value, currentUser.uid);
          showToast("Role updated!");
        } catch (err) {
          showToast(err.message);
          showAdminDashboard();
        }
      });
    });
    document.querySelectorAll(".admin-toggle-verified").forEach(btn => {
      btn.addEventListener("click", async () => {
        const current = btn.dataset.verified === "true";
        try {
          await setAccountVerified(btn.dataset.uid, !current, currentUser.uid);
          showToast(current ? "Verification removed" : "Account verified!");
          showAdminDashboard();
        } catch (err) { showToast(err.message); }
      });
    });
    document.querySelectorAll(".admin-toggle-team").forEach(btn => {
      btn.addEventListener("click", async () => {
        const current = btn.dataset.team === "true";
        try {
          await setTeamAccount(btn.dataset.uid, !current, currentUser.uid);
          showToast(current ? "Team status removed" : "Marked as Team account!");
          showAdminDashboard();
        } catch (err) { showToast(err.message); }
      });
    });
  }

  if (tab === "role-applications") {
    document.querySelectorAll(".role-app-profile-link").forEach(link => {
      link.addEventListener("click", e => {
        e.preventDefault();
        navigateTo(link.getAttribute("href"));
      });
    });
    document.querySelectorAll(".role-app-approve-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const target = roleApplicationTitle(btn.dataset.targetRole);
        if (!confirm(`Approve this ${target} application?`)) return;
        btn.disabled = true;
        btn.textContent = "Approving…";
        try {
          await approveRoleApplication(btn.dataset.id, currentUser.uid);
          showToast(`${target} application approved`);
          showAdminDashboard();
        } catch (err) {
          showToast(err.message || "Could not approve application");
          btn.disabled = false;
          btn.textContent = "Approve";
        }
      });
    });
    document.querySelectorAll(".role-app-reject-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const reason = await showInputModal("Reason for rejecting this application:");
        if (!reason) return;
        btn.disabled = true;
        btn.textContent = "Rejecting…";
        try {
          await rejectRoleApplication(btn.dataset.id, currentUser.uid, reason);
          showToast("Role application rejected");
          showAdminDashboard();
        } catch (err) {
          showToast(err.message || "Could not reject application");
          btn.disabled = false;
          btn.textContent = "Reject";
        }
      });
    });
  }

  if (tab === "reports") {
    // Status filter buttons
    document.querySelectorAll(".sub-filter-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".sub-filter-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        const filter = btn.dataset.filter;
        document.querySelectorAll(".report-card").forEach(card => {
          card.style.display = (filter === "all" || card.dataset.status === filter) ? "" : "none";
        });
      });
    });

    // Resolve report
    document.querySelectorAll(".report-resolve-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const notes = await showInputModal("Resolution notes (optional):");
        btn.disabled = true;
        try {
          await updateReportStatus(btn.dataset.id, "resolved", currentUser.uid, notes || "");
          showToast("Report resolved");
          showAdminDashboard();
        } catch (err) { showToast(err.message); }
        btn.disabled = false;
      });
    });

    // Reject report
    document.querySelectorAll(".report-reject-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const notes = await showInputModal("Rejection reason:");
        if (!notes) return;
        btn.disabled = true;
        try {
          await updateReportStatus(btn.dataset.id, "rejected", currentUser.uid, notes);
          showToast("Report rejected");
          showAdminDashboard();
        } catch (err) { showToast(err.message); }
        btn.disabled = false;
      });
    });

    // Mark under review
    document.querySelectorAll(".report-review-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await updateReportStatus(btn.dataset.id, "under_review", currentUser.uid, "");
          showToast("Report marked as under review");
          showAdminDashboard();
        } catch (err) { showToast(err.message); }
        btn.disabled = false;
      });
    });

    // Restrict app
    document.querySelectorAll(".report-restrict-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const reason = await showInputModal(`Reason for restricting "${btn.dataset.appName}":`);
        if (!reason) return;
        btn.disabled = true;
        try {
          await setAppModerationStatus(btn.dataset.appId, "restricted", currentUser.uid, reason);
          showToast("App restricted");
          await loadApps({ force: true });
          showAdminDashboard();
        } catch (err) { showToast(err.message); }
        btn.disabled = false;
      });
    });

    // Remove app
    document.querySelectorAll(".report-remove-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const reason = await showInputModal(`Reason for removing "${btn.dataset.appName}":`);
        if (!reason) return;
        btn.disabled = true;
        try {
          await setAppModerationStatus(btn.dataset.appId, "removed", currentUser.uid, reason);
          showToast("App removed from public listing");
          await loadApps({ force: true });
          showAdminDashboard();
        } catch (err) { showToast(err.message); }
        btn.disabled = false;
      });
    });

    // Timed suspension
    document.querySelectorAll(".report-suspend-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const daysStr = await showInputModal(`Suspend "${btn.dataset.appName}" for how many days?`);
        if (!daysStr) return;
        const days = parseInt(daysStr, 10);
        if (isNaN(days) || days < 1 || days > 365) { showToast("Enter a number between 1 and 365"); return; }
        const reason = await showInputModal("Reason for suspension:");
        if (!reason) return;
        btn.disabled = true;
        try {
          const suspendUntil = new Date(Date.now() + days * 86400000).toISOString();
          await setAppModerationStatus(btn.dataset.appId, "restricted", currentUser.uid, reason, { suspendUntil });
          showToast(`App suspended for ${days} day(s)`);
          await loadApps({ force: true });
          showAdminDashboard();
        } catch (err) { showToast(err.message); }
        btn.disabled = false;
      });
    });

    // Restore app
    document.querySelectorAll(".report-restore-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await setAppModerationStatus(btn.dataset.appId, "active", currentUser.uid, "Restored by admin");
          showToast("App restored");
          await loadApps({ force: true });
          showAdminDashboard();
        } catch (err) { showToast(err.message); }
        btn.disabled = false;
      });
    });

    // Lookup reporter
    document.querySelectorAll(".report-lookup-user").forEach(btn => {
      btn.addEventListener("click", async () => {
        const uid = btn.dataset.uid;
        if (!uid) { showToast("No reporter UID"); return; }
        btn.disabled = true;
        btn.textContent = "Loading…";
        try {
          const record = await getUserRecord(uid);
          if (record) {
            // [VULN-H FIX] Display in inline panel instead of alert() to prevent data capture
            showProfileLookupModal("Reporter Profile", record);
          } else {
            showToast("User record not found");
          }
        } catch (err) { showToast("Lookup failed: " + err.message); }
        btn.disabled = false;
        btn.innerHTML = `${iconImg("account")} Lookup`;
      });
    });
  }

  if (tab === "taxonomy") {
    const categoryForm = document.getElementById("taxonomy-category-form");
    categoryForm?.addEventListener("submit", async e => {
      e.preventDefault();
      clearFormMsg(categoryForm);

      const name = normalizeTaxonomyLabel(document.getElementById("taxonomy-category-name")?.value);
      const subcategories = parseSubcategoryList(document.getElementById("taxonomy-category-subcategories")?.value);
      if (name.length < 2) { showFormError(categoryForm, "Category name must be at least 2 characters."); return; }
      if (CATEGORY_GROUPS.some(group => taxonomyLabelsEqual(group.name, name))) {
        showFormError(categoryForm, "A category with this name already exists.");
        return;
      }

      const btn = categoryForm.querySelector("button[type='submit']");
      btn.disabled = true;
      btn.textContent = "Creating…";
      try {
        await saveAdminTaxonomy([...CATEGORY_GROUPS, { name, subcategories }]);
        showToast("Category created");
        refreshAdminTaxonomyPanel();
      } catch (err) {
        showFormError(categoryForm, err.message || "Could not create category.");
        btn.disabled = false;
        btn.textContent = "Create";
      }
    });

    document.querySelectorAll(".taxonomy-subcategory-form").forEach(form => {
      form.addEventListener("submit", async e => {
        e.preventDefault();
        const categoryName = form.dataset.category;
        const input = form.querySelector("input[name='subcategory']");
        const subcategory = normalizeTaxonomyLabel(input?.value);
        if (subcategory.length < 2) { showToast("Subcategory name must be at least 2 characters"); return; }

        const category = CATEGORY_GROUPS.find(group => taxonomyLabelsEqual(group.name, categoryName));
        if (!category) { showToast("Category not found"); return; }
        if ([GENERAL_SUBCATEGORY, ...category.subcategories].some(existing => taxonomyLabelsEqual(existing, subcategory))) {
          showToast("Subcategory already exists");
          return;
        }

        const btn = form.querySelector("button[type='submit']");
        btn.disabled = true;
        btn.textContent = "Adding…";
        try {
          const nextGroups = CATEGORY_GROUPS.map(group => taxonomyLabelsEqual(group.name, categoryName)
            ? { ...group, subcategories: [...group.subcategories, subcategory] }
            : group);
          await saveAdminTaxonomy(nextGroups);
          showToast("Subcategory added");
          refreshAdminTaxonomyPanel();
        } catch (err) {
          showToast(err.message || "Could not add subcategory");
          btn.disabled = false;
          btn.textContent = "Add";
        }
      });
    });

    document.querySelectorAll(".taxonomy-delete-category").forEach(btn => {
      btn.addEventListener("click", async () => {
        const categoryName = btn.dataset.category;
        if (CATEGORY_GROUPS.length <= 1) { showToast("At least one category is required"); return; }
        const usage = getTaxonomyUsageCounts().categories.get(categoryName) || 0;
        const warning = usage
          ? `Delete "${categoryName}"? ${usage} existing app${usage === 1 ? "" : "s"} will keep this as a legacy category until edited.`
          : `Delete "${categoryName}"?`;
        if (!confirm(warning)) return;

        btn.disabled = true;
        btn.textContent = "Deleting…";
        try {
          await saveAdminTaxonomy(CATEGORY_GROUPS.filter(group => !taxonomyLabelsEqual(group.name, categoryName)));
          showToast("Category deleted");
          refreshAdminTaxonomyPanel();
        } catch (err) {
          showToast(err.message || "Could not delete category");
          btn.disabled = false;
          btn.innerHTML = `${iconImg("cancel")} Delete`;
        }
      });
    });

    document.querySelectorAll(".taxonomy-delete-subcategory").forEach(btn => {
      btn.addEventListener("click", async () => {
        const categoryName = btn.dataset.category;
        const subcategory = btn.dataset.subcategory;
        const usage = getTaxonomyUsageCounts().subcategories.get(taxonomySubcategoryKey(categoryName, subcategory)) || 0;
        const warning = usage
          ? `Delete "${subcategory}" from "${categoryName}"? ${usage} existing app${usage === 1 ? "" : "s"} will keep this as a legacy subcategory until edited.`
          : `Delete "${subcategory}" from "${categoryName}"?`;
        if (!confirm(warning)) return;

        btn.disabled = true;
        btn.textContent = "Deleting…";
        try {
          const nextGroups = CATEGORY_GROUPS.map(group => taxonomyLabelsEqual(group.name, categoryName)
            ? { ...group, subcategories: group.subcategories.filter(item => !taxonomyLabelsEqual(item, subcategory)) }
            : group);
          await saveAdminTaxonomy(nextGroups);
          showToast("Subcategory deleted");
          refreshAdminTaxonomyPanel();
        } catch (err) {
          showToast(err.message || "Could not delete subcategory");
          btn.disabled = false;
          btn.innerHTML = `${iconImg("cancel")} Delete`;
        }
      });
    });
  }

  if (tab === "add-app") {
    setupCategorySubcategorySelect("aa-category", "aa-subcategory");

    // Toggle owner ID field visibility based on "Added By" selection
    const addedBySelect = document.getElementById("aa-added-by");
    const ownerIdGroup = document.getElementById("aa-owner-id-group");
    if (addedBySelect && ownerIdGroup) {
      addedBySelect.addEventListener("change", () => {
        const val = addedBySelect.value;
        ownerIdGroup.style.display = (val === "user" || val === "organization") ? "" : "none";
        const ownerInput = document.getElementById("aa-owner-id");
        if (ownerInput) ownerInput.required = (val === "user" || val === "organization");
      });
    }

    // Logo file upload preview
    const logoFileInput = document.getElementById("aa-logo-file");
    const logoFilename = document.getElementById("aa-logo-filename");
    if (logoFileInput && logoFilename) {
      logoFileInput.addEventListener("change", () => {
        logoFilename.textContent = logoFileInput.files[0]?.name || "";
      });
    }

    // Screenshot uploader
    clearScreenshotUploader("aa");
    initScreenshotUploader("aa");

    // Web-only platform detection
    updateFormWebOnlyState("aa", "aa-platforms");
    document.querySelectorAll("input[name='aa-platforms']").forEach(cb => {
      cb.addEventListener("change", () => updateFormWebOnlyState("aa", "aa-platforms"));
    });

    // Comparison editor
    const aaCompContainer = document.getElementById("aa-comparison-editor");
    const aaCompInitBtn = document.getElementById("aa-comp-init");
    if (aaCompInitBtn && aaCompContainer) {
      aaCompInitBtn.addEventListener("click", () => {
        const appName = document.getElementById("aa-name").value.trim() || "This App";
        const alt = normalizeAlternativeInput(document.getElementById("aa-alternative").value) || "Alternative";
        initComparisonEditor(aaCompContainer, manualComparisonSeed(appName, alt));
        aaCompInitBtn.style.display = "none";
      });
    }

    const adminAddForm = document.getElementById("admin-add-app-form");
    markFormClean(adminAddForm);

    adminAddForm?.addEventListener("submit", async e => {
      e.preventDefault();
      const form = e.target;
      const submitBtn = form.querySelector("button[type='submit']");
      clearFormMsg(form);

      // Validate platforms
      const platforms = [...form.querySelectorAll("input[name='aa-platforms']:checked")].map(el => el.value);
      if (!platforms.length) { showFormError(form, "Select at least one platform."); return; }

      // Platform-aware URL validation
      const aaWebOnly = isWebOnly(platforms);
      const aaWebsite = document.getElementById("aa-website").value.trim();
      const aaDownload = document.getElementById("aa-download").value.trim();
      if (aaWebOnly && !aaWebsite) { showFormError(form, "Website URL is required for web-only apps."); return; }
      if (!aaWebOnly && !aaDownload) { showFormError(form, "Download URL is required for installable apps."); return; }

      // Handle logo: file upload takes priority over URL
      let logoUrl = document.getElementById("aa-logo").value.trim();
      const logoFile = document.getElementById("aa-logo-file")?.files[0];
      if (logoFile) {
        try {
          submitBtn.disabled = true;
          submitBtn.textContent = "Uploading logo…";
          logoUrl = await uploadLogoToStorage(logoFile, document.getElementById("aa-name").value.trim());
        } catch (uploadErr) {
          showFormError(form, "Logo upload failed: " + uploadErr.message);
          submitBtn.disabled = false;
          submitBtn.innerHTML = `${iconImg("upload")} Publish App (Admin)`;
          return;
        }
      } else if (logoUrl && !isValidLogoURL(logoUrl)) {
        showFormError(form, "Logo URL must be https and end in .jpg, .jpeg, .png, .svg, or .webp");
        return;
      }

      // Parse multi-line / comma fields
      const featuresRaw = document.getElementById("aa-features").value.trim();
      const features = featuresRaw ? featuresRaw.split("\n").map(f => f.trim()).filter(Boolean) : [];

      const tagsRaw = document.getElementById("aa-tags").value.trim();
      const tags = tagsRaw ? tagsRaw.split(",").map(t => t.trim().toLowerCase()).filter(Boolean) : [];

      // Process screenshots (uploads + URLs)
      let screenshots = [];
      try {
        const aaAppName = document.getElementById("aa-name").value.trim();
        screenshots = await processScreenshotUploads("aa", aaAppName, msg => { submitBtn.textContent = msg; });
      } catch (ssErr) {
        showFormError(form, ssErr.message || "Screenshot upload failed.");
        submitBtn.disabled = false;
        submitBtn.innerHTML = `${iconImg("upload")} Publish App (Admin)`;
        return;
      }

      const installRaw = document.getElementById("aa-install-methods").value.trim();
      const installMethods = installRaw ? installRaw.split("\n").map(line => {
        const parts = line.split("|");
        if (parts.length >= 2) return { label: parts[0].trim(), command: parts.slice(1).join("|").trim() };
        return null;
      }).filter(Boolean) : [];

      // Comparison data
      const aaCompEl = document.getElementById("aa-comparison-editor");
      let comparisonData = null;
      if (aaCompEl && aaCompEl.querySelector(".comp-editor")) {
        const compErr = validateComparisonEditor(aaCompEl);
        if (compErr) { showFormError(form, compErr); return; }
        comparisonData = getComparisonData(aaCompEl);
      }

      const appData = {
        name: document.getElementById("aa-name").value.trim(),
        logo: logoUrl,
        category: document.getElementById("aa-category").value,
        subcategory: document.getElementById("aa-subcategory").value || GENERAL_SUBCATEGORY,
        description: document.getElementById("aa-description").value.trim(),
        fullDescription: document.getElementById("aa-full-description").value.trim(),
        uses: document.getElementById("aa-uses").value.trim(),
        alternative: normalizeAlternativeInput(document.getElementById("aa-alternative").value),
        download: document.getElementById("aa-download").value.trim(),
        source: document.getElementById("aa-source").value.trim(),
        website: document.getElementById("aa-website").value.trim(),
        docs: document.getElementById("aa-docs").value.trim(),
        youtube: document.getElementById("aa-youtube").value.trim(),
        maintainer: document.getElementById("aa-maintainer").value,
        developer: document.getElementById("aa-developer").value.trim(),
        developerUrl: document.getElementById("aa-developer-url").value.trim(),
        version: document.getElementById("aa-version").value.trim() || "1.0.0",
        license: document.getElementById("aa-license").value,
        fileSize: document.getElementById("aa-filesize").value.trim(),
        features,
        tags,
        screenshots,
        installMethods,
        systemRequirements: document.getElementById("aa-sysreq").value.trim(),
        platforms,
        comparisonData,
        // Internal admin control fields (prefixed with _)
        _addedByType: document.getElementById("aa-added-by").value,
        _ownerId: document.getElementById("aa-owner-id").value.trim(),
        _visibility: document.getElementById("aa-visibility").value,
        _verified: document.getElementById("aa-verified").value
      };

      submitBtn.disabled = true;
      submitBtn.textContent = "Publishing…";
      try {
        await adminAddApp(appData, currentUser.uid);
        showFormSuccess(form, "App published successfully!");
        form.reset();
        if (ownerIdGroup) ownerIdGroup.style.display = "none";
        if (logoFilename) logoFilename.textContent = "";
        if (aaCompContainer) aaCompContainer.innerHTML = "";
        if (aaCompInitBtn) aaCompInitBtn.style.display = "";
        clearScreenshotUploader("aa");
        markFormClean(form);
        await loadApps({ force: true });
      } catch (err) {
        showFormError(form, err.message);
      } finally {
        submitBtn.disabled = false;
        submitBtn.innerHTML = `${iconImg("upload")} Publish App (Admin)`;
      }
    });
  }
}

// ── Version History (in detail page) ─────────────────────────────────────────
function renderVersionCard(v, appId, opts = {}) {
  const date = new Date(v.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const changedFields = Object.keys(v.changes || {});
  const typeIcon = v.type === "initial" ? iconImg("verified") : v.type === "restore" ? iconImg("back") : v.type === "ownership_transfer" ? iconImg("account") : iconImg("edit");
  const typeLabel = v.type === "initial" ? "Initial" : v.type === "restore" ? "Restore" : v.type === "ownership_transfer" ? "Transfer" : "Edit";
  const vNum = v.versionNumber != null ? `#${v.versionNumber}` : "";
  const avatar = v.authorPhoto
    ? `<img class="changelog-avatar" src="${escUrl(v.authorPhoto)}" alt="" referrerpolicy="no-referrer">`
    : `<div class="changelog-avatar-fallback">${esc((v.authorName || "U").charAt(0))}</div>`;
  const canRestore = isAdmin && v.fullSnapshot && Object.keys(v.fullSnapshot).length > 0;

  return `
    <div class="changelog-card" data-version-id="${esc(v.id)}">
      <div class="changelog-header">
        <div class="changelog-header-left">
          <span class="changelog-number">${vNum}</span>
          <span class="changelog-type changelog-type-${esc(v.type)}">${typeIcon} ${typeLabel}</span>
          ${v.editRequestId ? `<a class="changelog-er-link" href="/app/${esc(appId)}/edit-requests" title="Linked edit request">${iconImg("link")} ER</a>` : ""}
        </div>
        <span class="changelog-date">${date}</span>
      </div>
      <p class="changelog-message">${esc(v.commitMessage)}</p>
      <div class="changelog-author">
        ${avatar}
        <div class="changelog-author-info">
          <span class="changelog-author-name">${esc(v.authorName || "Unknown")}</span>
        </div>
      </div>
      ${changedFields.length ? `
        <div class="changelog-tags">
          ${changedFields.map(f => `<span class="changelog-field-tag">${esc(FIELD_LABELS[f] || f)}</span>`).join("")}
        </div>
        <button class="btn btn-sm btn-secondary changelog-diff-toggle version-diff-toggle" data-version-id="${esc(v.id)}">${iconImg("edit")} View Changes (${changedFields.length})</button>
        <div class="changelog-diff-panel version-changes" id="version-diff-${esc(v.id)}" style="display:none;">
          <table class="diff-table">
            <thead><tr><th>Field</th><th class="diff-old">Before</th><th class="diff-new">After</th></tr></thead>
            <tbody>
              ${changedFields.map(f => {
                const c = v.changes[f];
                return `<tr>
                  <td class="diff-field-name">${esc(FIELD_LABELS[f] || f)}</td>
                  <td class="diff-cell diff-cell-old">${formatFieldValue(c?.old, f)}</td>
                  <td class="diff-cell diff-cell-new">${formatFieldValue(c?.new, f)}</td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      ` : ""}
      ${canRestore ? `<button class="btn btn-sm btn-secondary version-restore-btn" data-version-id="${esc(v.id)}" data-app-id="${esc(appId)}">${iconImg("back")} Restore to this version</button>` : ""}
    </div>`;
}

function bindVersionCardHandlers(container, appId, reloadFn) {
  bindDiffImageActions(container);
  container.querySelectorAll(".changelog-diff-toggle.version-diff-toggle").forEach(btn => {
    btn.addEventListener("click", () => {
      const diffEl = document.getElementById(`version-diff-${btn.dataset.versionId}`);
      if (diffEl) {
        const open = diffEl.style.display !== "none";
        diffEl.style.display = open ? "none" : "";
        btn.textContent = open ? btn.textContent.replace("Hide", "View") : btn.textContent.replace("View", "Hide");
      }
    });
  });
  container.querySelectorAll(".changelog-er-link").forEach(link => {
    link.addEventListener("click", e => { e.preventDefault(); navigateTo(link.getAttribute("href")); });
  });
  container.querySelectorAll(".version-restore-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!confirm("Restore the app to this version? This will overwrite current data and create a new version entry.")) return;
      btn.disabled = true;
      btn.textContent = "Restoring…";
      try {
        await restoreAppVersion(btn.dataset.appId, btn.dataset.versionId, currentUser.uid);
        showToast("App restored to selected version!");
        await loadApps({ force: true });
        reloadFn();
      } catch (err) {
        showToast(err.message);
        btn.disabled = false;
        btn.innerHTML = `${iconImg("back")} Restore to this version`;
      }
    });
  });
}

function bindDiffImageActions(container) {
  if (!container || container.dataset.diffImageActionsBound === "true") return;
  container.dataset.diffImageActionsBound = "true";
  container.addEventListener("click", e => {
    const btn = e.target.closest(".diff-image-copy");
    if (!btn) return;
    const url = btn.dataset.url || "";
    if (!url) return;
    navigator.clipboard.writeText(url).then(() => {
      showToast("Image URL copied!");
    }).catch(() => {
      showToast("Could not copy image URL");
    });
  });
}

async function loadVersionHistory(appId) {
  const container = document.getElementById(`version-history-${appId}`);
  const viewAllBtn = document.getElementById(`view-all-versions-${appId}`);
  if (!container) return;

  try {
    const versions = await getAppVersions(appId);
    if (!versions.length) {
      container.innerHTML = `<p class="er-empty">No version history yet.</p>`;
      if (viewAllBtn) viewAllBtn.style.display = "none";
      return;
    }

    const preview = versions.slice(0, 3);
    container.innerHTML = preview.map(v => renderVersionCard(v, appId)).join("");
    bindVersionCardHandlers(container, appId, () => loadVersionHistory(appId));
    if (viewAllBtn) viewAllBtn.style.display = versions.length > 3 ? "" : "none";
  } catch (e) {
    container.innerHTML = `<p class="er-empty">Could not load version history.</p>`;
  }
}

// ── Enhanced Edit Request with Review Comments ───────────────────────────────
/* ── Diff View Helper ── */
const IMAGE_DIFF_FIELDS = new Set(["logo", "screenshots"]);

function looksLikeImageUrl(value) {
  if (typeof value !== "string") return false;
  const url = value.trim();
  if (!/^https?:\/\//i.test(url)) return false;
  return /\.(png|jpe?g|webp|gif|svg)(?:[?#].*)?$/i.test(url)
    || /firebasestorage\.googleapis\.com/i.test(url)
    || /images?|screenshots?|logos?/i.test(url);
}

function imageUrlLabel(url) {
  try {
    const parsed = new URL(url);
    const rawName = decodeURIComponent(parsed.pathname.split("/").pop() || parsed.hostname);
    const cleanName = rawName.replace(/\?.*$/, "").slice(0, 42);
    return cleanName || parsed.hostname;
  } catch (_) {
    return "Image";
  }
}

function renderImageDiffItem(url) {
  const safeUrl = escUrl(url);
  return `
    <div class="diff-image-item">
      <a class="diff-image-preview-link" href="${safeUrl}" target="_blank" rel="noopener" title="Open image">
        <img class="diff-image-preview" src="${safeUrl}" alt="Image preview" loading="lazy" referrerpolicy="no-referrer">
      </a>
      <div class="diff-image-meta">
        <span class="diff-image-label">${esc(imageUrlLabel(url))}</span>
        <div class="diff-image-actions">
          <button type="button" class="diff-image-action diff-image-copy" data-url="${esc(url)}">${iconImg("copy")} Copy URL</button>
          <a class="diff-image-action" href="${safeUrl}" target="_blank" rel="noopener">${iconImg("link")} Open</a>
        </div>
      </div>
    </div>`;
}

function renderImageDiffValue(value) {
  const urls = (Array.isArray(value) ? value : [value])
    .filter(item => typeof item === "string")
    .map(item => item.trim())
    .filter(Boolean);
  if (!urls.length) return '<span class="diff-empty">—</span>';
  return `<div class="diff-image-list">${urls.map(renderImageDiffItem).join("")}</div>`;
}

function formatFieldValue(val, fieldKey) {
  if (val == null || val === "") return '<span class="diff-empty">—</span>';
  if (fieldKey === "comparisonData") return formatComparisonDataDiff(val);
  if (fieldKey === "installMethods") return formatInstallMethodsDiff(val);
  if (Array.isArray(val)) {
    if (!val.length) return '<span class="diff-empty">—</span>';
    if (fieldKey === "screenshots" || val.every(looksLikeImageUrl)) return renderImageDiffValue(val);
    // Handle arrays of objects (generic)
    if (typeof val[0] === "object" && val[0] !== null) {
      return val.map(v => `<span class="diff-tag">${esc(JSON.stringify(v))}</span>`).join(" ");
    }
    return val.map(v => `<span class="diff-tag">${esc(String(v))}</span>`).join(" ");
  }
  if (IMAGE_DIFF_FIELDS.has(fieldKey) || looksLikeImageUrl(val)) return renderImageDiffValue(val);
  if (typeof val === "object") return `<pre class="diff-json">${esc(JSON.stringify(val, null, 2))}</pre>`;
  return esc(String(val));
}

function formatComparisonDataDiff(data) {
  if (!data || !data.columns?.length || !data.rows?.length) return '<span class="diff-empty">—</span>';
  const hdr = data.columns.map(c => `<th>${esc(c)}</th>`).join("");
  const body = data.rows.map(r => {
    const cells = (r.values || []).map(v => {
      if (v === true) return '<td class="comp-yes">✔</td>';
      if (v === false) return '<td class="comp-no">✖</td>';
      if (v == null) return '<td class="comp-na">—</td>';
      return `<td>${esc(String(v))}</td>`;
    }).join("");
    return `<tr><td>${esc(r.feature)}</td>${cells}</tr>`;
  }).join("");
  return `<table class="comparison-table diff-inline-table"><thead><tr><th>Feature</th>${hdr}</tr></thead><tbody>${body}</tbody></table>`;
}

function formatInstallMethodsDiff(methods) {
  if (!Array.isArray(methods) || !methods.length) return '<span class="diff-empty">—</span>';
  return methods.map(m => `<div class="diff-install-item"><span class="diff-tag">${esc(m.label || "")}</span> <code>${esc(m.command || "")}</code></div>`).join("");
}

const FIELD_LABELS = {
  name: "Name", description: "Description", uses: "Uses", alternative: "Alternative To",
  logo: "Logo URL", download: "Download URL", source: "Source URL", category: "Category",
  subcategory: "Subcategory",
  website: "Website", docs: "Documentation", version: "Version", license: "License",
  fileSize: "File Size", developer: "Developer", developerUrl: "Developer URL",
  fullDescription: "Full Description", features: "Features", tags: "Tags",
  screenshots: "Screenshots", installMethods: "Install Methods", platforms: "Platforms",
  systemRequirements: "System Requirements", comparisonData: "Comparison Table"
};

function addEditContributor(contributors, person) {
  if (!person) return;
  const name = String(person.displayName || person.authorName || person.name || "").trim();
  const uid = String(person.uid || person.authorUid || "").trim();
  if (!name && !uid) return;

  const key = uid || `${name}:${person.photoURL || person.authorPhoto || ""}`;
  const existing = contributors.get(key) || {
    uid,
    displayName: name || "Anonymous",
    photoURL: person.photoURL || person.authorPhoto || "",
    count: 0
  };
  existing.count += 1;
  if (!existing.photoURL && (person.photoURL || person.authorPhoto)) {
    existing.photoURL = person.photoURL || person.authorPhoto;
  }
  contributors.set(key, existing);
}

function collectEditContributors(requests, comments = []) {
  const contributors = new Map();
  requests.forEach(er => addEditContributor(contributors, er.submitter));
  comments.forEach(comment => addEditContributor(contributors, comment));
  return [...contributors.values()].sort((a, b) =>
    (b.count - a.count) || a.displayName.localeCompare(b.displayName)
  );
}

function renderEditRequestContributors(appId, requests, opts = {}) {
  const container = document.getElementById(`er-contributors-${appId}`);
  if (!container) return;

  const contributors = collectEditContributors(requests || [], opts.comments || []);
  if (!contributors.length) {
    container.hidden = true;
    container.innerHTML = "";
    return;
  }

  const maxVisible = opts.maxVisible || 14;
  const visible = contributors.slice(0, maxVisible);
  const remaining = contributors.length - visible.length;
  const allHref = opts.allHref || `/app/${encodeURIComponent(appId)}/edit-requests`;

  container.hidden = false;
  container.innerHTML = `
    <div class="er-contributors-title">
      <span>Contributors</span>
      <span class="er-contributors-count">${contributors.length}</span>
    </div>
    <div class="er-contributors-avatars">
      ${visible.map(contributor => {
        const title = `${contributor.displayName}${contributor.count > 1 ? ` (${contributor.count} contributions)` : ""}`;
        const avatar = contributor.photoURL
          ? `<img class="er-contributor-img" src="${escUrl(contributor.photoURL)}" alt="${esc(contributor.displayName)}" referrerpolicy="no-referrer">`
          : `<span class="er-contributor-fallback">${esc(contributor.displayName.charAt(0))}</span>`;
        const profileHref = contributor.uid ? `/profile/${encodeURIComponent(contributor.uid)}` : "";
        const attrs = profileHref ? `href="${profileHref}"` : 'role="img"';
        const tag = profileHref ? "a" : "span";
        return `<${tag} ${attrs} class="er-contributor-avatar" title="${esc(title)}" aria-label="${esc(title)}">${avatar}</${tag}>`;
      }).join("")}
    </div>
    ${remaining > 0 ? `<a href="${esc(allHref)}" class="er-contributors-more">+ ${remaining} contributor${remaining === 1 ? "" : "s"}</a>` : ""}
  `;
}

function renderDiffTable(changes, originalApp, snapshot) {
  const fields = Object.keys(changes).filter(k => k !== "reason");
  if (!fields.length) return '<p class="diff-empty-msg">No field changes.</p>';

  return `
    <div class="diff-table-wrap">
      <table class="diff-table">
        <thead><tr><th>Field</th><th class="diff-old">Original</th><th class="diff-new">Proposed</th></tr></thead>
        <tbody>
          ${fields.map(f => {
            const oldVal = snapshot && snapshot[f] !== undefined ? snapshot[f] : (originalApp ? originalApp[f] : undefined);
            const newVal = changes[f];
            const isComplex = f === "comparisonData" || f === "installMethods" || Array.isArray(newVal) || (typeof newVal === "object" && newVal !== null);
            const isLong = (typeof newVal === "string" && newVal.length > 120) || isComplex;
            return `<tr class="${isLong ? "diff-row-long" : ""}">
              <td class="diff-field-name">${esc(FIELD_LABELS[f] || f)}</td>
              <td class="diff-cell diff-cell-old">${formatFieldValue(oldVal, f)}</td>
              <td class="diff-cell diff-cell-new">${formatFieldValue(newVal, f)}</td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>
    </div>`;
}

async function toggleDiffView(erId, appId, changesJson, toggleBtn, snapshotJson) {
  const diffEl = document.getElementById(`er-diff-${erId}`);
  if (!diffEl) return;
  if (diffEl.classList.contains("open")) {
    diffEl.classList.remove("open");
    diffEl.innerHTML = "";
    toggleBtn.textContent = toggleBtn.textContent.replace("Hide", "View");
    return;
  }
  diffEl.innerHTML = '<p class="diff-loading">Loading diff…</p>';
  diffEl.classList.add("open");
  toggleBtn.textContent = toggleBtn.textContent.replace("View", "Hide");
  try {
    const app = apps.find(a => a.id === appId) || await getAppFromFirestore(appId);
    const changes = JSON.parse(decodeURIComponent(changesJson));
    const snapshot = snapshotJson ? JSON.parse(decodeURIComponent(snapshotJson)) : null;
    diffEl.innerHTML = renderDiffTable(changes, app, snapshot);
  } catch (err) {
    diffEl.innerHTML = '<p class="diff-empty-msg">Could not load diff.</p>';
  }
}

function renderERCard(er, appId, opts = {}) {
  const date = new Date(er.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const statusClass = er.status === "open" ? "changelog-status-open" : er.status === "merged" ? "changelog-status-merged" : "changelog-status-closed";
  const statusIcon = statusIconFor(er.status);
  const changedFields = Object.keys(er.changes || {}).filter(k => k !== "reason");
  const submitter = er.submitter || {};
  const avatarHtml = submitter.photoURL
    ? `<img class="changelog-avatar" src="${escUrl(submitter.photoURL)}" alt="" referrerpolicy="no-referrer">`
    : `<div class="changelog-avatar-fallback">${esc((submitter.displayName || "U").charAt(0))}</div>`;
  const approvals = er.approvals || [];
  const canReview = canModerateContent && er.status === "open";
  const snapshot = er.mergeSnapshot || er.originalSnapshot || null;
  const snapshotAttr = snapshot ? `data-snapshot="${encodeURIComponent(JSON.stringify(snapshot))}"` : "";

  return `
    <div class="changelog-card er-card" data-er-id="${esc(er.id)}">
      <div class="changelog-header">
        <div class="changelog-header-left">
          <span class="changelog-type ${statusClass}">${statusIcon} ${esc(er.status)}</span>
          ${er.locked ? `<span class="changelog-type" style="background:var(--bg-tertiary);">${iconImg("protect")} Locked</span>` : ""}
          ${approvals.length ? `<span class="changelog-type" style="background:var(--bg-tertiary);">✓ ${approvals.length} approval${approvals.length > 1 ? "s" : ""}</span>` : ""}
        </div>
        <span class="changelog-date">${date}</span>
      </div>
      <div class="changelog-author">
        ${avatarHtml}
        <div class="changelog-author-info">
          <span class="changelog-author-name">${esc(submitter.displayName || "Anonymous")}</span>
          ${submitter.provider ? `<span class="changelog-author-role">via ${esc(submitter.provider === "github.com" ? "GitHub" : "Google")}</span>` : ""}
        </div>
      </div>
      ${er.changes?.reason ? `<p class="changelog-message">"${esc(er.changes.reason)}"</p>` : ""}
      ${changedFields.length ? `
        <div class="changelog-tags">
          ${changedFields.map(f => `<span class="changelog-field-tag">${esc(FIELD_LABELS[f] || f)}</span>`).join("")}
        </div>
        <button class="btn btn-sm btn-secondary changelog-diff-toggle er-diff-toggle" data-er-id="${esc(er.id)}" data-app-id="${esc(appId)}" data-changes="${encodeURIComponent(JSON.stringify(er.changes || {}))}" ${snapshotAttr}>${iconImg("edit")} View Changes (${changedFields.length})</button>
        <div class="changelog-diff-panel er-diff-container" id="er-diff-${esc(er.id)}"></div>
      ` : ""}
      <div class="er-comments-section" id="er-comments-${esc(er.id)}"></div>
      ${currentUser ? `
        <div class="er-comment-form">
          <input type="text" class="er-comment-input" data-er-id="${esc(er.id)}" placeholder="Add a comment…" maxlength="500">
          <button class="btn btn-sm btn-secondary er-comment-btn" data-er-id="${esc(er.id)}">Comment</button>
        </div>
      ` : ""}
      ${canReview ? `
        <div class="er-review-actions">
          <button class="btn btn-sm btn-primary er-merge-btn" data-er-id="${esc(er.id)}">Merge</button>
          <button class="btn btn-sm btn-secondary er-approve-btn" data-er-id="${esc(er.id)}">Approve</button>
          <button class="btn btn-sm btn-secondary er-reject-btn" data-er-id="${esc(er.id)}">Reject</button>
        </div>
      ` : ""}
    </div>
  `;
}

function bindERCardHandlers(container, appId, reloadFn) {
  bindDiffImageActions(container);
  // Diff toggle handlers
  container.querySelectorAll(".er-diff-toggle").forEach(btn => {
    btn.addEventListener("click", () => {
      toggleDiffView(btn.dataset.erId, btn.dataset.appId, btn.dataset.changes, btn, btn.dataset.snapshot || null);
    });
  });

  // Comment handlers
  container.querySelectorAll(".er-comment-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const input = container.querySelector(`.er-comment-input[data-er-id="${btn.dataset.erId}"]`);
      const text = input?.value.trim();
      if (!text) return;
      try {
        await addReviewComment(btn.dataset.erId, text, currentUser);
        input.value = "";
        loadERComments(btn.dataset.erId);
      } catch (err) { showToast(err.message); }
    });
  });

  // Admin review handlers
  container.querySelectorAll(".er-merge-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await mergeEditRequest(btn.dataset.erId, currentUser.uid);
        showToast("Edit request merged!");
        await loadApps({ force: true });
        reloadFn();
      } catch (err) { showToast(err.message); }
      btn.disabled = false;
    });
  });
  container.querySelectorAll(".er-approve-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await approveEditRequest(btn.dataset.erId, currentUser.uid);
        showToast("Approved!");
        reloadFn();
      } catch (err) { showToast(err.message); }
      btn.disabled = false;
    });
  });
  container.querySelectorAll(".er-reject-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const reason = await showInputModal("Reason for rejection:");
      if (!reason) return;
      btn.disabled = true;
      try {
        await rejectEditRequest(btn.dataset.erId, currentUser.uid, reason);
        showToast("Rejected");
        reloadFn();
      } catch (err) { showToast(err.message); }
      btn.disabled = false;
    });
  });
}

async function loadEditRequestsForDetail(appId) {
  const listEl = document.getElementById(`er-list-${appId}`);
  const viewAllBtn = document.getElementById(`view-all-er-${appId}`);
  if (!listEl) return;

  try {
    const requests = await getEditRequestsForApp(appId);
    if (requests.length === 0) {
      listEl.innerHTML = `<p class="er-empty">No edit requests yet. Be the first to suggest an improvement!</p>`;
      renderEditRequestContributors(appId, []);
      if (viewAllBtn) viewAllBtn.style.display = "none";
      return;
    }

    const preview = requests.slice(0, 3);
    listEl.innerHTML = preview.map(er => renderERCard(er, appId)).join("");
    renderEditRequestContributors(appId, requests, {
      maxVisible: 14,
      allHref: `/app/${encodeURIComponent(appId)}/edit-requests`
    });
    bindERCardHandlers(listEl, appId, () => loadEditRequestsForDetail(appId));
    if (viewAllBtn) viewAllBtn.style.display = requests.length > 3 ? "" : "none";

    const visibleComments = (await Promise.all(preview.map(er => loadERComments(er.id)))).flat();
    renderEditRequestContributors(appId, requests, {
      comments: visibleComments,
      maxVisible: 14,
      allHref: `/app/${encodeURIComponent(appId)}/edit-requests`
    });
  } catch (err) {
    listEl.innerHTML = `<p class="er-empty">Could not load edit requests.</p>`;
  }
}

async function loadERComments(editRequestId) {
  const container = document.getElementById(`er-comments-${editRequestId}`);
  if (!container) return [];
  try {
    const comments = await getReviewComments(editRequestId);
    if (!comments.length) { container.innerHTML = ""; return []; }

    const INITIAL_SHOW = 3;
    const LOAD_MORE = 10;

    const renderComment = c => {
      const typeClass = c.type === "approval" ? "comment-approval" : c.type === "rejection" ? "comment-rejection" : c.type === "merge" ? "comment-merge" : "";
      const avatar = c.authorPhoto
        ? `<img class="er-comment-avatar" src="${escUrl(c.authorPhoto)}" alt="" referrerpolicy="no-referrer">`
        : `<div class="er-comment-avatar-fallback">${esc((c.authorName || "U").charAt(0))}</div>`;
      return `
        <div class="er-comment ${typeClass}">
          ${avatar}
          <div class="er-comment-body">
            <span class="er-comment-author">${esc(c.authorName)}</span>
            <span class="er-comment-text">${esc(c.text)}</span>
          </div>
          <span class="er-comment-time">${new Date(c.createdAt).toLocaleDateString()}</span>
        </div>`;
    };

    let shown = INITIAL_SHOW;
    function render() {
      const visible = comments.slice(0, shown);
      const remaining = comments.length - shown;
      container.innerHTML = visible.map(renderComment).join("")
        + (remaining > 0 ? `<button class="er-load-more-btn" id="er-load-more-${editRequestId}">Load more comments (${remaining} remaining)</button>` : "");
      const loadMoreBtn = document.getElementById(`er-load-more-${editRequestId}`);
      if (loadMoreBtn) {
        loadMoreBtn.addEventListener("click", () => {
          shown = Math.min(shown + LOAD_MORE, comments.length);
          render();
        });
      }
    }
    render();
    return comments;
  } catch (e) {
    container.innerHTML = "";
    return [];
  }
}

async function loadSubComments(submissionId) {
  const container = document.getElementById(`sub-comments-${submissionId}`);
  if (!container) return;
  try {
    const comments = await getSubmissionComments(submissionId);
    if (!comments.length) { container.innerHTML = ""; return; }
    container.innerHTML = comments.map(c => {
      const typeClass = c.type === "changes_requested" ? "comment-changes-requested" :
                        c.type === "resubmission" ? "comment-resubmission" :
                        c.type === "comment" ? "" : "";
      return `
        <div class="er-comment ${typeClass}">
          ${c.authorPhoto ? `<img class="changelog-avatar" src="${escUrl(c.authorPhoto)}" alt="" referrerpolicy="no-referrer">` : ""}
          <span class="er-comment-author">${esc(c.authorName)}</span>
          <span class="er-comment-text">${esc(c.text)}</span>
          <span class="er-comment-time">${new Date(c.createdAt).toLocaleDateString()}</span>
        </div>`;
    }).join("");
  } catch (e) {
    container.innerHTML = "";
  }
}

// ── Rankings Page ────────────────────────────────────────────────────────────
function showRankings() {
  switchView("rankings-view");
  const rankView = document.getElementById("rankings-view");
  rankView.style.display = "block";

  const ranked = getRankedApps();

  rankView.innerHTML = `
    <div class="rankings-page">
      <a href="/" class="back-link">← Back to library</a>
      <h1 class="rankings-title">${iconImg("ranking", "ui-icon title-icon")} App Rankings</h1>
      <p class="rankings-subtitle">Ranked by community likes and popularity</p>
      <div class="rankings-list">
        ${ranked.map((app, i) => {
          const score = calcRankScore(app).toFixed(0);
          const logoHtml = app.logo
            ? `<img class="rank-logo" src="${escUrl(app.logo)}" alt="" data-fallback-char="${esc(app.name.charAt(0))}">`
            : `<div class="rank-logo-fallback">${esc(app.name.charAt(0))}</div>`;
          return `
            <a href="/app/${esc(app.id)}" class="ranking-item ${i < 3 ? 'top-' + (i+1) : ''}">
              <span class="ranking-pos">${i + 1}</span>
              ${logoHtml}
              <div class="ranking-info">
                <span class="ranking-name">${esc(app.name)}</span>
            <span class="ranking-cat">${esc(categoryDisplayText(app))}</span>
              </div>
              <div class="ranking-metrics">
                <span title="Score">${iconImg("like")} ${(app.likes || 0) - (app.dislikes || 0)}</span>
                <span title="Views">${iconImg("time")} ${app.views || 0}</span>
              </div>
              <span class="ranking-score" title="Score">${score} pts</span>
            </a>`;
        }).join("")}
      </div>
    </div>
  `;
}

// ── Vote Handler ─────────────────────────────────────────────────────────────
async function handleVoteClick(e) {
  const btn = e.currentTarget;
  if (!currentUser) {
    showToast("Sign in to vote");
    return;
  }
  const appId = btn.dataset.appId;
  const voteType = btn.dataset.vote;

  btn.disabled = true;

  // Optimistic update: compute new score immediately
  const appIdx = apps.findIndex(a => a.id === appId);

  try {
    const result = await toggleVote(appId, currentUser.uid, voteType);
    // Refresh app data from DB for accuracy
    const updatedApp = await getAppFromFirestore(appId);
    if (updatedApp) {
      if (appIdx >= 0) apps[appIdx] = updatedApp;

      // Compute and update the unified score
      const score = (updatedApp.likes || 0) - (updatedApp.dislikes || 0);
      const scoreEl = document.getElementById(`vote-score-${appId}`);
      if (scoreEl) scoreEl.textContent = score;

      // Update score stat card
      const detailView = document.getElementById("detail-view");
      if (detailView) {
        const scoreStat = detailView.querySelector('[data-stat="score"] .stat-number');
        if (scoreStat) scoreStat.textContent = score;
      }

      // Toggle active states
      const likeBtn = document.querySelector(`.like-btn[data-app-id="${CSS.escape(appId)}"]`);
      const dislikeBtn = document.querySelector(`.dislike-btn[data-app-id="${CSS.escape(appId)}"]`);
      if (result.action === "removed") {
        btn.classList.remove("active");
      } else {
        if (likeBtn) likeBtn.classList.toggle("active", result.type === "like");
        if (dislikeBtn) dislikeBtn.classList.toggle("active", result.type === "dislike");
      }
    }
    showToast(result.action === "removed" ? "Vote removed" : result.type === "like" ? "Liked!" : "Disliked");
  } catch (err) {
    showToast("Vote failed, try again");
  } finally {
    btn.disabled = false;
  }
}

// ── Report Modal ─────────────────────────────────────────────────────────────
function openReportModal(appId, appName) {
  if (!currentUser) {
    showToast("Sign in to report apps");
    return;
  }
  const modal = document.getElementById("report-modal");
  modal.querySelector(".modal-title").textContent = `Report: ${appName}`;
  const form = document.getElementById("report-form");
  form.dataset.appId = appId;
  form.dataset.appName = appName;
  form.reset();
  clearFormMsg(form);
  modal.classList.add("open");
  markFormClean(form);
}

async function handleReportSubmit(e) {
  e.preventDefault();
  const form = e.target;
  const btn = form.querySelector(".btn-submit");
  const reason = form.querySelector("#report-reason").value.trim();
  const details = form.querySelector("#report-details").value.trim();

  if (!reason) { showFormError(form, "Please choose a reason."); return; }
  if (details.length > 500) { showFormError(form, "Details must be 500 characters or less."); return; }

  btn.disabled = true;
  btn.setAttribute("data-original", btn.textContent);
  btn.textContent = "Sending…";

  try {
    await submitReport({ appId: form.dataset.appId, appName: form.dataset.appName, reason, details });
    markFormClean(form);
    showFormSuccess(form, "Report submitted. Thank you!");
    setTimeout(() => closeModal("report-modal"), 2000);
  } catch (err) {
    showFormError(form, err.message || "Could not send report.");
  } finally {
    btn.disabled = false;
    btn.textContent = btn.getAttribute("data-original") || "Submit Report";
  }
}

// ── Submit App Modal ─────────────────────────────────────────────────────────
function openSubmitModal(preselectedOrgId) {
  if (!currentUser) {
    showToast("Sign in to submit apps");
    return;
  }
  const modal = document.getElementById("submit-modal");
  const form = document.getElementById("submit-form");
  form.reset();
  clearFormMsg(form);
  setupCategorySubcategorySelect("sub-category", "sub-subcategory");

  // Populate org selector
  const ownerSelect = document.getElementById("sub-owner");
  const ownerGroup = document.getElementById("submit-as-group");
  getUserOrgsWithPermission(currentUser.uid, "contributor").then(orgs => {
    ownerSelect.innerHTML = '<option value="user">Personal account</option>';
    orgs.forEach(org => {
      ownerSelect.innerHTML += `<option value="org:${esc(org.id)}">${esc(org.name)}</option>`;
    });
    if (orgs.length > 0) {
      ownerGroup.style.display = "";
      if (preselectedOrgId) ownerSelect.value = `org:${preselectedOrgId}`;
    } else {
      ownerGroup.style.display = "none";
    }
  });

  // Platform-aware form toggling for web-only apps (before modal opens to prevent flash)
  updateFormWebOnlyState("sub", "platforms");

  const subCompContainer = document.getElementById("sub-comparison-editor");
  const subCompInitBtn = document.getElementById("sub-comp-init");
  if (subCompContainer) subCompContainer.innerHTML = "";
  if (subCompInitBtn) subCompInitBtn.style.display = "";

  modal.classList.add("open");

  // Initialize screenshot uploader
  clearScreenshotUploader("sub");
  initScreenshotUploader("sub");
  markFormClean(form);
}

// ── Shared Web-Only Platform State Helper ─────────────────────────────────────
function updateFormWebOnlyState(prefix, checkboxName, opts = {}) {
  const { enforceRequired = true, defaultDownloadPlaceholder = "https://appname.org/download", defaultWebsitePlaceholder = "https://appname.org" } = opts;
  const platforms = [...document.querySelectorAll(`input[name='${checkboxName}']:checked`)].map(el => el.value);
  const webOnly = isWebOnly(platforms);

  const downloadGroup = document.getElementById(`${prefix}-download-group`);
  const downloadInput = document.getElementById(`${prefix}-download`);
  const downloadRequired = document.getElementById(`${prefix}-download-required`);
  const downloadLabel = document.getElementById(`${prefix}-download-label`);
  const websiteOptional = document.getElementById(`${prefix}-website-optional`);
  const websiteRequired = document.getElementById(`${prefix}-website-required`);
  const websiteInput = document.getElementById(`${prefix}-website`);
  const websiteLabel = document.getElementById(`${prefix}-website-label`);
  const hint = document.getElementById(`${prefix}-web-only-hint`);
  const badge = document.getElementById(`${prefix}-web-only-badge`);

  if (webOnly) {
    if (downloadInput) {
      if (enforceRequired) downloadInput.required = false;
      downloadInput.placeholder = "Optional for web apps";
    }
    if (downloadRequired) downloadRequired.style.display = "none";
    if (downloadGroup) downloadGroup.classList.add("field-dimmed");
    if (downloadLabel) downloadLabel.textContent = "Download URL";
    if (websiteOptional) websiteOptional.style.display = "none";
    if (websiteRequired) websiteRequired.style.display = "inline";
    if (websiteInput) {
      if (enforceRequired) websiteInput.required = true;
      websiteInput.placeholder = "https://app-url.com (required for web apps)";
    }
    if (websiteLabel) websiteLabel.textContent = "App URL ";
    if (hint) hint.classList.remove("initially-hidden");
    if (badge) badge.classList.remove("initially-hidden");
  } else {
    if (downloadInput) {
      if (enforceRequired) downloadInput.required = true;
      downloadInput.placeholder = defaultDownloadPlaceholder;
    }
    if (downloadRequired) downloadRequired.style.display = "inline";
    if (downloadGroup) downloadGroup.classList.remove("field-dimmed");
    if (downloadLabel) downloadLabel.textContent = "Download URL";
    if (websiteOptional) websiteOptional.style.display = "inline";
    if (websiteRequired) websiteRequired.style.display = "none";
    if (websiteInput) {
      if (enforceRequired) websiteInput.required = false;
      websiteInput.placeholder = defaultWebsitePlaceholder;
    }
    if (websiteLabel) websiteLabel.textContent = "Website URL ";
    if (hint) hint.classList.add("initially-hidden");
    if (badge) badge.classList.add("initially-hidden");
  }
}

async function handleSubmitApp(e) {
  e.preventDefault();
  const form = e.target;
  const btn = form.querySelector(".btn-submit");
  const platforms = [...form.querySelectorAll("input[name='platforms']:checked")].map(el => el.value);

  if (!currentUser) { showFormError(form, "Sign in required."); return; }
  if (currentUser.emailVerified !== true && userRecord?.emailVerified !== true) {
    showFormError(form, "Verify your email before submitting apps.");
    return;
  }
  if (!platforms.length) { showFormError(form, "Select at least one platform."); return; }

  // Platform-aware URL validation
  const subWebOnly = isWebOnly(platforms);
  const subWebsite = (form.querySelector("#sub-website")?.value || "").trim();
  const subDownload = form.querySelector("#sub-download").value.trim();
  if (subWebOnly && !subWebsite) { showFormError(form, "Website URL is required for web-only apps."); return; }
  if (!subWebOnly && !subDownload) { showFormError(form, "Download URL is required for installable apps."); return; }

  const name = form.querySelector("#sub-name").value.trim();
  const description = form.querySelector("#sub-description").value.trim();
  const uses = form.querySelector("#sub-uses").value.trim();

  if (name.length < 2 || name.length > 100) { showFormError(form, "App name must be 2-100 characters."); return; }
  if (description.length < 10 || description.length > 300) { showFormError(form, "Description must be 10-300 characters."); return; }
  if (uses.length < 10 || uses.length > 300) { showFormError(form, "Uses field must be 10-300 characters."); return; }

  let logo = form.querySelector("#sub-logo").value.trim();
  const logoFile = document.getElementById("sub-logo-file")?._selectedFile;
  if (logo && !logoFile && !isValidLogoURL(logo)) { showFormError(form, "Logo URL must end in .jpg, .jpeg, .png, .svg, or .webp"); return; }

  // If a file was selected, upload it to Firebase Storage
  if (logoFile) {
    btn.disabled = true;
    btn.textContent = "Uploading logo…";
    try {
      logo = await uploadLogoToStorage(logoFile, name);
    } catch (err) {
      showFormError(form, err.message || "Logo upload failed.");
      btn.disabled = false;
      btn.textContent = btn.getAttribute("data-original") || "Submit App";
      return;
    }
  }

  // Parse features (one per line)
  const featuresRaw = (form.querySelector("#sub-features")?.value || "").trim();
  const features = featuresRaw ? featuresRaw.split("\n").map(f => f.trim()).filter(Boolean) : [];

  // Parse tags (comma separated)
  const tagsRaw = (form.querySelector("#sub-tags")?.value || "").trim();
  const tags = tagsRaw ? tagsRaw.split(",").map(t => t.trim().toLowerCase()).filter(Boolean) : [];

  const subCompEl = document.getElementById("sub-comparison-editor");
  let comparisonData = null;
  if (subCompEl && subCompEl.querySelector(".comp-editor")) {
    const compErr = validateComparisonEditor(subCompEl);
    if (compErr) { showFormError(form, compErr); return; }
    comparisonData = getComparisonData(subCompEl);
  }

  // Process screenshots (uploads + URLs)
  btn.disabled = true;
  btn.setAttribute("data-original", btn.textContent);
  let screenshots = [];
  try {
    screenshots = await processScreenshotUploads("sub", name, msg => { btn.textContent = msg; });
  } catch (err) {
    showFormError(form, err.message || "Screenshot upload failed.");
    btn.disabled = false;
    btn.textContent = btn.getAttribute("data-original") || "Submit App";
    return;
  }

  // Parse install methods (label | command, one per line)
  const installRaw = (form.querySelector("#sub-install-methods")?.value || "").trim();
  const installMethods = installRaw ? installRaw.split("\n").map(line => {
    const parts = line.split("|").map(p => p.trim());
    return parts.length >= 2 ? { label: parts[0], command: parts[1] } : null;
  }).filter(Boolean) : [];

  const payload = {
    name,
    logo,
    category: form.querySelector("#sub-category").value,
    subcategory: form.querySelector("#sub-subcategory").value || GENERAL_SUBCATEGORY,
    description,
    fullDescription: (form.querySelector("#sub-full-description")?.value || "").trim(),
    features,
    uses,
    alternative: normalizeAlternativeInput(form.querySelector("#sub-alternative").value),
    download: form.querySelector("#sub-download").value.trim(),
    source: form.querySelector("#sub-source").value.trim(),
    website: (form.querySelector("#sub-website")?.value || "").trim(),
    docs: (form.querySelector("#sub-docs")?.value || "").trim(),
    youtube: (form.querySelector("#sub-youtube")?.value || "").trim(),
    maintainer: form.querySelector("#sub-maintainer").value,
    developer: (form.querySelector("#sub-developer")?.value || "").trim(),
    developerUrl: (form.querySelector("#sub-developer-url")?.value || "").trim(),
    license: (form.querySelector("#sub-license")?.value || ""),
    version: (form.querySelector("#sub-version")?.value || "").trim(),
    fileSize: (form.querySelector("#sub-filesize")?.value || "").trim(),
    tags,
    screenshots,
    installMethods,
    systemRequirements: (form.querySelector("#sub-sysreq")?.value || "").trim(),
    platforms,
    comparisonData,
    userEmail: form.querySelector("#sub-email").value.trim(),
  };

  btn.textContent = "Submitting…";

  try {
    await submitApp(payload);
    clearScreenshotUploader("sub");
    markFormClean(form);
    showFormSuccess(form, "App submitted for review!");
    setTimeout(() => closeModal("submit-modal"), 2500);
  } catch (err) {
    showFormError(form, err.message || "Submission failed.");
  } finally {
    btn.disabled = false;
    btn.textContent = btn.getAttribute("data-original") || "Submit App";
  }
}

// ── Resubmit Modal ───────────────────────────────────────────────────────────
function openResubmitModal(sub) {
  const modal = document.getElementById("resubmit-modal");
  const feedback = document.getElementById("resubmit-feedback");

  // Show feedback from reviewer
  if (sub.changesComment) {
    feedback.innerHTML = `<div class="resubmit-feedback-box"><strong>${iconImg("edit")} Reviewer feedback:</strong> ${esc(sub.changesComment)}</div>`;
  } else {
    feedback.innerHTML = "";
  }

  // Pre-fill form with current submission data
  document.getElementById("resub-id").value = sub.id;
  document.getElementById("resub-name").value = sub.name || "";
  const resubCategorySelect = document.getElementById("resub-category");
  ensureCategoryOption(resubCategorySelect, sub.category);
  resubCategorySelect.value = sub.category || "";
  setupCategorySubcategorySelect("resub-category", "resub-subcategory");
  populateSubcategorySelect("resub-subcategory", sub.category || "", "— Optional —", sub.subcategory || "");
  document.getElementById("resub-logo").value = sub.logo || "";
  document.getElementById("resub-alternative").value = sub.alternative || "";
  document.getElementById("resub-description").value = sub.description || "";
  document.getElementById("resub-uses").value = sub.uses || "";
  document.getElementById("resub-download").value = sub.download || "";
  document.getElementById("resub-source").value = sub.source || "";
  document.getElementById("resub-maintainer").value = sub.maintainer || "individual";
  document.getElementById("resub-website").value = sub.website || "";
  document.getElementById("resub-docs").value = sub.docs || "";
  document.getElementById("resub-youtube").value = sub.youtube || "";
  document.getElementById("resub-version").value = sub.version || "";
  document.getElementById("resub-license").value = sub.license || "";
  document.getElementById("resub-filesize").value = sub.fileSize || "";
  document.getElementById("resub-developer").value = sub.developer || "";
  document.getElementById("resub-developer-url").value = sub.developerUrl || "";
  document.getElementById("resub-full-description").value = sub.fullDescription || "";
  document.getElementById("resub-features").value = (sub.features || []).join("\n");
  document.getElementById("resub-tags").value = (sub.tags || []).join(", ");
  document.getElementById("resub-screenshots").value = "";
  document.getElementById("resub-install-methods").value = (sub.installMethods || []).map(m => m.label + " | " + m.command).join("\n");
  document.getElementById("resub-sysreq").value = sub.systemRequirements || "";

  const resubCompContainer = document.getElementById("resub-comparison-editor");
  const resubCompInitBtn = document.getElementById("resub-comp-init");
  if (resubCompContainer) {
    resubCompContainer.innerHTML = "";
    if (sub.comparisonData?.columns?.length) {
      initComparisonEditor(resubCompContainer, sub.comparisonData);
      if (resubCompInitBtn) resubCompInitBtn.style.display = "none";
    } else if (resubCompInitBtn) {
      resubCompInitBtn.style.display = "";
    }
  }

  // Initialize screenshot uploader with existing screenshots
  prefillScreenshotUrls("resub", sub.screenshots || []);
  initScreenshotUploader("resub");

  // Check platforms
  document.querySelectorAll("input[name='resub-platforms']").forEach(cb => {
    cb.checked = (sub.platforms || []).includes(cb.value);
  });

  clearFormMsg(document.getElementById("resubmit-form"));

  // Platform-aware form toggling for resubmit (before modal opens to prevent flash)
  updateFormWebOnlyState("resub", "resub-platforms");

  modal.classList.add("open");
  markFormClean(document.getElementById("resubmit-form"));
}

async function handleResubmit(e) {
  e.preventDefault();
  const form = e.target;
  const btn = form.querySelector(".btn-submit");
  const subId = document.getElementById("resub-id").value;
  const platforms = [...form.querySelectorAll("input[name='resub-platforms']:checked")].map(el => el.value);

  if (!platforms.length) { showFormError(form, "Select at least one platform."); return; }

  // Platform-aware URL validation for resubmit
  const resubWebOnly = isWebOnly(platforms);
  const resubWebsite = (document.getElementById("resub-website")?.value || "").trim();
  const resubDownload = document.getElementById("resub-download").value.trim();
  if (resubWebOnly && !resubWebsite) { showFormError(form, "Website URL is required for web-only apps."); return; }
  if (!resubWebOnly && !resubDownload) { showFormError(form, "Download URL is required for installable apps."); return; }

  const resubLogo = document.getElementById("resub-logo").value.trim();
  if (resubLogo && !isValidLogoURL(resubLogo)) { showFormError(form, "Logo URL must end in .jpg, .jpeg, .png, or .svg"); return; }

  const resubCompEl = document.getElementById("resub-comparison-editor");
  let comparisonData = null;
  if (resubCompEl && resubCompEl.querySelector(".comp-editor")) {
    const compErr = validateComparisonEditor(resubCompEl);
    if (compErr) { showFormError(form, compErr); return; }
    comparisonData = getComparisonData(resubCompEl);
  }

  // Process screenshot uploads
  btn.disabled = true;
  btn.textContent = "Processing screenshots…";
  let resubScreenshots = [];
  try {
    const resubAppName = document.getElementById("resub-name").value.trim();
    resubScreenshots = await processScreenshotUploads("resub", resubAppName, msg => { btn.textContent = msg; });
  } catch (ssErr) {
    showFormError(form, ssErr.message || "Screenshot upload failed.");
    btn.disabled = false;
    btn.textContent = "Resubmit for Review";
    return;
  }

  const updatedData = {
    name: document.getElementById("resub-name").value.trim(),
    logo: resubLogo,
    category: document.getElementById("resub-category").value,
    subcategory: document.getElementById("resub-subcategory").value || GENERAL_SUBCATEGORY,
    description: document.getElementById("resub-description").value.trim(),
    uses: document.getElementById("resub-uses").value.trim(),
    alternative: normalizeAlternativeInput(document.getElementById("resub-alternative").value),
    download: document.getElementById("resub-download").value.trim(),
    source: document.getElementById("resub-source").value.trim(),
    maintainer: document.getElementById("resub-maintainer").value,
    platforms,
    website: (document.getElementById("resub-website")?.value || "").trim(),
    docs: (document.getElementById("resub-docs")?.value || "").trim(),
    youtube: (document.getElementById("resub-youtube")?.value || "").trim(),
    version: (document.getElementById("resub-version")?.value || "").trim(),
    license: (document.getElementById("resub-license")?.value || ""),
    fileSize: (document.getElementById("resub-filesize")?.value || "").trim(),
    developer: (document.getElementById("resub-developer")?.value || "").trim(),
    developerUrl: (document.getElementById("resub-developer-url")?.value || "").trim(),
    fullDescription: (document.getElementById("resub-full-description")?.value || "").trim(),
    systemRequirements: (document.getElementById("resub-sysreq")?.value || "").trim(),
    features: (document.getElementById("resub-features")?.value || "").trim().split("\n").map(f => f.trim()).filter(Boolean),
    tags: (document.getElementById("resub-tags")?.value || "").trim().split(",").map(t => t.trim().toLowerCase()).filter(Boolean),
    screenshots: resubScreenshots,
    installMethods: (document.getElementById("resub-install-methods")?.value || "").trim().split("\n").map(line => {
      const parts = line.split("|").map(p => p.trim());
      return parts.length >= 2 ? { label: parts[0], command: parts[1] } : null;
    }).filter(Boolean),
    comparisonData,
  };

  if (updatedData.name.length < 2) { showFormError(form, "App name must be at least 2 characters."); return; }
  if (updatedData.description.length < 10) { showFormError(form, "Description must be at least 10 characters."); return; }

  btn.textContent = "Resubmitting…";
  try {
    await updateSubmission(subId, currentUser.uid, updatedData);
    clearScreenshotUploader("resub");
    markFormClean(form);
    showFormSuccess(form, "Resubmitted for review!");
    setTimeout(() => {
      closeModal("resubmit-modal");
      showProfile(null);
    }, 2000);
  } catch (err) {
    showFormError(form, err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Resubmit for Review";
  }
}

// ── Validation Helpers ────────────────────────────────────────────────────────
function isValidLogoURL(url) {
  if (!url) return true; // logo is optional
  try {
    const parsed = new URL(url, location.href);
    // Allow local backend R2 media proxy routes on same origin
    if (parsed.origin === location.origin && parsed.pathname.startsWith("/api/media/file/")) {
      return /\.(jpe?g|png|webp|avif|svg|ico)(\?.*)?$/i.test(parsed.pathname);
    }
    // Only allow https: scheme for external URLs
    if (parsed.protocol !== "https:") return false;
    // Allowlist of trusted image hostnames
    const trustedHosts = [
      "firebasestorage.googleapis.com",
      "cdn.openlib.online",
      "raw.githubusercontent.com",
      "i.imgur.com",
      "imgur.com",
      "upload.wikimedia.org"
    ];
    const isTrustedHost = trustedHosts.some(h => parsed.hostname === h || parsed.hostname.endsWith("." + h));
    if (isTrustedHost || parsed.hostname.endsWith(".r2.dev")) return true;
    // SVG URLs are rendered via <img>; uploaded SVG logos are validated separately.
    return /\.(jpe?g|png|webp|avif|svg|ico)(\?.*)?$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

// ── Screenshot Upload Helpers ────────────────────────────────────────────────
const MAX_SCREENSHOTS = 8;
const SCREENSHOT_FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function normalizeScreenshotUrlItems(items) {
  return (items || [])
    .map(item => typeof item === "string" ? { url: item } : item)
    .filter(item => item && (item.url || item.replacementFile));
}

function validateScreenshotFile(file) {
  if (!SCREENSHOT_FILE_TYPES.includes(file.type)) {
    return "Invalid type. Use JPG, PNG, or WebP.";
  }
  if (file.size > 5 * 1024 * 1024) {
    return "Too large. Max 5 MB.";
  }
  return "";
}

function initScreenshotUploader(prefix) {
  // prefix: "sub", "er", "resub", or "aa"
  const fileInput = document.getElementById(`${prefix}-screenshot-files`);
  const previewsContainer = document.getElementById(`${prefix}-screenshot-previews`);
  if (!fileInput || !previewsContainer) return;

  // Store file list on the container element
  if (!previewsContainer._screenshotFiles) previewsContainer._screenshotFiles = [];
  if (!previewsContainer._screenshotUrls) previewsContainer._screenshotUrls = [];
  previewsContainer._screenshotUrls = normalizeScreenshotUrlItems(previewsContainer._screenshotUrls);

  if (fileInput._screenshotUploaderBound) return;
  fileInput._screenshotUploaderBound = true;
  fileInput.addEventListener("change", () => {
    const newFiles = [...fileInput.files];
    const existing = previewsContainer._screenshotFiles.length + previewsContainer._screenshotUrls.length;
    const allowed = Math.max(0, MAX_SCREENSHOTS - existing);

    if (newFiles.length > allowed) {
      showToast(`Max ${MAX_SCREENSHOTS} screenshots. Only adding ${allowed} more.`);
    }

    newFiles.slice(0, allowed).forEach(file => {
      const fileError = validateScreenshotFile(file);
      if (fileError) {
        showToast(`${file.name}: ${fileError}`);
        return;
      }
      previewsContainer._screenshotFiles.push(file);
    });

    fileInput.value = "";
    renderScreenshotPreviews(prefix);
  });
}

function renderScreenshotPreviews(prefix) {
  const container = document.getElementById(`${prefix}-screenshot-previews`);
  if (!container) return;
  const files = container._screenshotFiles || [];
  const urls = normalizeScreenshotUrlItems(container._screenshotUrls);
  container._screenshotUrls = urls;
  const items = [];

  urls.forEach((item, i) => {
    const hasReplacement = !!item.replacementFile;
    const previewUrl = hasReplacement ? URL.createObjectURL(item.replacementFile) : item.url;
    items.push(`
      <div class="screenshot-preview-item" data-type="url" data-index="${i}">
        <img src="${escUrl(previewUrl)}" alt="Screenshot" onerror="this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2280%22 height=%2260%22><rect fill=%22%23333%22 width=%2280%22 height=%2260%22/><text x=%2240%22 y=%2234%22 fill=%22%23999%22 font-size=%2210%22 text-anchor=%22middle%22>Error</text></svg>'">
        <button type="button" class="screenshot-remove-btn" data-type="url" data-index="${i}" title="Remove">✕</button>
        <label class="screenshot-replace-btn" title="Replace screenshot">
          Replace
          <input type="file" class="screenshot-replace-input" data-index="${i}" accept=".jpg,.jpeg,.png,.webp">
        </label>
        ${hasReplacement ? `<button type="button" class="screenshot-undo-replace" data-index="${i}" title="Keep original">Undo</button>` : ""}
        <span class="screenshot-badge">${hasReplacement ? "Replace" : "Existing"}</span>
      </div>`);
  });

  files.forEach((file, i) => {
    const objectUrl = URL.createObjectURL(file);
    items.push(`
      <div class="screenshot-preview-item" data-type="file" data-index="${i}">
        <img src="${objectUrl}" alt="${esc(file.name)}">
        <button type="button" class="screenshot-remove-btn" data-type="file" data-index="${i}" title="Remove">✕</button>
        <span class="screenshot-badge">Upload</span>
      </div>`);
  });

  container.innerHTML = items.length
    ? items.join("")
    : '<p class="screenshot-empty">No screenshots added yet</p>';

  // Bind remove buttons
  container.querySelectorAll(".screenshot-remove-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const type = btn.dataset.type;
      const idx = parseInt(btn.dataset.index, 10);
      if (type === "file") container._screenshotFiles.splice(idx, 1);
      else container._screenshotUrls.splice(idx, 1);
      renderScreenshotPreviews(prefix);
    });
  });

  container.querySelectorAll(".screenshot-replace-input").forEach(input => {
    input.addEventListener("change", () => {
      const file = input.files[0];
      if (!file) return;
      const fileError = validateScreenshotFile(file);
      if (fileError) {
        showToast(`${file.name}: ${fileError}`);
        input.value = "";
        return;
      }
      const idx = parseInt(input.dataset.index, 10);
      const urlItems = normalizeScreenshotUrlItems(container._screenshotUrls);
      if (urlItems[idx]) urlItems[idx].replacementFile = file;
      container._screenshotUrls = urlItems;
      renderScreenshotPreviews(prefix);
    });
  });

  container.querySelectorAll(".screenshot-undo-replace").forEach(btn => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.dataset.index, 10);
      const urlItems = normalizeScreenshotUrlItems(container._screenshotUrls);
      if (urlItems[idx]) delete urlItems[idx].replacementFile;
      container._screenshotUrls = urlItems;
      renderScreenshotPreviews(prefix);
    });
  });
}

function clearScreenshotUploader(prefix) {
  const container = document.getElementById(`${prefix}-screenshot-previews`);
  if (container) {
    container._screenshotFiles = [];
    container._screenshotUrls = [];
    container.innerHTML = '';
  }
}

function prefillScreenshotUrls(prefix, urls) {
  const container = document.getElementById(`${prefix}-screenshot-previews`);
  if (!container) return;
  container._screenshotFiles = [];
  container._screenshotUrls = (urls || []).map(url => ({ url }));
  renderScreenshotPreviews(prefix);
}

async function processScreenshotUploads(prefix, appName, statusCallback) {
  const container = document.getElementById(`${prefix}-screenshot-previews`);
  if (!container) return [];

  const files = container._screenshotFiles || [];
  const urlItems = normalizeScreenshotUrlItems(container._screenshotUrls);

  // Also read any URLs from the fallback textarea
  const textarea = document.getElementById(`${prefix}-screenshots`);
  const textareaUrls = textarea
    ? textarea.value.trim().split("\n").map(u => u.trim()).filter(Boolean)
    : [];

  const retainedUrls = [];
  for (let i = 0; i < urlItems.length; i++) {
    const item = urlItems[i];
    if (item.replacementFile) {
      if (statusCallback) statusCallback(`Uploading replacement ${i + 1}/${urlItems.length}…`);
      retainedUrls.push(await uploadScreenshotToStorage(item.replacementFile, appName, i));
    } else if (item.url) {
      retainedUrls.push(item.url);
    }
  }

  // Upload files
  const uploadedUrls = [];
  for (let i = 0; i < files.length; i++) {
    if (statusCallback) statusCallback(`Uploading screenshot ${i + 1}/${files.length}…`);
    const url = await uploadScreenshotToStorage(files[i], appName, i);
    uploadedUrls.push(url);
  }

  return [...new Set([...retainedUrls, ...textareaUrls, ...uploadedUrls])];
}

// ── Modal Utilities ──────────────────────────────────────────────────────────
const UNSAVED_FORM_IDS = [
  "report-form",
  "submit-form",
  "edit-request-form",
  "create-org-form",
  "resubmit-form",
  "admin-add-app-form"
];

function fileMeta(file) {
  return file ? { name: file.name, size: file.size, type: file.type, lastModified: file.lastModified } : null;
}

function serializeComparisonEditorState(container) {
  const editor = container?.querySelector?.(".comp-editor");
  if (!editor) return null;
  return {
    id: container.id || "",
    columns: [...editor.querySelectorAll(".comp-col-input")].map(input => input.value),
    rows: [...editor.querySelectorAll(".comp-row")].map(row => ({
      feature: row.querySelector(".comp-feature-input")?.value || "",
      values: [...row.querySelectorAll(".comp-cell")].map(cell => ({
        type: cell.querySelector(".comp-cell-type")?.value || "",
        text: cell.querySelector(".comp-cell-text")?.value || ""
      }))
    }))
  };
}

function serializeFormState(form) {
  if (!form) return "";
  const fields = [...form.elements]
    .filter(el => el.name || el.id)
    .filter(el => el.id !== "sub-owner")
    .filter(el => !["button", "submit", "reset", "hidden"].includes((el.type || "").toLowerCase()))
    .map(el => {
      const type = (el.type || "").toLowerCase();
      if (type === "file") {
        return [el.id || el.name, [...(el.files || [])].map(fileMeta)];
      }
      if (type === "checkbox" || type === "radio") {
        return [el.id || el.name, el.checked];
      }
      return [el.id || el.name, el.value];
    });
  const screenshots = [...form.querySelectorAll(".screenshot-previews")].map(container => ({
    id: container.id,
    files: (container._screenshotFiles || []).map(fileMeta),
    urls: normalizeScreenshotUrlItems(container._screenshotUrls).map(item => ({
      url: item.url || "",
      replacementFile: fileMeta(item.replacementFile)
    }))
  }));
  const comparisons = [...form.querySelectorAll("[id$='comparison-editor']")]
    .map(serializeComparisonEditorState)
    .filter(Boolean);
  return JSON.stringify({ fields, screenshots, comparisons });
}

function markFormClean(form) {
  if (form) form.dataset.cleanSnapshot = serializeFormState(form);
}

function isFormActive(form) {
  if (!form) return false;
  const modal = form.closest(".modal-overlay");
  if (modal) return modal.classList.contains("open");
  return form.offsetParent !== null;
}

function formHasUnsavedWork(form) {
  if (!isFormActive(form)) return false;
  if (!form.dataset.cleanSnapshot) markFormClean(form);
  return serializeFormState(form) !== form.dataset.cleanSnapshot;
}

function getUnsavedForms(scope = document) {
  return UNSAVED_FORM_IDS
    .map(id => scope.querySelector ? scope.querySelector(`#${id}`) : document.getElementById(id))
    .filter(Boolean)
    .filter(formHasUnsavedWork);
}

function hasActiveUnsavedWork() {
  return getUnsavedForms(document).length > 0;
}

function confirmDiscardUnsaved(scope = document) {
  const dirtyForms = getUnsavedForms(scope);
  if (!dirtyForms.length) return true;
  const discard = confirm("You have unsaved changes. Leave without saving?");
  if (discard) dirtyForms.forEach(markFormClean);
  return discard;
}

function closeModal(id, opts = {}) {
  const modal = document.getElementById(id);
  if (!modal) return false;
  if (!opts.force && !confirmDiscardUnsaved(modal)) return false;
  modal.classList.remove("open");
  return true;
}

window.addEventListener("beforeunload", e => {
  if (!hasActiveUnsavedWork()) return;
  e.preventDefault();
  e.returnValue = "";
  return "";
});

function showFormError(form, msg)   { setMsg(form, msg, "error"); }
function showFormSuccess(form, msg) { setMsg(form, msg, "success"); }
function clearFormMsg(form)         { setMsg(form, "", ""); }
function setMsg(form, text, cls) {
  const el = form.querySelector(".form-msg");
  if (!el) return;
  el.textContent = text;
  el.className = cls ? `form-msg ${cls}` : "form-msg";
}

// [VULN-H FIX] Inline modal for admin profile lookups (replaces alert())
function showProfileLookupModal(title, record) {
  let overlay = document.getElementById("profile-lookup-modal");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "profile-lookup-modal";
    overlay.className = "modal-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.innerHTML = `<div class="modal"><div class="modal-header"><h2 class="modal-title"></h2><button class="modal-close" aria-label="Close modal">\u2715</button></div><div class="modal-body"></div></div>`;
    document.body.appendChild(overlay);
    overlay.querySelector(".modal-close").addEventListener("click", () => overlay.classList.remove("open"));
    overlay.addEventListener("click", e => { if (e.target === overlay) overlay.classList.remove("open"); });
  }
  overlay.querySelector(".modal-title").textContent = title;
  overlay.querySelector(".modal-body").innerHTML = `
    <p><strong>Name:</strong> ${esc(record.displayName || "\u2014")}</p>
    <p><strong>Email:</strong> ${esc(record.email || "\u2014")}</p>
    <p><strong>Role:</strong> ${esc(record.role || "user")}</p>
    <p><strong>Provider:</strong> ${esc((record.linkedProviders || []).join(", ") || record.provider || "\u2014")}</p>
    <p><strong>Joined:</strong> ${record.createdAt ? esc(new Date(record.createdAt).toLocaleDateString()) : "\u2014"}</p>
    <p><strong>UID:</strong> <code>${esc(record.uid || record.id || "\u2014")}</code></p>`;
  overlay.classList.add("open");
}

// ── Theme ────────────────────────────────────────────────────────────────────
function initTheme() {
  const saved = localStorage.getItem("openlib_theme") || "dark";
  document.documentElement.setAttribute("data-theme", saved);
  updateThemeIcon(saved);
}

function toggleTheme() {
  const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("openlib_theme", next);
  updateThemeIcon(next);
}

function updateThemeIcon(theme) {
  const icon = document.getElementById("theme-icon");
  if (!icon) return;
  const nextMode = theme === "dark" ? "light" : "dark";
  const label = nextMode === "light" ? "Switch to light theme" : "Switch to dark theme";
  icon.innerHTML = iconImg(theme === "dark" ? "sun" : "moon", "ui-icon theme-mode-icon");
  const toggle = document.getElementById("theme-toggle");
  if (toggle) {
    toggle.setAttribute("aria-label", label);
    toggle.setAttribute("title", label);
  }
}

// ── Auth UI ──────────────────────────────────────────────────────────────────
async function updateAuthUI(user) {
  currentUser = user;
  const trigger = document.getElementById("auth-trigger");
  const content = document.getElementById("auth-content");
  const adminLink = document.getElementById("admin-nav-link");
  const profileLink = document.getElementById("profile-nav-link");

  if (user) {
    trigger.dataset.authState = "signed-in";
    // Resolve profile, governance role, and Firebase UID aliases from Supabase backend
    userRecord = await createOrUpdateUserRecord(user);
    if (!userRecord) {
      isSiteAdmin = false;
      isAdmin = false;
      canModerateContent = false;
      if (adminLink) adminLink.style.display = "none";
      trigger.dataset.authState = "signed-out";
      trigger.innerHTML = `<span id="auth-icon">${iconImg("account")}</span><span id="auth-label">Sign in</span>`;
      content.innerHTML = `
        <button class="auth-option google" id="google-signin-btn">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>
          Google
        </button>
      `;
      return;
    }
    isSiteAdmin = userRecord && roleCanManageUsers(userRecord.role);
    isAdmin = userRecord && roleCanManageSite(userRecord.role);
    canModerateContent = userRecord && roleCanModerateContent(userRecord.role);
    if (isAdmin) syncCurrentVersion({ force: true });

    // Show/hide admin link; hide Profile nav link (use auth dropdown instead)
    if (adminLink) {
      adminLink.style.display = canModerateContent ? "inline-flex" : "none";
      adminLink.setAttribute("title", isAdmin ? "Admin" : "Review");
      adminLink.innerHTML = `${iconImg("settings")} ${isAdmin ? "Admin" : "Review"}`;
    }
    if (profileLink) profileLink.style.display = "none";

    const avatarHtml = user.photoURL
      ? `<img class="auth-avatar" src="${escUrl(user.photoURL)}" alt="" referrerpolicy="no-referrer">`
      : `<span id="auth-icon">✓</span>`;
    trigger.innerHTML = `${avatarHtml}<span id="auth-label">${esc(user.displayName || "Account")}</span>`;
    const linkedProviders = getLinkedProviders();
    const providerName = authProviderName(user.providerData?.[0]?.providerId);
    const linkedDisplay = formatAuthProviderList(linkedProviders);
    content.innerHTML = `
      <div class="user-info">
        ${user.photoURL ? `<img class="auth-dropdown-avatar" src="${escUrl(user.photoURL)}" alt="" referrerpolicy="no-referrer">` : ""}
        <div class="user-name">${esc(user.displayName || "User")} ${verifiedBadge(userRecord)}</div>
        <div class="user-email">${esc(user.email || "")}</div>
        <div class="user-provider">Signed in via ${esc(linkedDisplay || providerName)}</div>
        <div class="user-role">${roleBadge(userRecord?.role || "user")}</div>
      </div>
      <a href="/profile" class="auth-option profile-link">${iconImg("account")} My Profile</a>
      <button class="auth-option signout" id="signout-btn">${iconImg("logout")} Sign Out</button>
    `;
  } else {
    trigger.dataset.authState = "signed-out";
    userRecord = null;
    isAdmin = false;
    isSiteAdmin = false;
    canModerateContent = false;
    if (adminLink) adminLink.style.display = "none";
    if (profileLink) profileLink.style.display = "none";
    trigger.innerHTML = `<span id="auth-icon">${iconImg("account")}</span><span id="auth-label">Sign in</span>`;
    content.innerHTML = `
      <button class="auth-option google" id="google-signin-btn">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>
        Google
      </button>
      ${isGitHubAuthEnabled() ? `<button class="auth-option github" id="github-signin-btn">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/></svg>
        GitHub
      </button>` : ""}
    `;
  }
}

function handleSignInFailure(err, closeMenu) {
  if (!err) return;

  if (err.code === "auth/account-exists-with-different-credential") {
    closeMenu?.();
    showAccountLinkingModal(err.email, err.existingProvider, err.attemptedProvider);
    return;
  }

  if (
    err.code === "auth/popup-closed-by-user" ||
    err.code === "auth/cancelled-popup-request" ||
    err.code === "auth/redirect-cancelled-by-user"
  ) {
    return;
  }

  if (err.code === "auth/provider-disabled") {
    showToast(err.message || "This sign-in provider is temporarily disabled.");
    return;
  }

  if (err.code === "access_denied" || err.code === "auth/oauth-callback-error") {
    showToast("Sign-in was cancelled or denied. Please try again.");
    return;
  }

  let message = err.code === "auth/unauthorized-domain"
    ? "Sign-in failed: add this domain in Auth settings."
    : `Sign-in failed: ${err.message || err.code || "Unknown error"}`;
  if (err.code === "auth/credential-already-in-use") {
    message = "That SSO account is already linked to another OpenLib user.";
  }
  showToast(message);
}

async function startProviderAuth(providerName) {
  const providerLabel = providerName === "google" ? "Google" : "GitHub";
  showToast(`Opening ${providerLabel} sign-in…`);
  const user = providerName === "google" ? await signInWithGoogle() : await signInWithGitHub();
  if (user) showToast(`Signed in with ${providerLabel} ✓`);
  return user;
}

function setupAuthHandlers() {
  const trigger = document.getElementById("auth-trigger");
  const dropdown = document.getElementById("auth-dropdown");
  const backdrop = document.createElement("div");
  backdrop.className = "auth-backdrop";
  backdrop.hidden = true;
  document.body.appendChild(backdrop);
  dropdown.classList.add("auth-dropdown-portal");
  document.body.appendChild(dropdown);

  const isMobileAuthSheet = () => window.matchMedia("(max-width: 640px)").matches;

  function positionAuthDropdown() {
    const rect = trigger.getBoundingClientRect();
    const top = Math.round(rect.bottom + 8);

    if (isMobileAuthSheet()) {
      dropdown.style.setProperty("--auth-dropdown-top", `${top}px`);
      dropdown.style.removeProperty("--auth-dropdown-right");
      return;
    }

    const right = Math.max(12, Math.round(window.innerWidth - rect.right));
    dropdown.style.setProperty("--auth-dropdown-top", `${top}px`);
    dropdown.style.setProperty("--auth-dropdown-right", `${right}px`);
  }

  function setAuthDropdownOpen(open) {
    if (open) positionAuthDropdown();
    dropdown.classList.toggle("open", open);
    backdrop.classList.toggle("open", open && isMobileAuthSheet());
    backdrop.hidden = !(open && isMobileAuthSheet());
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function toggleAuthDropdown(e) {
    e.preventDefault();
    e.stopPropagation();
    setAuthDropdownOpen(!dropdown.classList.contains("open"));
  }

  trigger.addEventListener("click", toggleAuthDropdown);

  document.addEventListener("click", e => {
    if (!e.target.closest(".auth-menu") && !e.target.closest("#auth-dropdown")) {
      setAuthDropdownOpen(false);
    }
  });

  backdrop.addEventListener("click", () => setAuthDropdownOpen(false));
  window.addEventListener("resize", () => {
    if (dropdown.classList.contains("open")) setAuthDropdownOpen(true);
  });

  async function startProviderSignIn(providerName) {
    try {
      setAuthDropdownOpen(false);
      const signedInUser = await startProviderAuth(providerName);
      if (signedInUser) await updateAuthUI(signedInUser);
    } catch (err) {
      handleSignInFailure(err, () => setAuthDropdownOpen(false));
    }
  }

  document.addEventListener("click", async e => {
    if (e.target.closest("#google-signin-btn")) {
      e.preventDefault();
      e.stopPropagation();
      await startProviderSignIn("google");
      return;
    }
    if (e.target.closest("#github-signin-btn")) {
      e.preventDefault();
      e.stopPropagation();
      await startProviderSignIn("github");
      return;
    }
    if (e.target.closest("#signout-btn")) {
      e.preventDefault();
      e.stopPropagation();
      try {
        await signOutUser();
        setAuthDropdownOpen(false);
        showToast("Signed out");
      } catch (err) {
        showToast("Sign-out failed: " + err.message);
      }
    }
    const profileLink = e.target.closest(".profile-link");
    if (profileLink) {
      e.preventDefault();
      setAuthDropdownOpen(false);
      navigateTo("/profile");
    }
  });
}

// ── Account Linking Modal ────────────────────────────────────────────────────
function showAccountLinkingModal(email, existingProvider, attemptedProvider) {
  const modal = document.getElementById("account-link-modal");
  if (!modal) return;

  const providerName = authProviderName(existingProvider);
  const attemptedName = authProviderName(attemptedProvider);

  modal.querySelector("#link-modal-email").textContent = email || "your email";
  modal.querySelector("#link-modal-existing-provider").textContent = providerName;
  modal.querySelector("#link-modal-attempted-provider").textContent = attemptedName;

  const linkBtn = modal.querySelector("#link-modal-signin-btn");
  linkBtn.textContent = "Sign in with " + providerName;
  linkBtn.dataset.provider = existingProvider;
  linkBtn.classList.toggle("google", existingProvider === "google.com");
  linkBtn.classList.toggle("github", existingProvider === "github.com");

  modal.classList.add("open");
}

function hideAccountLinkingModal() {
  const modal = document.getElementById("account-link-modal");
  if (modal) modal.classList.remove("open");
}

function setupAccountLinkingModal() {
  const modal = document.getElementById("account-link-modal");
  if (!modal) return;

  // "Sign in with [existing provider]" button — signs in and auto-links
  modal.querySelector("#link-modal-signin-btn")?.addEventListener("click", async () => {
    const linkBtn = modal.querySelector("#link-modal-signin-btn");
    const provider = linkBtn.dataset.provider;
    linkBtn.disabled = true;
    try {
      let linkedUser = null;
      if (provider === "google.com") {
        linkedUser = await signInWithGoogle();
      } else if (provider === "github.com") {
        linkedUser = await signInWithGitHub();
      }
      hideAccountLinkingModal();
      if (!linkedUser) {
        showToast(`Continue with ${authProviderName(provider)} to finish linking`);
        return;
      }
      await updateAuthUI(linkedUser);
      showToast("Accounts linked successfully ✓");
    } catch (err) {
      if (err.code === "auth/popup-closed-by-user" || err.code === "auth/cancelled-popup-request") {
        return;
      }
      showToast("Linking failed: " + err.message);
    } finally {
      linkBtn.disabled = false;
    }
  });

  // Cancel button(s)
  modal.querySelector("#link-modal-cancel-btn")?.addEventListener("click", () => {
    clearPendingLinkData();
    hideAccountLinkingModal();
  });
  modal.querySelector("#link-modal-cancel-btn-secondary")?.addEventListener("click", () => {
    clearPendingLinkData();
    hideAccountLinkingModal();
  });

  // Close on backdrop click
  modal.addEventListener("click", e => {
    if (e.target === modal) {
      clearPendingLinkData();
      hideAccountLinkingModal();
    }
  });
}

async function initAuth() {
  let redirectUser = null;
  try {
    redirectUser = await completeRedirectSignIn();
  } catch (err) {
    handleSignInFailure(err);
  }

  await updateAuthUI(redirectUser || getCurrentUser());
  onUserAuthStateChanged(async user => {
    await updateAuthUI(user);
  });
  setupAuthHandlers();
  setupAccountLinkingModal();
  if (redirectUser) {
    showToast("Signed in successfully ✓");
  }
}

// ── Toast ────────────────────────────────────────────────────────────────────
function showToast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._tid);
  t._tid = setTimeout(() => t.classList.remove("show"), 2600);
}

function debounce(fn, ms) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// ── Meta helpers ─────────────────────────────────────────────────────────────
const BASE_URL = CANONICAL_ORIGIN;

function navigateTo(path) {
  if (path !== location.pathname + location.search + location.hash) {
    history.pushState(null, "", path);
  }
  handleRoute();
  window.scrollTo({ top: 0, left: 0, behavior: "auto" });
}

function updatePageMeta({
  title,
  description,
  keywords,
  url,
  robots = "index, follow, max-snippet:-1, max-image-preview:large",
  image,
  imageAlt,
  type
}) {
  if (title) document.title = title;

  const setMetaAttr = (selector, attr, val, createTag) => {
    if (!val) return;
    let el = document.querySelector(selector);
    if (!el && createTag) {
      el = document.createElement(createTag.tagName || "meta");
      for (const [k, v] of Object.entries(createTag.attrs || {})) {
        el.setAttribute(k, v);
      }
      document.head.appendChild(el);
    }
    if (el) el.setAttribute(attr, val);
  };

  const canonicalUrl = url || `${BASE_URL}${location.pathname}`;
  const imgUrl = image || `${BASE_URL}/og-image.png`;
  const imgAlt = imageAlt || title || "OpenLib";
  const pageType = type || (canonicalUrl.includes("/app/") ? "article" : "website");
  const kwStr = Array.isArray(keywords)
    ? keywords.filter(Boolean).join(", ")
    : (keywords || "open source, free software, FOSS, app library, software alternatives, open-source apps, Linux apps, free alternatives");

  setMetaAttr("#meta-description, meta[name=\"description\"]", "content", description || "Discover free alternatives. Rate what you use. Own your software stack.", { attrs: { name: "description", id: "meta-description" } });
  setMetaAttr("#meta-keywords, meta[name=\"keywords\"]", "content", kwStr, { attrs: { name: "keywords", id: "meta-keywords" } });
  setMetaAttr("#meta-robots, meta[name=\"robots\"]", "content", robots, { attrs: { name: "robots", id: "meta-robots" } });
  setMetaAttr("#canonical-url, link[rel=\"canonical\"]", "href", canonicalUrl, { tagName: "link", attrs: { rel: "canonical", id: "canonical-url" } });

  // Open Graph
  setMetaAttr("#og-site-name, meta[property=\"og:site_name\"]", "content", "OpenLib", { attrs: { property: "og:site_name" } });
  setMetaAttr("#og-type, meta[property=\"og:type\"]", "content", pageType, { attrs: { property: "og:type", id: "og-type" } });
  setMetaAttr("#og-url, meta[property=\"og:url\"]", "content", canonicalUrl, { attrs: { property: "og:url", id: "og-url" } });
  setMetaAttr("#og-title, meta[property=\"og:title\"]", "content", title, { attrs: { property: "og:title", id: "og-title" } });
  setMetaAttr("#og-description, meta[property=\"og:description\"]", "content", description || "", { attrs: { property: "og:description", id: "og-description" } });
  setMetaAttr("#og-image, meta[property=\"og:image\"]", "content", imgUrl, { attrs: { property: "og:image", id: "og-image" } });
  setMetaAttr("#og-image-alt, meta[property=\"og:image:alt\"]", "content", imgAlt, { attrs: { property: "og:image:alt", id: "og-image-alt" } });

  // Twitter Card
  setMetaAttr("#tw-card, meta[name=\"twitter:card\"]", "content", "summary_large_image", { attrs: { name: "twitter:card" } });
  setMetaAttr("#tw-title, meta[name=\"twitter:title\"]", "content", title, { attrs: { name: "twitter:title", id: "tw-title" } });
  setMetaAttr("#tw-description, meta[name=\"twitter:description\"]", "content", description || "", { attrs: { name: "twitter:description", id: "tw-description" } });
  setMetaAttr("#tw-url, meta[name=\"twitter:url\"]", "content", canonicalUrl, { attrs: { name: "twitter:url", id: "tw-url" } });
  setMetaAttr("#tw-image, meta[name=\"twitter:image\"]", "content", imgUrl, { attrs: { name: "twitter:image", id: "tw-image" } });
}

function getAppMetaProps(app) {
  if (!app) return null;
  const altNames = formatAlternativeTargets(app, "");
  let title;
  let description;
  if (altNames) {
    title = `${app.name} — Free Open Source Alternative to ${altNames} | OpenLib`;
    description = `${app.name} is a free, open-source alternative to ${altNames}. ${(app.description || app.uses || "").slice(0, 150)}`;
  } else {
    const cat = categoryDisplayText(app) || "Software";
    title = `${app.name} — Free & Open Source ${cat} | OpenLib`;
    description = `${app.name} is a free, open-source ${cat.toLowerCase()}. ${(app.description || app.uses || "").slice(0, 150)}`;
  }
  const alternativeTargets = getAlternativeTargets(app);
  const keywords = [
    app.name,
    `${app.name} open source`,
    `${app.name} download`,
    `${app.name} alternative`,
    ...(alternativeTargets.map(target => `alternative to ${target}`)),
    ...(app.tags || []),
    app.category,
    app.subcategory,
    "free software",
    "FOSS"
  ].filter(Boolean);

  return {
    title,
    description,
    keywords,
    url: `${BASE_URL}/app/${encodeURIComponent(app.id)}`,
    image: app.logo || `${BASE_URL}/og-image.png`,
    imageAlt: `${app.name} logo`,
    type: "article"
  };
}

function autoUpdatePageMeta(path = location.pathname, context = {}) {
  const normPath = (path || "/").toLowerCase();

  if (normPath.match(/^\/app\/[^/]+\/reviews$/)) {
    const appId = decodeURIComponent(path.replace("/app/", "").replace("/reviews", ""));
    const app = context.app || apps.find(a => a.id === appId);
    const appName = app ? app.name : "App";
    updatePageMeta({
      title: `${appName} Reviews & Ratings — OpenLib`,
      description: `Read verified community ratings and reviews for ${appName} on OpenLib.`,
      keywords: [`${appName} reviews`, `${appName} ratings`, `${appName} feedback`, "open source reviews"],
      url: `${BASE_URL}/app/${encodeURIComponent(appId)}/reviews`,
      robots: "noindex, follow"
    });
  } else if (normPath.match(/^\/app\/[^/]+\/edit-requests$/)) {
    const appId = decodeURIComponent(path.replace("/app/", "").replace("/edit-requests", ""));
    const app = context.app || apps.find(a => a.id === appId);
    const appName = app ? app.name : "App";
    updatePageMeta({
      title: `${appName} Edit Requests & Community Contributions — OpenLib`,
      description: `View community suggestions, edit requests, and contributions for ${appName} on OpenLib.`,
      keywords: [`${appName} edit requests`, `${appName} contributions`, "open source contributions"],
      url: `${BASE_URL}/app/${encodeURIComponent(appId)}/edit-requests`,
      robots: "noindex, follow"
    });
  } else if (normPath.match(/^\/app\/[^/]+\/versions$/)) {
    const appId = decodeURIComponent(path.replace("/app/", "").replace("/versions", ""));
    const app = context.app || apps.find(a => a.id === appId);
    const appName = app ? app.name : "App";
    updatePageMeta({
      title: `${appName} Version History & Changelog — OpenLib`,
      description: `Explore previous releases, updates, and version changelog for ${appName} on OpenLib.`,
      keywords: [`${appName} version history`, `${appName} changelog`, `${appName} releases`],
      url: `${BASE_URL}/app/${encodeURIComponent(appId)}/versions`,
      robots: "noindex, follow"
    });
  } else if (normPath.startsWith("/app/")) {
    const appId = decodeURIComponent(path.replace("/app/", ""));
    const app = context.app || apps.find(a => a.id === appId);
    if (app) {
      updatePageMeta(getAppMetaProps(app));
    } else {
      updatePageMeta({
        title: "App — OpenLib",
        description: "Open-source application listing on OpenLib.",
        url: `${BASE_URL}/app/${encodeURIComponent(appId)}`
      });
    }
  } else if (normPath.startsWith("/category/")) {
    const slug = slugify(decodeURIComponent(path.replace("/category/", "")));
    const appList = context.appList || getPublicApps(getAppsForCategorySlug(slug));
    const label = appList[0]?.category || titleCaseFromSlug(slug);
    updatePageMeta({
      title: `${label} Open Source Apps & Free Software Alternatives | OpenLib`,
      description: `Browse ${label.toLowerCase()} open-source apps and free software alternatives on OpenLib, including ${summarizeList(appList, "community-curated tools")}.`,
      keywords: [`open source ${label.toLowerCase()} apps`, `${label.toLowerCase()} software alternatives`, `free ${label.toLowerCase()} software`, label],
      url: `${BASE_URL}/category/${slug}`
    });
  } else if (normPath.startsWith("/tag/")) {
    const slug = slugify(decodeURIComponent(path.replace("/tag/", "")));
    const label = titleCaseFromSlug(slug);
    updatePageMeta({
      title: `${label} Open Source Software & Apps | OpenLib`,
      description: `Discover free and open-source software tagged ${label.toLowerCase()} on OpenLib, with app details, alternatives, platforms, licenses, and source links.`,
      keywords: [`${label.toLowerCase()} open source software`, `${label.toLowerCase()} apps`, label],
      url: `${BASE_URL}/tag/${slug}`
    });
  } else if (normPath.startsWith("/alternatives/")) {
    const slug = slugify(decodeURIComponent(path.replace("/alternatives/", "")));
    const appList = context.appList || getPublicApps(getAppsForAlternativeSlug(slug));
    const label = getAlternativeLabelForSlug(appList, slug);
    const altTargets = getAlternativeTargetsForSlug(appList, slug);
    updatePageMeta({
      title: `Best Open Source Alternatives to ${label} | OpenLib`,
      description: `Compare free and open-source alternatives to ${label} on OpenLib, including ${summarizeList(appList, "privacy-friendly software options")}.`,
      keywords: altTargets.length ? altTargets.map(target => `alternative to ${target}`) : [`open source alternative to ${label}`, `${label} alternatives`],
      url: `${BASE_URL}/alternatives/${slug}`
    });
  } else if (normPath.startsWith("/alternative-to/")) {
    const slug = slugify(decodeURIComponent(path.replace("/alternative-to/", "")));
    const appList = context.appList || getPublicApps(getAppsForAlternativeSlug(slug));
    const label = getAlternativeLabelForSlug(appList, slug);
    const altTargets = getAlternativeTargetsForSlug(appList, slug);
    updatePageMeta({
      title: `Best Open Source Alternatives to ${label} | OpenLib`,
      description: `Compare free and open-source alternatives to ${label} on OpenLib, including ${summarizeList(appList, "privacy-friendly software options")}.`,
      keywords: altTargets.length ? altTargets.map(target => `alternative to ${target}`) : [`open source alternative to ${label}`, `${label} alternatives`],
      url: `${BASE_URL}/alternative-to/${slug}`
    });
  } else if (normPath.startsWith("/compare/")) {
    const slug = decodeURIComponent(path.replace("/compare/", "")).replace(/\/$/, "");
    const parts = slug.split("-vs-");
    const nameA = parts[0] ? titleCaseFromSlug(parts[0]) : "App";
    const nameB = parts[1] ? titleCaseFromSlug(parts[1]) : "Alternative";
    updatePageMeta({
      title: `${nameA} vs ${nameB}: Open Source Alternative Comparison | OpenLib`,
      description: `Compare ${nameA} vs ${nameB}. Side-by-side breakdown of open source features, privacy, pricing, offline access, and software licensing.`,
      keywords: [`${nameA} vs ${nameB}`, `${nameA} alternative to ${nameB}`, "software comparison", "FOSS"],
      url: `${BASE_URL}/compare/${slug}`
    });
  } else if (SEO_TOPIC_BY_SLUG.has(normPath.replace("/", ""))) {
    const topic = SEO_TOPIC_BY_SLUG.get(normPath.replace("/", ""));
    updatePageMeta({
      title: topic.title,
      description: topic.description,
      keywords: topic.keywords,
      url: `${BASE_URL}/${topic.slug}`
    });
  } else if (normPath === "/rankings") {
    updatePageMeta({
      title: "Top Ranked Open Source Apps | OpenLib",
      description: "Discover the highest-rated free and open-source apps ranked by the OpenLib community. Find the best FOSS alternatives.",
      keywords: ["open source rankings", "best open source apps", "top FOSS software", "software leaderboard"],
      url: `${BASE_URL}/rankings`
    });
  } else if (normPath === "/trending") {
    updatePageMeta({
      title: "Trending Open Source Apps This Week | OpenLib",
      description: "See which free and open-source apps are trending this week on OpenLib. Discover popular FOSS alternatives.",
      keywords: ["trending open source", "rising foss projects", "new open source apps", "popular software alternatives"],
      url: `${BASE_URL}/trending`
    });
  } else if (normPath === "/roles") {
    updatePageMeta({
      title: "OpenLib Roles and Achievements | OpenLib",
      description: "Learn how OpenLib user, contributor, maintainer, and OpenLib Team roles work, track achievement progress, and apply for trusted roles.",
      keywords: ["openlib roles", "contributor roles", "open source maintainer", "achievements"],
      url: `${BASE_URL}/roles`
    });
  } else if (normPath === "/team") {
    updatePageMeta({
      title: "OpenLib Team — Curators & Maintainers | OpenLib",
      description: "Meet the OpenLib team — admins and contributors curating the open-source app library.",
      keywords: ["openlib team", "openlib admins", "openlib contributors"],
      url: `${BASE_URL}/team`
    });
  } else if (normPath === "/team/manage") {
    updatePageMeta({
      title: "Team Management — OpenLib",
      description: "Manage OpenLib team members and role assignments.",
      url: `${BASE_URL}/team/manage`,
      robots: "noindex, nofollow"
    });
  } else if (normPath === "/verify") {
    updatePageMeta({
      title: "Verify Submissions — OpenLib",
      description: "Review and verify incoming app submissions.",
      url: `${BASE_URL}/verify`,
      robots: "noindex, nofollow"
    });
  } else if (normPath === "/admin") {
    updatePageMeta({
      title: "Admin Dashboard — OpenLib",
      description: "OpenLib administration dashboard.",
      url: `${BASE_URL}/admin`,
      robots: "noindex, nofollow"
    });
  } else if (normPath === "/profile" || normPath.startsWith("/profile/")) {
    const profileUser = context.user;
    updatePageMeta({
      title: profileUser ? `${profileUser.displayName || "User"} Profile — OpenLib` : "User Profile — OpenLib",
      description: "User profile, contributions, and bookmarks on OpenLib.",
      url: `${BASE_URL}${normPath}`,
      robots: "noindex, follow"
    });
  } else if (normPath.startsWith("/org/")) {
    const org = context.org;
    updatePageMeta({
      title: org ? `${org.name || "Organization"} — OpenLib` : "Organization — OpenLib",
      description: org ? (org.description || `Apps maintained by ${org.name} on OpenLib.`) : "Organization profile on OpenLib.",
      url: `${BASE_URL}${normPath}`,
      robots: "noindex, follow"
    });
  } else if (normPath === "/" || normPath === "") {
    if (context.searchQuery) {
      updatePageMeta({
        title: `"${context.searchQuery}" — Search Open Source Apps | OpenLib`,
        description: `Search results for "${context.searchQuery}" on OpenLib open-source app library.`,
        keywords: [context.searchQuery, "open source search", "FOSS search", "software alternatives"],
        url: `${BASE_URL}/`
      });
    } else {
      updatePageMeta({
        title: "OpenLib — Open Source App Library | Free Software Alternatives",
        description: "Discover free, open-source alternatives to popular apps. Compare FOSS software, read community reviews, and find the best free alternatives to Photoshop, Office, and more.",
        keywords: ["open source", "free software", "FOSS", "app library", "software alternatives", "open-source apps", "Linux apps", "free alternatives"],
        url: `${BASE_URL}/`
      });
    }
  }
}

// ── SEO: Dynamic JSON-LD injection ───────────────────────────────────────────
function updateJsonLd(data) {
  const old = document.getElementById("jsonld");
  if (old) old.remove();

  const el = document.createElement("script");
  el.type = "application/ld+json";
  el.id = "jsonld";
  el.textContent = JSON.stringify(withSiteJsonLd(data));
  document.head.appendChild(el);
}

function siteJsonLdGraph() {
  return [
    {
      "@type": "Organization",
      "@id": `${BASE_URL}/#organization`,
      "name": "OpenLib",
      "url": `${BASE_URL}/`,
      "logo": `${BASE_URL}/favicon.png`,
      "sameAs": ["https://github.com/AHS-Mobile-Labs/OpenLib"]
    },
    {
      "@type": "WebSite",
      "@id": `${BASE_URL}/#website`,
      "url": `${BASE_URL}/`,
      "name": "OpenLib",
      "description": "A curated open-source app library for discovering free and privacy-friendly software alternatives.",
      "publisher": { "@id": `${BASE_URL}/#organization` },
      "potentialAction": {
        "@type": "SearchAction",
        "target": `${BASE_URL}/?q={search_term_string}`,
        "query-input": "required name=search_term_string"
      }
    }
  ];
}

function withSiteJsonLd(data) {
  const graph = siteJsonLdGraph();
  if (!data) return { "@context": "https://schema.org", "@graph": graph };
  if (data["@graph"]) return { "@context": "https://schema.org", "@graph": [...graph, ...data["@graph"]] };
  const normalized = { ...data };
  delete normalized["@context"];
  return { "@context": "https://schema.org", "@graph": [...graph, normalized] };
}

function breadcrumbJsonLd(items) {
  return {
    "@type": "BreadcrumbList",
    "itemListElement": items.map((item, index) => ({
      "@type": "ListItem",
      "position": index + 1,
      "name": item.name,
      "item": item.url
    }))
  };
}

function injectAppJsonLd(app) {
  const appUrl = `${BASE_URL}/app/${encodeURIComponent(app.id)}`;
  const alternativeTargets = getAlternativeTargets(app);
  updateJsonLd({
    "@graph": [
      breadcrumbJsonLd([
        { name: "OpenLib", url: `${BASE_URL}/` },
        { name: app.category || "Apps", url: `${BASE_URL}/category/${slugify(app.category || "apps")}` },
        { name: app.name, url: appUrl }
      ]),
      {
        "@type": "SoftwareApplication",
        "@id": `${appUrl}#software`,
        "name": app.name,
        "url": appUrl,
        "description": app.description || "",
        "applicationCategory": app.category || "DeveloperApplication",
        "operatingSystem": (app.platforms || []).join(", ") || "All",
        "image": app.logo || `${BASE_URL}/og-image.png`,
        "offers": { "@type": "Offer", "price": "0", "priceCurrency": "USD" },
        ...(alternativeTargets.length ? { "about": alternativeTargetsJsonLd(alternativeTargets) } : {}),
        ...(app.license ? { "license": app.license } : {}),
        ...(app.download ? { "downloadUrl": app.download } : {}),
        ...(app.source ? { "codeRepository": app.source } : {}),
        ...(app.version ? { "softwareVersion": app.version } : {}),
        ...(app.avgRating ? {
          "aggregateRating": {
            "@type": "AggregateRating",
            "ratingValue": app.avgRating,
            "reviewCount": app.reviewCount || 1,
            "bestRating": "5",
            "worstRating": "1"
          }
        } : {})
      }
    ]
  });
}

function injectHomeJsonLd(appList) {
  updateJsonLd({
    "@type": "ItemList",
    "name": "Open Source App Library",
    "description": "A curated directory of free, open-source software alternatives.",
    "numberOfItems": appList.length,
    "itemListElement": appList.slice(0, 50).map((app, i) => ({
      "@type": "ListItem",
      "position": i + 1,
      "name": app.name,
      "url": `${BASE_URL}/app/${encodeURIComponent(app.id)}`
    }))
  });
}

function getPublicApps(list = apps) {
  return list.filter(app => (app.moderationStatus || "active") === "active");
}

function renderSeoAppList(appList) {
  if (!appList.length) {
    return `<div class="empty-state"><h3>No matching apps yet</h3><p>OpenLib is still growing this collection.</p></div>`;
  }
  return `
    <div class="seo-app-list">
      ${appList.map(app => `
        <article class="seo-app-item">
          <div class="seo-app-main">
            ${app.logo ? `<img class="seo-app-logo" src="${escUrl(app.logo)}" alt="${esc(app.name)} logo" loading="lazy" width="52" height="52" data-fallback-char="${esc(app.name.charAt(0))}">` : `<div class="seo-app-logo-fallback">${esc(app.name.charAt(0))}</div>`}
            <div>
              <h2><a href="/app/${esc(app.id)}">${esc(app.name)}</a></h2>
              <p>${esc(app.description || `${app.name} is an open-source ${categoryDisplayText(app) || "software"} option listed on OpenLib.`)}</p>
              <div class="seo-app-meta">
                ${app.category ? `<a href="/category/${esc(slugify(app.category))}">${esc(categoryDisplayText(app))}</a>` : ""}
                ${renderAlternativeTargetLinks(app, { prefix: true })}
                ${(app.platforms || []).slice(0, 3).map(platform => `<span>${esc(platform)}</span>`).join("")}
                ${app.license ? `<span>${esc(app.license)}</span>` : ""}
              </div>
            </div>
          </div>
        </article>
      `).join("")}
    </div>`;
}

function renderRelatedSeoLinks(currentPath = "") {
  const categoryLinks = [...new Set(getPublicApps().map(app => app.category).filter(Boolean))]
    .sort()
    .slice(0, 10)
    .map(category => ({ href: `/category/${slugify(category)}`, label: `${category} apps` }));
  const topicLinks = SEO_TOPIC_PAGES.map(page => ({ href: `/${page.slug}`, label: page.h1 }));
  const links = [...topicLinks, ...categoryLinks].filter(link => link.href !== currentPath);
  return `
    <div class="seo-related-links">
      <h2>Related collections</h2>
      <div>
        ${links.slice(0, 16).map(link => `<a href="${esc(link.href)}">${esc(link.label)}</a>`).join("")}
      </div>
    </div>`;
}

function showSeoLandingPage({ kind, slug }) {
  const seoView = document.getElementById("seo-view");
  switchView("seo-view");
  seoView.style.display = "block";

  let page;
  let appList = [];

  if (kind === "topic") {
    const topic = SEO_TOPIC_BY_SLUG.get(slug);
    if (!topic) return showNotFoundPage();
    appList = getPublicApps(getAppsForTopic(topic));
    page = {
      path: `/${topic.slug}`,
      title: topic.title,
      h1: topic.h1,
      description: topic.description,
      keywords: topic.keywords
    };
  } else if (kind === "category") {
    appList = getPublicApps(getAppsForCategorySlug(slug));
    const label = appList[0]?.category || titleCaseFromSlug(slug);
    page = {
      path: `/category/${slug}`,
      title: `${label} Open Source Apps and Alternatives | OpenLib`,
      h1: `${label} open-source apps`,
      description: `Browse ${label.toLowerCase()} open-source apps and free software alternatives on OpenLib, including ${summarizeList(appList, "community-curated tools")}.`,
      keywords: [`open source ${label.toLowerCase()} apps`, `${label.toLowerCase()} software alternatives`, `free ${label.toLowerCase()} software`]
    };
  } else if (kind === "tag") {
    appList = getPublicApps(getAppsForTagSlug(slug));
    const label = titleCaseFromSlug(slug);
    page = {
      path: `/tag/${slug}`,
      title: `${label} Open Source Software | OpenLib`,
      h1: `${label} software`,
      description: `Discover open-source software tagged ${label.toLowerCase()} on OpenLib, with app details, alternatives, platforms, licenses, and source links.`,
      keywords: [`${label.toLowerCase()} open source software`, `${label.toLowerCase()} apps`]
    };
  } else if (kind === "alternative") {
    appList = getPublicApps(getAppsForAlternativeSlug(slug));
    const label = getAlternativeLabelForSlug(appList, slug);
    const alternativeTargets = getAlternativeTargetsForSlug(appList, slug);
    page = {
      path: `/alternatives/${slug}`,
      title: `Open Source Alternatives to ${label} | OpenLib`,
      h1: `Open source alternatives to ${label}`,
      description: `Compare free and open-source alternatives to ${label} on OpenLib, including ${summarizeList(appList, "privacy-friendly software options")}.`,
      keywords: alternativeTargets.length
        ? alternativeTargets.map(target => `alternative to ${target}`)
        : [`open source alternative to ${label}`, `free ${label} alternative`, `${label} alternatives`],
      alternativeTargets
    };
  }

  if (!page || (!appList.length && kind !== "topic")) {
    updatePageMeta({
      title: "Collection Not Found | OpenLib",
      description: "This OpenLib collection could not be found.",
      url: `${BASE_URL}${location.pathname}`,
      robots: "noindex, follow"
    });
    seoView.innerHTML = `<div class="seo-page"><a href="/" class="back-link">← Back to library</a><h1>Collection not found</h1><p>This collection is not available yet.</p></div>`;
    return;
  }

  const url = `${BASE_URL}${page.path}`;
  updatePageMeta({
    title: page.title,
    description: page.description,
    keywords: page.keywords,
    url
  });
  updateJsonLd({
    "@graph": [
      breadcrumbJsonLd([
        { name: "OpenLib", url: `${BASE_URL}/` },
        { name: page.h1, url }
      ]),
      {
        "@type": "CollectionPage",
        "@id": `${url}#collection`,
        "name": page.h1,
        "url": url,
        "description": page.description,
        "isPartOf": { "@id": `${BASE_URL}/#website` },
        "about": page.alternativeTargets?.length ? alternativeTargetsJsonLd(page.alternativeTargets) : page.keywords
      },
      {
        "@type": "ItemList",
        "name": page.h1,
        "numberOfItems": appList.length,
        "itemListElement": appList.slice(0, 50).map((app, index) => ({
          "@type": "ListItem",
          "position": index + 1,
          "name": app.name,
          "url": `${BASE_URL}/app/${encodeURIComponent(app.id)}`
        }))
      }
    ]
  });

  seoView.innerHTML = `
    <div class="seo-page">
      <a href="/" class="back-link">← Back to library</a>
      <header class="seo-page-header">
        <div class="seo-title-block">
          <span class="seo-page-kicker">${appList.length} ${appList.length === 1 ? "app" : "apps"}</span>
          <h1>${esc(page.h1)}</h1>
        </div>
        <p>${esc(page.description)}</p>
        <div class="seo-keywords" aria-label="Collection keywords">${page.keywords.map(keyword => `<span>${esc(keyword)}</span>`).join("")}</div>
      </header>
      ${renderSeoAppList(appList)}
      ${renderRelatedSeoLinks(page.path)}
    </div>`;
}

const POLICY_PAGE_CONFIG = {
  privacy: {
    path: "/privacy",
    file: "/privacy.txt",
    title: "Privacy Policy | OpenLib",
    h1: "Privacy Policy",
    description: "Read OpenLib's privacy policy for app discovery, submissions, account data, analytics, and community features.",
    linkLabel: "privacy.txt"
  },
  terms: {
    path: "/terms",
    file: "/terms.txt",
    title: "Terms and Conditions | OpenLib",
    h1: "Terms and Conditions",
    description: "Read OpenLib's terms and conditions for app submissions, reviews, community use, ownership, and acceptable behavior.",
    linkLabel: "terms.txt"
  }
};

function renderPolicyInline(text) {
  return String(text || "").split(/(https?:\/\/[^\s]+)/g).map(part => {
    if (!part) return "";
    if (/^https?:\/\//.test(part)) {
      return `<a href="${escUrl(part)}" target="_blank" rel="noopener">${esc(part)}</a>`;
    }
    return esc(part);
  }).join("");
}

function renderPolicyText(text) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  let html = "";
  let paragraph = [];
  let inList = false;
  let hasTitle = false;

  function closeList() {
    if (!inList) return;
    html += "</ul>";
    inList = false;
  }

  function flushParagraph() {
    if (!paragraph.length) return;
    html += `<p>${renderPolicyInline(paragraph.join(" "))}</p>`;
    paragraph = [];
  }

  lines.forEach(rawLine => {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      closeList();
      return;
    }

    if (!hasTitle) {
      html += `<p class="policy-doc-title">${renderPolicyInline(line)}</p>`;
      hasTitle = true;
      return;
    }

    if (/^Last Updated:/i.test(line)) {
      flushParagraph();
      closeList();
      html += `<p class="policy-updated">${renderPolicyInline(line)}</p>`;
      return;
    }

    if (/^\d+\.\s+/.test(line)) {
      flushParagraph();
      closeList();
      html += `<h2>${renderPolicyInline(line)}</h2>`;
      return;
    }

    if (/^[a-z]\)\s+/i.test(line)) {
      flushParagraph();
      closeList();
      html += `<h3>${renderPolicyInline(line)}</h3>`;
      return;
    }

    if (/^-\s+/.test(line)) {
      flushParagraph();
      if (!inList) {
        html += "<ul>";
        inList = true;
      }
      html += `<li>${renderPolicyInline(line.replace(/^-\s+/, ""))}</li>`;
      return;
    }

    paragraph.push(line);
  });

  flushParagraph();
  closeList();
  return html || "<p>Policy text is currently unavailable.</p>";
}

async function loadPolicyText(kind) {
  const config = POLICY_PAGE_CONFIG[kind] || POLICY_PAGE_CONFIG.privacy;
  const response = await fetch(config.file, { cache: "no-cache" });
  if (!response.ok) throw new Error(`Could not load ${config.file}`);
  return response.text();
}

async function showPolicyPage(kind) {
  const config = POLICY_PAGE_CONFIG[kind] || POLICY_PAGE_CONFIG.privacy;
  const { path, title, h1, description } = config;

  updatePageMeta({ title, description, url: `${BASE_URL}${path}` });
  updateJsonLd({
    "@graph": [
      breadcrumbJsonLd([
        { name: "OpenLib", url: `${BASE_URL}/` },
        { name: h1, url: `${BASE_URL}${path}` }
      ]),
      {
        "@type": "WebPage",
        "@id": `${BASE_URL}${path}#webpage`,
        "name": h1,
        "url": `${BASE_URL}${path}`,
        "description": description,
        "isPartOf": { "@id": `${BASE_URL}/#website` }
      }
    ]
  });

  const seoView = document.getElementById("seo-view");
  switchView("seo-view");
  seoView.style.display = "block";
  seoView.innerHTML = `<div class="seo-page policy-page"><a href="/" class="back-link">← Back to library</a><div class="detail-loading">Loading ${esc(h1.toLowerCase())}…</div></div>`;

  let policyText = "";
  try {
    policyText = await loadPolicyText(kind);
  } catch (err) {
    console.warn("Policy text load failed:", err);
  }

  if (location.pathname !== path) return;

  seoView.innerHTML = `
    <div class="seo-page policy-page">
      <a href="/" class="back-link">← Back to library</a>
      <header class="seo-page-header">
        <h1>${h1}</h1>
        <p>${description}</p>
      </header>
      <article class="policy-text">
        ${policyText ? renderPolicyText(policyText) : `<p>Could not load the policy text inline. You can still open the plain-text file below.</p>`}
      </article>
      <p class="policy-raw-link">Plain text: <a href="${esc(config.file)}">${esc(config.linkLabel)}</a></p>
      ${renderRelatedSeoLinks(path)}
    </div>`;
}

async function showComparePage(compareSlug) {
  const seoView = document.getElementById("seo-view");
  switchView("seo-view");
  seoView.style.display = "block";

  const cleanSlug = String(compareSlug || "").replace(/^\/+|\/+$/g, "");
  const parts = cleanSlug.split("-vs-");
  if (parts.length !== 2) {
    return showNotFoundPage();
  }

  const [slugA, slugB] = parts;
  if (!slugA || !slugB) {
    return showNotFoundPage();
  }

  if (!apps.length) {
    seoView.innerHTML = `<div class="seo-page"><div class="detail-loading">Loading comparison…</div></div>`;
    await loadApps();
  }

  const allApps = getPublicApps();
  let appA = allApps.find(a => a.id === slugA || slugify(a.name) === slugA);
  let appB = allApps.find(a => a.id === slugB || slugify(a.name) === slugB);

  // If appA not found in OpenLib, check if appB is an OpenLib app
  if (!appA && appB) {
    const temp = appA;
    appA = appB;
    appB = temp;
  }

  if (!appA) {
    return showNotFoundPage();
  }

  const nameB = appB ? appB.name : titleCaseFromSlug(slugB);
  const comparePath = `/compare/${slugify(appA.name || slugA)}-vs-${slugify(nameB || slugB)}`;
  const title = `${appA.name} vs ${nameB}: Open Source Alternative Comparison | OpenLib`;
  const description = `Compare ${appA.name} vs ${nameB}. Side-by-side breakdown of open source features, privacy, pricing, offline access, and software licensing.`;
  const url = `${BASE_URL}${comparePath}`;

  updatePageMeta({
    title,
    description,
    keywords: [
      `${appA.name} vs ${nameB}`,
      `${appA.name} alternative to ${nameB}`,
      `alternative to ${nameB}`,
      `${nameB} open source alternative`,
      `${appA.name} open source`,
      "software comparison",
      "FOSS comparison"
    ],
    url
  });

  updateJsonLd({
    "@graph": [
      breadcrumbJsonLd([
        { name: "OpenLib", url: `${BASE_URL}/` },
        { name: `Alternatives to ${nameB}`, url: `${BASE_URL}/alternatives/${slugB}` },
        { name: `${appA.name} vs ${nameB}`, url }
      ]),
      {
        "@type": "WebPage",
        "@id": `${url}#webpage`,
        "url": url,
        "name": title,
        "description": description,
        "isPartOf": { "@id": `${BASE_URL}/#website` }
      }
    ]
  });

  const appALogo = appA.logo
    ? `<img class="compare-card-logo" src="${escUrl(appA.logo)}" alt="${esc(appA.name)} logo" data-fallback-char="${esc(appA.name.charAt(0))}">`
    : `<div class="compare-card-logo-fallback">${esc(appA.name.charAt(0))}</div>`;

  const appBLogo = appB?.logo
    ? `<img class="compare-card-logo" src="${escUrl(appB.logo)}" alt="${esc(nameB)} logo" data-fallback-char="${esc(nameB.charAt(0))}">`
    : `<div class="compare-card-logo-fallback secondary">${esc(nameB.charAt(0))}</div>`;

  const comparisonRows = [
    {
      feature: "Software License",
      valA: appA.license || "Open Source (FOSS)",
      valB: appB?.license || "Proprietary / Closed Source",
      isAdvantageA: true
    },
    {
      feature: "Cost & Pricing",
      valA: "100% Free & Open Source",
      valB: appB ? "Free / Open Source" : "Paid Subscription / Freemium",
      isAdvantageA: !appB
    },
    {
      feature: "Privacy & Telemetry",
      valA: "Zero telemetry, local data ownership",
      valB: appB ? "Privacy-respecting" : "Cloud telemetry & tracking",
      isAdvantageA: !appB
    },
    {
      feature: "Offline Access",
      valA: "Fully offline capable",
      valB: appB ? "Offline supported" : "Requires account & cloud sync",
      isAdvantageA: !appB
    },
    {
      feature: "Platform Support",
      valA: (appA.platforms || []).join(", ") || "Cross-platform",
      valB: appB ? (appB.platforms || []).join(", ") : "Various",
      isAdvantageA: false
    },
    {
      feature: "Source Code Auditing",
      valA: "Auditable public repository",
      valB: appB ? "Public repository" : "Closed binary / proprietary",
      isAdvantageA: !appB
    }
  ];

  seoView.innerHTML = `
    <div class="seo-page compare-page">
      <nav class="compare-breadcrumb" aria-label="Breadcrumb">
        <a href="/">Home</a>
        <span class="sep">/</span>
        <a href="/alternatives/${esc(slugB)}">Alternatives to ${esc(nameB)}</a>
        <span class="sep">/</span>
        <span class="current">${esc(appA.name)} vs ${esc(nameB)}</span>
      </nav>

      <header class="compare-hero">
        <div class="compare-kicker">Side-by-Side Comparison</div>
        <h1 class="compare-title">${esc(appA.name)} vs ${esc(nameB)}</h1>
        <p class="compare-subtitle">${esc(description)}</p>
      </header>

      <section class="compare-cards-container">
        <div class="compare-card compare-card-highlight">
          <div class="compare-card-header">
            ${appALogo}
            <div>
              <div class="compare-badge-foss">Open Source</div>
              <h2 class="compare-card-name">${esc(appA.name)}</h2>
            </div>
          </div>
          <p class="compare-card-desc">${esc(appA.description || appA.uses || "")}</p>
          <div class="compare-card-specs">
            <div class="spec-row">
              <span class="spec-label">License</span>
              <span class="spec-val highlight">${esc(appA.license || "Open Source")}</span>
            </div>
            <div class="spec-row">
              <span class="spec-label">Pricing</span>
              <span class="spec-val highlight">Free &amp; Open Source</span>
            </div>
            <div class="spec-row">
              <span class="spec-label">Platforms</span>
              <span class="spec-val">${esc((appA.platforms || []).join(", ") || "Cross-platform")}</span>
            </div>
          </div>
          <div class="compare-card-cta">
            <a href="/app/${encodeURIComponent(appA.id)}" class="btn btn-primary btn-compare-action">
              ${iconImg("download")} View ${esc(appA.name)} &amp; Download
            </a>
          </div>
        </div>

        <div class="compare-vs-divider">
          <div class="vs-circle">VS</div>
        </div>

        <div class="compare-card">
          <div class="compare-card-header">
            ${appBLogo}
            <div>
              <div class="compare-badge-${appB ? "foss" : "proprietary"}">${appB ? "Open Source Alternative" : "Proprietary Software"}</div>
              <h2 class="compare-card-name">${esc(nameB)}</h2>
            </div>
          </div>
          <p class="compare-card-desc">${esc(appB?.description || `Proprietary software alternative commonly replaced by ${appA.name}.`)}</p>
          <div class="compare-card-specs">
            <div class="spec-row">
              <span class="spec-label">License</span>
              <span class="spec-val">${esc(appB?.license || "Proprietary / Closed Source")}</span>
            </div>
            <div class="spec-row">
              <span class="spec-label">Pricing</span>
              <span class="spec-val">${appB ? "Free &amp; Open Source" : "Commercial / Subscription"}</span>
            </div>
            <div class="spec-row">
              <span class="spec-label">Platforms</span>
              <span class="spec-val">${esc((appB?.platforms || []).join(", ") || "Various")}</span>
            </div>
          </div>
          <div class="compare-card-cta">
            ${appB ? `
              <a href="/app/${encodeURIComponent(appB.id)}" class="btn btn-secondary btn-compare-action">
                View ${esc(nameB)} Details
              </a>` : `
              <a href="/alternatives/${esc(slugB)}" class="btn btn-secondary btn-compare-action">
                Explore all alternatives to ${esc(nameB)} →
              </a>`}
          </div>
        </div>
      </section>

      <section class="detail-section comparison-section">
        <div class="comparison-header">
          <h3>Feature &amp; Policy Breakdown</h3>
          <span class="comparison-scroll-hint" aria-hidden="true">${iconImg("link")} Swipe to compare ↔</span>
        </div>
        <div class="comparison-wrapper" tabindex="0" role="region" aria-label="Feature and policy breakdown">
          <table class="comparison-table">
            <thead>
              <tr>
                <th>Criteria</th>
                <th>${esc(appA.name)}</th>
                <th>${esc(nameB)}</th>
              </tr>
            </thead>
            <tbody>
              ${comparisonRows.map(row => `
                <tr>
                  <td><strong>${esc(row.feature)}</strong></td>
                  <td class="${row.isAdvantageA ? "comp-yes" : ""}">${esc(row.valA)}</td>
                  <td class="${!row.isAdvantageA && !appB ? "comp-no" : ""}">${esc(row.valB)}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </section>

      <section class="compare-why">
        <h3>Why choose ${esc(appA.name)} over ${esc(nameB)}?</h3>
        <div class="compare-benefits-grid">
          <div class="compare-benefit-card">
            <div class="benefit-icon">${iconImg("verified")}</div>
            <h4>True Data Sovereignty</h4>
            <p>Keep your data on your own machine. With ${esc(appA.name)}, your files, notes, and activity stay private without forced cloud syncing or tracking.</p>
          </div>
          <div class="compare-benefit-card">
            <div class="benefit-icon">${iconImg("protect")}</div>
            <h4>No Recurring Subscriptions</h4>
            <p>Never worry about sudden price increases, feature paywalls, or expiring licenses. Enjoy full functionality forever for free.</p>
          </div>
          <div class="compare-benefit-card">
            <div class="benefit-icon">${iconImg("link")}</div>
            <h4>Transparent &amp; Auditable</h4>
            <p>Every single line of code is open source and community-reviewed. No hidden telemetry or surveillance capitalism.</p>
          </div>
        </div>
      </section>

      ${renderRelatedSeoLinks(comparePath)}
    </div>
  `;
}

function showNotFoundPage() {
  const seoView = document.getElementById("seo-view");
  switchView("seo-view");
  seoView.style.display = "block";
  updatePageMeta({
    title: "Page Not Found | OpenLib",
    description: "This OpenLib page could not be found.",
    url: `${BASE_URL}${location.pathname}`,
    robots: "noindex, follow"
  });
  updateJsonLd(breadcrumbJsonLd([
    { name: "OpenLib", url: `${BASE_URL}/` },
    { name: "Page Not Found", url: `${BASE_URL}${location.pathname}` }
  ]));
  seoView.innerHTML = `<div class="seo-page"><a href="/" class="back-link">← Back to library</a><h1>Page not found</h1><p>This page is not available. Explore the OpenLib app library instead.</p>${renderRelatedSeoLinks(location.pathname)}</div>`;
}

// ── Router ───────────────────────────────────────────────────────────────────
function handleRoute() {
  const path = location.pathname || "/";
  autoUpdatePageMeta(path);

  if (path.match(/^\/app\/[^/]+\/reviews$/)) {
    const appId = decodeURIComponent(path.replace("/app/", "").replace("/reviews", ""));
    showReviewsPage(appId);
  } else if (path.match(/^\/app\/[^/]+\/edit-requests$/)) {
    const appId = decodeURIComponent(path.replace("/app/", "").replace("/edit-requests", ""));
    showEditRequestsPage(appId);
  } else if (path.match(/^\/app\/[^/]+\/versions$/)) {
    const appId = decodeURIComponent(path.replace("/app/", "").replace("/versions", ""));
    showVersionHistoryPage(appId);
  } else if (path.startsWith("/app/")) {
    const appId = decodeURIComponent(path.replace("/app/", ""));
    showAppDetail(appId);
  } else if (path.startsWith("/category/")) {
    showSeoLandingPage({ kind: "category", slug: slugify(decodeURIComponent(path.replace("/category/", ""))) });
  } else if (path.startsWith("/tag/")) {
    showSeoLandingPage({ kind: "tag", slug: slugify(decodeURIComponent(path.replace("/tag/", ""))) });
  } else if (path.startsWith("/alternatives/")) {
    showSeoLandingPage({ kind: "alternative", slug: slugify(decodeURIComponent(path.replace("/alternatives/", ""))) });
  } else if (path.startsWith("/alternative-to/")) {
    showSeoLandingPage({ kind: "alternative", slug: slugify(decodeURIComponent(path.replace("/alternative-to/", ""))) });
  } else if (path.startsWith("/compare/")) {
    const slug = decodeURIComponent(path.replace("/compare/", "")).replace(/\/$/, "");
    showComparePage(slug);
  } else if (SEO_TOPIC_BY_SLUG.has(path.replace("/", ""))) {
    showSeoLandingPage({ kind: "topic", slug: path.replace("/", "") });
  } else if (path === "/rankings") {
    showRankings();
  } else if (path === "/trending") {
    showTrending();
  } else if (path === "/roles") {
    showRolesPage();
  } else if (path === "/privacy") {
    showPolicyPage("privacy");
  } else if (path === "/terms") {
    showPolicyPage("terms");
  } else if (path === "/profile" || path.startsWith("/profile/")) {
    const uid = path === "/profile" ? null : decodeURIComponent(path.replace("/profile/", ""));
    showProfile(uid);
  } else if (path.startsWith("/org/")) {
    const orgId = decodeURIComponent(path.replace("/org/", ""));
    showOrgView(orgId);
  } else if (path === "/admin") {
    showAdminDashboard();
  } else if (path === "/verify") {
    showVerifySubmissions();
  } else if (path === "/team/manage") {
    showTeamManagePage();
  } else if (path === "/team") {
    showOpenLibTeamPage();
  } else if (path === "/auth/callback") {
    showHome();
  } else if (path === "/" || path === "") {
    showHome();
  } else {
    showNotFoundPage();
  }
}

function showHome() {
  switchView("home-view");
  document.getElementById("home-view").style.display = "block";
  buildFilters();
  renderGrid(getFiltered());
  injectHomeJsonLd(apps);
}

async function showReviewsPage(appId) {
  switchView("detail-view");
  const detailView = document.getElementById("detail-view");
  detailView.style.display = "block";

  let app = apps.find(a => a.id === appId);
  if (!app) { try { app = await getAppFromFirestore(appId); } catch(e) {} }
  if (!app) { detailView.innerHTML = `<div class="detail-loading">App not found.</div>`; return; }
  autoUpdatePageMeta(`/app/${encodeURIComponent(appId)}/reviews`, { app });

  const hasReviewed = currentUser ? await getUserReviewForApp(appId, currentUser.uid) : null;

  detailView.innerHTML = `
    <div class="reviews-page">
      <div class="reviews-page-header">
        <a href="/app/${esc(appId)}" class="reviews-back-link">← Back to ${esc(app.name)}</a>
        <h2>Reviews for ${esc(app.name)}</h2>
        <div class="reviews-page-actions">
          ${currentUser ? (hasReviewed
            ? `<button class="btn btn-secondary btn-sm write-review-btn review-already-done" disabled>${iconImg("verified")} Already Reviewed</button>`
            : `<button class="btn btn-primary btn-sm write-review-btn" id="write-review-page-btn">${iconImg("edit")} Write a Review</button>`)
            : `<p class="review-signin-hint">Sign in to write a review.</p>`}
        </div>
      </div>
      ${currentUser && !hasReviewed ? `
      <div class="review-form-wrapper" id="review-form-wrapper-page" style="display:none;">
        <form class="review-form" id="review-form-page">
          <div class="review-rating-input">
            <span class="review-star" data-star="1">★</span>
            <span class="review-star" data-star="2">★</span>
            <span class="review-star" data-star="3">★</span>
            <span class="review-star" data-star="4">★</span>
            <span class="review-star" data-star="5">★</span>
            <input type="hidden" id="review-rating-page" value="5">
          </div>
          <input type="text" class="review-title-input" id="review-title-page" placeholder="Review title (optional)" maxlength="120">
          <textarea class="review-text-input" id="review-text-page" rows="3" placeholder="Share your experience with ${esc(app.name)}…" maxlength="2000" required></textarea>
          <div class="review-form-actions">
            <button type="submit" class="btn btn-primary btn-sm">Submit Review</button>
            <button type="button" class="btn btn-secondary btn-sm review-cancel-btn" id="review-cancel-page">Cancel</button>
          </div>
          <div class="form-msg review-msg" role="alert"></div>
        </form>
      </div>
      <div class="review-submitted-msg" id="review-submitted-page" style="display:none;">
        <span class="review-success-icon">${iconImg("verified")}</span> Your review has been submitted. Thank you!
      </div>` : ""}
      <div class="review-sort-btns">
        <button class="review-sort-btn active" data-sort="latest">Latest</button>
        <button class="review-sort-btn" data-sort="top">Top</button>
        <button class="review-sort-btn" data-sort="helpful">Helpful</button>
      </div>
      <div class="reviews-list" id="reviews-list-full-${esc(appId)}">
        <p class="er-loading">Loading reviews…</p>
      </div>
    </div>`;

  // Sort buttons
  detailView.querySelectorAll(".review-sort-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      detailView.querySelectorAll(".review-sort-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      loadAppReviews(appId, btn.dataset.sort);
    });
  });

  loadAppReviews(appId, "latest");

  // Write review form on reviews page
  const writeBtn = document.getElementById("write-review-page-btn");
  const wrapper = document.getElementById("review-form-wrapper-page");
  const cancelBtn = document.getElementById("review-cancel-page");
  const form = document.getElementById("review-form-page");
  const submittedMsg = document.getElementById("review-submitted-page");

  if (writeBtn && wrapper) {
    writeBtn.addEventListener("click", () => { wrapper.style.display = ""; writeBtn.style.display = "none"; });
  }
  if (cancelBtn && wrapper && writeBtn) {
    cancelBtn.addEventListener("click", () => { wrapper.style.display = "none"; writeBtn.style.display = ""; });
  }

  if (form) {
    const stars = form.querySelectorAll(".review-star");
    const ratingInput = document.getElementById("review-rating-page");
    let selectedRating = 5;
    function updateStars(rating) { stars.forEach((s, i) => s.classList.toggle("selected", i < rating)); }
    updateStars(5);
    stars.forEach(star => {
      star.addEventListener("click", () => { selectedRating = parseInt(star.dataset.star); ratingInput.value = selectedRating; updateStars(selectedRating); });
      star.addEventListener("mouseenter", () => updateStars(parseInt(star.dataset.star)));
      star.addEventListener("mouseleave", () => updateStars(selectedRating));
    });

    form.addEventListener("submit", async e => {
      e.preventDefault();
      const title = document.getElementById("review-title-page").value.trim();
      const text = document.getElementById("review-text-page").value.trim();
      const msg = form.querySelector(".review-msg");
      if (!text) { msg.textContent = "Please write a review."; msg.className = "form-msg review-msg error"; return; }
      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true;
      btn.textContent = "Submitting…";
      try {
        await addAppReview(appId, { rating: selectedRating, title, text }, currentUser);
        if (wrapper) wrapper.style.display = "none";
        if (submittedMsg) submittedMsg.style.display = "";
        loadAppReviews(appId, "latest");
      } catch (err) {
        msg.textContent = err.message;
        msg.className = "form-msg review-msg error";
        btn.disabled = false;
        btn.textContent = "Submit Review";
      }
    });
  }

  // Back link SPA navigation
  detailView.querySelector(".reviews-back-link")?.addEventListener("click", e => {
    e.preventDefault();
    navigateTo(`/app/${appId}`);
  });
}

async function showEditRequestsPage(appId) {
  switchView("detail-view");
  const detailView = document.getElementById("detail-view");
  detailView.style.display = "block";

  let app = apps.find(a => a.id === appId);
  if (!app) { try { app = await getAppFromFirestore(appId); } catch(e) {} }
  if (!app) { detailView.innerHTML = `<div class="detail-loading">App not found.</div>`; return; }
  autoUpdatePageMeta(`/app/${encodeURIComponent(appId)}/edit-requests`, { app });

  detailView.innerHTML = `
    <div class="er-page">
      <div class="er-page-header">
        <a href="/app/${esc(appId)}" class="er-back-link">← Back to ${esc(app.name)}</a>
        <h2>Edit Requests for ${esc(app.name)}</h2>
      </div>
      <div class="er-contributors-wrap er-page-contributors" id="er-contributors-${esc(appId)}" hidden></div>
      <div class="er-status-filters">
        <button class="er-filter-btn active" data-filter="all">All</button>
        <button class="er-filter-btn" data-filter="open">Open</button>
        <button class="er-filter-btn" data-filter="merged">Merged</button>
        <button class="er-filter-btn" data-filter="closed">Closed</button>
      </div>
      <div class="er-full-list" id="er-full-list-${esc(appId)}">
        <p class="er-loading">Loading edit requests…</p>
      </div>
    </div>`;

  let allRequests = [];

  async function loadFiltered(filter) {
    const listEl = document.getElementById(`er-full-list-${appId}`);
    if (!listEl) return;
    try {
      if (!allRequests.length) allRequests = await getEditRequestsForApp(appId);
      const filtered = filter === "all" ? allRequests : allRequests.filter(r => r.status === filter);
      if (!filtered.length) {
        listEl.innerHTML = `<p class="er-empty">No ${filter === "all" ? "" : filter + " "}edit requests.</p>`;
        renderEditRequestContributors(appId, []);
        return;
      }
      listEl.innerHTML = filtered.map(er => renderERCard(er, appId)).join("");
      renderEditRequestContributors(appId, filtered, { maxVisible: 24 });
      bindERCardHandlers(listEl, appId, () => { allRequests = []; loadFiltered(filter); });
      const comments = (await Promise.all(filtered.map(er => loadERComments(er.id)))).flat();
      renderEditRequestContributors(appId, filtered, { comments, maxVisible: 24 });
    } catch (err) {
      listEl.innerHTML = `<p class="er-empty">Could not load edit requests.</p>`;
    }
  }

  // Filter buttons
  detailView.querySelectorAll(".er-filter-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      detailView.querySelectorAll(".er-filter-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      loadFiltered(btn.dataset.filter);
    });
  });

  loadFiltered("all");

  // Back link SPA navigation
  detailView.querySelector(".er-back-link")?.addEventListener("click", e => {
    e.preventDefault();
    navigateTo(`/app/${appId}`);
  });
}

async function showVersionHistoryPage(appId) {
  switchView("detail-view");
  const detailView = document.getElementById("detail-view");
  detailView.style.display = "block";

  let app = apps.find(a => a.id === appId);
  if (!app) { try { app = await getAppFromFirestore(appId); } catch(e) {} }
  if (!app) { detailView.innerHTML = `<div class="detail-loading">App not found.</div>`; return; }
  autoUpdatePageMeta(`/app/${encodeURIComponent(appId)}/versions`, { app });

  detailView.innerHTML = `
    <div class="version-page">
      <div class="version-page-header">
        <a href="/app/${esc(appId)}" class="version-back-link">← Back to ${esc(app.name)}</a>
        <h2>Version History for ${esc(app.name)}</h2>
      </div>
      <div class="version-full-list" id="version-full-list-${esc(appId)}">
        <p class="er-loading">Loading version history…</p>
      </div>
    </div>`;

  async function loadAll() {
    const listEl = document.getElementById(`version-full-list-${appId}`);
    if (!listEl) return;
    try {
      const versions = await getAppVersions(appId);
      if (!versions.length) {
        listEl.innerHTML = `<p class="er-empty">No version history yet.</p>`;
        return;
      }
      listEl.innerHTML = versions.map(v => renderVersionCard(v, appId)).join("");
      bindVersionCardHandlers(listEl, appId, loadAll);
    } catch (err) {
      listEl.innerHTML = `<p class="er-empty">Could not load version history.</p>`;
    }
  }

  loadAll();

  detailView.querySelector(".version-back-link")?.addEventListener("click", e => {
    e.preventDefault();
    navigateTo(`/app/${appId}`);
  });
}

// ── Init ─────────────────────────────────────────────────────────────────────
async function init() {
  // Redirect legacy hash URLs to clean paths
  if (location.hash && location.hash.startsWith("#/")) {
    const cleanPath = location.hash.slice(1); // "#/app/x" → "/app/x"
    history.replaceState(null, "", cleanPath);
  }

  initTheme();

  // Parallelize startup network calls and render immediately once data arrives
  await Promise.all([
    loadCategoryTaxonomy().then(() => populateCategorySelects()),
    initAuth(),
    loadApps()
  ]);

  registerPwaServiceWorker();
  // Defer version update checks so homepage rendering never waits on config reads.
  startUpdateChecks();

  // Route handles initial view rendering (including home grid) without duplicate work
  handleRoute();
  window.addEventListener("popstate", handleRoute);

  // Intercept internal link clicks for SPA navigation
  document.addEventListener("click", e => {
    const anchor = e.target.closest("a[href]");
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href || href.startsWith("http") || href.startsWith("mailto:") || anchor.hasAttribute("target")) return;
    if (href.endsWith(".txt")) return;
    if (href === "/docs" || href.startsWith("/docs/")) return;
    if (href.startsWith("/") || href === "/") {
      e.preventDefault();
      navigateTo(href);
    }
  });

  // Event listeners
  document.getElementById("theme-toggle").addEventListener("click", toggleTheme);
  document.getElementById("search-input").addEventListener("input", debounce(() => {
    const q = document.getElementById("search-input").value.trim();
    renderGrid(getFiltered());
    if (location.pathname === "/" || location.pathname === "") {
      autoUpdatePageMeta("/", { searchQuery: q });
    }
  }, 65));
  document.getElementById("submit-app-btn").addEventListener("click", openSubmitModal);
  document.getElementById("report-form").addEventListener("submit", handleReportSubmit);
  document.getElementById("submit-form").addEventListener("submit", handleSubmitApp);
  // Logo file upload → upload to Firebase Storage
  document.getElementById("sub-logo-file")?.addEventListener("change", e => {
    const file = e.target.files[0];
    const nameEl = document.getElementById("sub-logo-filename");
    if (!file) { if (nameEl) nameEl.textContent = ""; return; }
    if (nameEl) nameEl.textContent = file.name;
    // Store file reference for later upload during submission
    document.getElementById("sub-logo-file")._selectedFile = file;
  });
  document.getElementById("edit-request-form").addEventListener("submit", handleEditRequestSubmit);
  // Edit request logo file upload
  document.getElementById("er-logo-file")?.addEventListener("change", e => {
    const file = e.target.files[0];
    const nameEl = document.getElementById("er-logo-filename");
    if (!file) { if (nameEl) nameEl.textContent = ""; return; }
    if (nameEl) nameEl.textContent = file.name;
    document.getElementById("er-logo-file")._selectedFile = file;
  });
  document.getElementById("resubmit-form").addEventListener("submit", handleResubmit);

  // One-time platform change listeners for web-only detection (prevents duplicate listener accumulation)
  document.querySelectorAll("#submit-form input[name='platforms']").forEach(cb => {
    cb.addEventListener("change", () => updateFormWebOnlyState("sub", "platforms"));
  });
  document.querySelectorAll("#edit-request-form input[name='er-platforms']").forEach(cb => {
    cb.addEventListener("change", () => updateFormWebOnlyState("er", "er-platforms", { enforceRequired: false, defaultDownloadPlaceholder: "https://…", defaultWebsitePlaceholder: "https://…" }));
  });
  document.querySelectorAll("#resubmit-form input[name='resub-platforms']").forEach(cb => {
    cb.addEventListener("change", () => updateFormWebOnlyState("resub", "resub-platforms"));
  });

  document.getElementById("sub-comp-init")?.addEventListener("click", () => {
    const container = document.getElementById("sub-comparison-editor");
    const initBtn = document.getElementById("sub-comp-init");
    const appName = document.getElementById("sub-name")?.value.trim() || "This App";
    const alt = normalizeAlternativeInput(document.getElementById("sub-alternative")?.value || "") || "Alternative";
    if (!container) return;
    initComparisonEditor(container, manualComparisonSeed(appName, alt));
    if (initBtn) initBtn.style.display = "none";
  });

  document.getElementById("resub-comp-init")?.addEventListener("click", () => {
    const container = document.getElementById("resub-comparison-editor");
    const initBtn = document.getElementById("resub-comp-init");
    const appName = document.getElementById("resub-name")?.value.trim() || "This App";
    const alt = normalizeAlternativeInput(document.getElementById("resub-alternative")?.value || "") || "Alternative";
    if (!container) return;
    initComparisonEditor(container, manualComparisonSeed(appName, alt));
    if (initBtn) initBtn.style.display = "none";
  });

  // Grid events
  document.getElementById("app-grid").addEventListener("click", async e => {
    const rb = e.target.closest(".report-btn");
    if (rb) openReportModal(rb.dataset.appId, rb.dataset.appName);

    // Track Open App clicks from cards (fire-and-forget)
    const openLink = e.target.closest(".open-track-link");
    if (openLink) {
      const appId = openLink.dataset.appId;
      if (appId) {
        // Client-side debounce: 1 per 30s per link
        const now = Date.now();
        if (openLink._lastTracked && now - openLink._lastTracked < 30000) return;
        const trackKey = `open:${currentUser?.uid || getSessionId()}:${appId}`;
        if (!shouldRunClientTrackedEvent(trackKey, 60 * 60 * 1000)) return;
        openLink._lastTracked = now;
        // Optimistic UI update
        const card = openLink.closest(".app-card");
        const openStat = card?.querySelector('.stat-item[title="Opens"]');
        if (openStat) {
          const current = parseInt(openStat.textContent.replace(/[^\d]/g, '')) || 0;
          openStat.textContent = `↗ ${current + 1}`;
        }
        const idx = apps.findIndex(a => a.id === appId);
        if (idx >= 0) apps[idx].opens = (apps[idx].opens || 0) + 1;
        // Fire-and-forget: don't block navigation
        trackOpen(appId, currentUser?.uid).then(newCount => {
          if (newCount != null) {
            if (idx >= 0) apps[idx].opens = newCount;
            if (openStat) openStat.textContent = `↗ ${newCount}`;
          }
        }).catch(() => {});
      }
      return;
    }

    // Card bookmark button
    const bkBtn = e.target.closest(".card-bookmark-btn");
    if (bkBtn) {
      e.stopPropagation();
      if (!currentUser) { showToast("Sign in to bookmark apps."); return; }
      const appId = bkBtn.dataset.appId;
      try {
        const nowBookmarked = await toggleBookmark(currentUser.uid, appId);
        bkBtn.innerHTML = nowBookmarked ? iconImg("star") : iconImg("bookmark");
        bkBtn.classList.toggle("bookmarked", nowBookmarked);
      } catch (err) { showToast("Bookmark failed."); }
      return;
    }

    // Make entire card clickable to open detail view
    if (e.target.closest("a, button, .report-btn")) return;
    const card = e.target.closest(".app-card");
    if (card) {
      const appId = card.dataset.id;
      if (appId) navigateTo(`/app/${appId}`);
    }
  });



  // Login prompt modal handlers
  const loginModal = document.getElementById("login-prompt-modal");
  loginModal?.querySelector("#prompt-google-btn")?.addEventListener("click", async () => {
    try {
      const user = await startProviderAuth("google");
      loginModal.classList.remove("open");
      if (user) {
        showToast("Signed in! You can now proceed.");
        if (loginModal.dataset.targetUrl) window.open(loginModal.dataset.targetUrl, "_blank", "noopener");
      }
    } catch (err) {
      handleSignInFailure(err, () => loginModal.classList.remove("open"));
    }
  });
  const promptGithubBtn = loginModal?.querySelector("#prompt-github-btn");
  if (promptGithubBtn && !isGitHubAuthEnabled()) {
    promptGithubBtn.hidden = true;
    promptGithubBtn.disabled = true;
    promptGithubBtn.setAttribute("aria-disabled", "true");
  }
  promptGithubBtn?.addEventListener("click", async () => {
    if (!isGitHubAuthEnabled()) {
      showToast("GitHub sign-in is temporarily disabled. Please sign in with Google.");
      return;
    }
    try {
      const user = await startProviderAuth("github");
      loginModal.classList.remove("open");
      if (user) {
        showToast("Signed in! You can now proceed.");
        if (loginModal.dataset.targetUrl) window.open(loginModal.dataset.targetUrl, "_blank", "noopener");
      }
    } catch (err) {
      handleSignInFailure(err, () => loginModal.classList.remove("open"));
    }
  });

  // Ranking nav link
  document.getElementById("ranking-nav-link")?.addEventListener("click", e => {
    e.preventDefault();
    navigateTo("/rankings");
  });

  // Trending nav link
  document.getElementById("trending-nav-link")?.addEventListener("click", e => {
    e.preventDefault();
    navigateTo("/trending");
  });

  document.getElementById("roles-nav-link")?.addEventListener("click", e => {
    e.preventDefault();
    navigateTo("/roles");
  });

  // Modal interactions
  document.querySelectorAll(".modal-overlay").forEach(overlay => {
    overlay.addEventListener("click", e => {
      // Only close via explicit close button (not backdrop click)
      if (e.target.closest(".modal-close")) {
        closeModal(overlay.id);
      }
    });
    overlay.addEventListener("keydown", e => {
      if (e.key !== "Tab") return;
      const modal = overlay.querySelector(".modal");
      if (!modal) return;
      const focusables = modal.querySelectorAll("a, button, input, select, textarea, [tabindex]:not([tabindex='-1'])");
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first) { e.preventDefault(); last.focus(); }
      } else {
        if (document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
  });

  // Global keyboard shortcuts
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      document.querySelectorAll(".modal-overlay.open").forEach(m => closeModal(m.id));
    }
    if (e.altKey && e.key === "s") { e.preventDefault(); openSubmitModal(); }
    if (e.altKey && e.key === "f") { e.preventDefault(); document.getElementById("search-input").focus(); }
  });

  // Nav links
  document.getElementById("profile-nav-link")?.addEventListener("click", e => { e.preventDefault(); navigateTo("/profile"); });
  document.getElementById("admin-nav-link")?.addEventListener("click", e => { e.preventDefault(); navigateTo("/admin"); });

  // Create organization form
  document.getElementById("create-org-form")?.addEventListener("submit", async e => {
    e.preventDefault();
    const form = e.target;
    const name = document.getElementById("org-name").value.trim();
    const description = document.getElementById("org-description").value.trim();
    const logoURL = document.getElementById("org-logo").value.trim();
    const website = document.getElementById("org-website").value.trim();

    if (!name || name.length < 2) { showFormError(form, "Name must be at least 2 characters."); return; }

    const btn = form.querySelector(".btn-submit");
    btn.disabled = true;
    btn.textContent = "Creating…";
    try {
      const org = await createOrganization({ name, description, logoURL, website }, currentUser.uid);
      markFormClean(form);
      showFormSuccess(form, "Organization created!");
      userRecord = await getUserRecord(currentUser.uid);
      setTimeout(() => {
        closeModal("create-org-modal");
        navigateTo(`/org/${org.id}`);
      }, 1500);
    } catch (err) {
      showFormError(form, err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "Create Organization";
    }
  });
}

// Global logo error handler — catches broken logos anywhere in the DOM
document.addEventListener("error", e => {
  const img = e.target;
  if (img.tagName === "IMG" && img.dataset.fallbackChar) {
    handleLogoError(e);
  }
}, true);

document.addEventListener("DOMContentLoaded", init);
