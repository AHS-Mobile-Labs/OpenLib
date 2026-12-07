import { initPageShell } from "/js/core/bootstrap.js";
import { apiFetch, getAuthState, onAuthChange, refreshAuthSession, renderSignInButtonsHtml, bindSignInButtons } from "/js/core/auth.js";
import { isGitHubAuthEnabled, linkProviderToCurrentUser, unlinkProviderFromCurrentUser } from "/js/core/supabase-facade.js";
import {
  escHtml,
  escAttr,
  escUrl,
  iconImg,
  formatShortDate,
  openDialog,
  closeDialog,
  openConfirmDialog,
  showToast
} from "/js/core/utils.js";

const DEFAULT_CATEGORIES = [
  "Communication", "Development", "Education", "Entertainment", "Finance",
  "Games", "Graphics & Design", "Media", "Network", "Office", "Privacy",
  "Productivity", "Security", "System", "Utility", "Web & Internet", "Other"
];
const PLATFORMS = ["Linux", "Windows", "macOS", "Android", "iOS", "Web"];
const PENDING_UNLINK_KEY = "openlib_pending_unlink_reconciliation";
const VALID_UNLINK_PROVIDERS = new Set(["google.com", "github.com"]);

function readPendingUnlinkMap() {
  try {
    const raw = JSON.parse(sessionStorage.getItem(PENDING_UNLINK_KEY) || "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    if (typeof raw.uid === "string" && raw.uid && VALID_UNLINK_PROVIDERS.has(raw.provider)) {
      const migrated = { [raw.uid]: raw.provider };
      writePendingUnlinkMap(migrated);
      return migrated;
    }
    const clean = {};
    for (const [uid, provider] of Object.entries(raw)) {
      if (uid && VALID_UNLINK_PROVIDERS.has(provider)) clean[uid] = provider;
    }
    return clean;
  } catch (_) { return {}; }
}

function writePendingUnlinkMap(map) {
  try {
    if (!Object.keys(map).length) sessionStorage.removeItem(PENDING_UNLINK_KEY);
    else sessionStorage.setItem(PENDING_UNLINK_KEY, JSON.stringify(map));
  } catch (_) {}
}

function pendingUnlinkFor(uid) {
  if (!uid) return null;
  return readPendingUnlinkMap()[uid] || null;
}

function savePendingUnlink(uid, provider) {
  if (!uid || !VALID_UNLINK_PROVIDERS.has(provider)) return;
  const map = readPendingUnlinkMap();
  map[uid] = provider;
  writePendingUnlinkMap(map);
}

function clearPendingUnlink(uid, provider) {
  if (!uid) return;
  const map = readPendingUnlinkMap();
  if (!(uid in map)) return;
  if (provider && map[uid] !== provider) return;
  delete map[uid];
  writePendingUnlinkMap(map);
}

function parseBootstrap() {
  const el = document.getElementById("ol-profile-bootstrap");
  if (!el) return {};
  try { return JSON.parse(el.textContent || "{}"); } catch (_) { return {}; }
}

function openCreateOrgModal({ onCreated }) {
  const body = openDialog("Create Organization", `
    <form id="ol-create-org-form" style="display:flex;flex-direction:column;gap:14px">
      <div class="field-group">
        <label class="field-label" for="org-create-name">Organization Name <span class="field-required">*</span></label>
        <input type="text" id="org-create-name" class="field-input" required maxlength="120" placeholder="e.g. Privacy Tools Collective">
      </div>
      <div class="field-group">
        <label class="field-label" for="org-create-desc">Description</label>
        <textarea id="org-create-desc" class="field-textarea" rows="3" maxlength="1000" placeholder="What open-source projects does your group maintain?"></textarea>
      </div>
      <div class="field-group">
        <label class="field-label" for="org-create-website">Website</label>
        <input type="url" id="org-create-website" class="field-input" placeholder="https://…">
      </div>
      <p id="org-create-msg" class="form-msg" hidden></p>
      <div style="display:flex;justify-content:flex-end;gap:10px">
        <button type="button" class="btn btn-secondary" id="org-create-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary" id="org-create-submit">Create Organization</button>
      </div>
    </form>
  `);
  if (!body) return;
  body.querySelector("#org-create-cancel")?.addEventListener("click", closeDialog);
  body.querySelector("#ol-create-org-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = body.querySelector("#org-create-submit");
    const msg = body.querySelector("#org-create-msg");
    btn.disabled = true;
    msg.hidden = true;
    try {
      const res = await apiFetch("/api/organizations", {
        method: "POST",
        body: {
          name: body.querySelector("#org-create-name").value.trim(),
          description: body.querySelector("#org-create-desc").value.trim(),
          website: body.querySelector("#org-create-website").value.trim()
        },
        requireAuth: true
      });
      closeDialog();
      showToast("Organization created");
      if (typeof onCreated === "function") onCreated(res?.organization);
    } catch (err) {
      msg.hidden = false;
      msg.className = "form-msg error";
      msg.textContent = err.message || "Could not create organization";
      btn.disabled = false;
    }
  });
}

function openResubmitModal(sub, { onResubmitted }) {
  const body = openDialog(`Update Submission — ${sub.name}`, `
    <form id="ol-resubmit-form" style="display:flex;flex-direction:column;gap:12px">
      ${sub.changesComment ? `<p class="badge-pill status-pill-changes_requested">Reviewer note: ${escHtml(sub.changesComment)}</p>` : ""}
      <div class="field-group">
        <label class="field-label" for="resub-desc">Description</label>
        <textarea id="resub-desc" class="field-textarea" rows="2" maxlength="300">${escHtml(sub.description || "")}</textarea>
      </div>
      <div class="field-row">
        <div class="field-group">
          <label class="field-label" for="resub-download">Download URL</label>
          <input type="url" id="resub-download" class="field-input" value="${escAttr(sub.download || "")}">
        </div>
        <div class="field-group">
          <label class="field-label" for="resub-source">Source URL</label>
          <input type="url" id="resub-source" class="field-input" value="${escAttr(sub.source || "")}">
        </div>
      </div>
      <div class="field-group">
        <label class="field-label" for="resub-website">Website URL</label>
        <input type="url" id="resub-website" class="field-input" value="${escAttr(sub.website || "")}">
      </div>
      <div style="display:flex;justify-content:flex-end;gap:10px">
        <button type="button" class="btn btn-secondary" id="resub-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary" id="resub-save">Resubmit</button>
      </div>
    </form>
  `);
  if (!body) return;
  body.querySelector("#resub-cancel")?.addEventListener("click", closeDialog);
  body.querySelector("#ol-resubmit-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = body.querySelector("#resub-save");
    btn.disabled = true;
    try {
      await apiFetch(`/api/submissions/${encodeURIComponent(sub.id)}`, {
        method: "PATCH",
        body: {
          description: body.querySelector("#resub-desc").value.trim(),
          download: body.querySelector("#resub-download").value.trim(),
          source: body.querySelector("#resub-source").value.trim(),
          website: body.querySelector("#resub-website").value.trim(),
          status: "pending"
        },
        requireAuth: true
      });
      closeDialog();
      showToast("Submission updated for re-review");
      if (typeof onResubmitted === "function") await onResubmitted();
    } catch (err) {
      showToast(err.message || "Update failed");
      btn.disabled = false;
    }
  });
}

initPageShell(() => {
  const root = document.getElementById("profile-root");
  if (!root) return;
  const boot = parseBootstrap();
  let _profileLoadGen = 0;
  let _unlinkOpGen = 0;

  const load = async (auth) => {
    const loadGen = ++_profileLoadGen;
    const unlinkGenAtStart = _unlinkOpGen;
    if (!auth.authReady && !boot.uid) return;
    const requestedUid = boot.uid || auth.user?.uid || "";
    if (!requestedUid) {
      root.innerHTML = `
        <section class="surface-panel empty-state">
          <h1>Sign in to view your profile</h1>
          <p class="muted-note">Manage saved software, submissions, edit requests, and organizations with your OpenLib account.</p>
          <div style="display:flex;justify-content:center">${renderSignInButtonsHtml()}</div>
        </section>`;
      bindSignInButtons(root);
      return;
    }

    const isOwn = Boolean(auth.user && (!boot.uid || boot.uid === auth.user.uid));
    let record = isOwn ? auth.userRecord : null;
    let resolvedUid = requestedUid;

    if (!record) {
      try {
        const res = await apiFetch(`/api/auth/resolve-uid?uid=${encodeURIComponent(requestedUid)}`);
        record = res?.userRecord || null;
        resolvedUid = res?.resolvedUuid || requestedUid;
      } catch (_) {
        record = null;
      }
    }
    if (loadGen !== _profileLoadGen) return;

    if (!record) {
      root.innerHTML = `
        <section class="surface-panel empty-state">
          <h1>Profile not found</h1>
          <p class="muted-note">This contributor record is unavailable.</p>
          <a href="/" class="btn btn-primary">Explore OpenLib</a>
        </section>`;
      return;
    }

    const isTrulyOwn = Boolean(auth.user && (resolvedUid === auth.user.uid || record.uid === auth.user.uid));
    const canMod = ["maintainer", "openlib-team", "admin"].includes(auth.userRecord?.role || "user");

    const [orgsRes, appsRes, erRes, bmRes, subsRes, followRes] = await Promise.all([
      apiFetch(`/api/organizations?userId=${encodeURIComponent(resolvedUid)}`).catch(() => null),
      apiFetch(`/api/apps?owner=${encodeURIComponent(resolvedUid)}&limit=500`).catch(() => null),
      apiFetch(`/api/users/${encodeURIComponent(resolvedUid)}/edit-requests`).catch(() => null),
      isTrulyOwn ? apiFetch("/api/bookmarks", { requireAuth: true }).catch(() => null) : Promise.resolve(null),
      isTrulyOwn ? apiFetch(`/api/users/${encodeURIComponent(resolvedUid)}/submissions`, { requireAuth: true }).catch(() => null) : Promise.resolve(null),
      !isTrulyOwn && auth.user ? apiFetch(`/api/users/${encodeURIComponent(resolvedUid)}/follow`, { requireAuth: true }).catch(() => null) : Promise.resolve(null)
    ]);
    if (loadGen !== _profileLoadGen) return;

    const orgs = orgsRes?.organizations || [];
    const userApps = appsRes?.apps || [];
    const editReqs = erRes?.editRequests || [];
    const bookmarkIds = new Set((bmRes?.bookmarks || []).map((b) => (typeof b === "string" ? b : b.appId || b.app_id)).filter(Boolean));
    let bookmarkedApps = [];
    if (bookmarkIds.size) {
      const allAppsRes = await apiFetch("/api/apps?limit=500&status=active").catch(() => null);
      if (loadGen !== _profileLoadGen) return;
      bookmarkedApps = (allAppsRes?.apps || []).filter((a) => bookmarkIds.has(a.id));
    }
    const submissions = subsRes?.submissions || [];
    let isFollowing = Boolean(followRes?.following);
    const prefCats = record.preferences?.categories || [];
    const prefPlats = record.preferences?.platforms || [];
    const activeProviders = new Set(
      Array.isArray(record.linkedProviders) && record.linkedProviders.length
        ? record.linkedProviders
        : (auth.user?.providerData || []).map((p) => p?.providerId).filter(Boolean)
    );
    const primaryProvider = record.provider || record.primaryProvider || auth.user?.providerId || "";
    const githubAllowed = isGitHubAuthEnabled();
    const identityRows = [
      { id: "google.com", label: "Google", enabled: true },
      { id: "github.com", label: "GitHub", enabled: githubAllowed || activeProviders.has("github.com") }
    ];

    root.innerHTML = `
      <header class="surface-panel profile-header-card">
        <div class="profile-identity">
          ${record.photoURL
            ? `<img class="profile-avatar" src="${escUrl(record.photoURL)}" alt="" referrerpolicy="no-referrer">`
            : `<div class="profile-avatar-fallback" aria-hidden="true">${escHtml((record.displayName || "U").charAt(0).toUpperCase())}</div>`}
          <div class="detail-identity-text">
            <div class="detail-title-row">
              <h1>${escHtml(record.displayName || "OpenLib Member")}</h1>
              ${record.verified ? `<span class="badge-pill badge-verified">${iconImg("rosette-discount-check")} Verified</span>` : ""}
              ${record.role && record.role !== "user" ? `<span class="badge-pill">${escHtml(record.role)}</span>` : ""}
            </div>
            ${record.email ? `<p class="mono-caption">${escHtml(record.email)}</p>` : ""}
            ${record.bio ? `<p class="muted-note">${escHtml(record.bio)}</p>` : ""}
            <div class="profile-follow-row">
              ${record.website ? `<a href="${escUrl(record.website)}" target="_blank" rel="noopener noreferrer" class="mono-caption">${escHtml(record.website)}</a>` : ""}
              <span class="mono-caption">Joined ${escHtml(formatShortDate(record.createdAt))}</span>
              <span class="mono-caption"><strong id="followers-count">${Number(record.followersCount || 0)}</strong> followers</span>
              <span class="mono-caption"><strong>${Number(record.followingCount || 0)}</strong> following</span>
            </div>
          </div>
        </div>

        <div class="section-head-actions">
          ${!isTrulyOwn ? `<button type="button" class="btn ${isFollowing ? "btn-secondary" : "btn-primary"} btn-sm" id="profile-follow-btn">${isFollowing ? "Following" : "+ Follow"}</button>` : ""}
          ${isTrulyOwn && canMod ? `<a href="/verify" class="btn btn-primary btn-sm">${iconImg("shield-check")} Verify Submissions</a>` : ""}
          ${isTrulyOwn && ["openlib-team", "admin"].includes(auth.userRecord?.role) ? `<a href="/admin" class="btn btn-secondary btn-sm">${iconImg("settings")} Admin Dashboard</a>` : ""}
        </div>
      </header>

      <section class="stats-strip" aria-label="Activity summary">
        <div class="surface-panel stat-tile"><span class="stat-label">Submitted</span><strong class="stat-value tabular-nums">${Number(record.activity?.appsSubmitted || 0)}</strong></div>
        <div class="surface-panel stat-tile"><span class="stat-label">Approved</span><strong class="stat-value tabular-nums">${Number(record.approvedAppSubmissions || 0)}</strong></div>
        <div class="surface-panel stat-tile"><span class="stat-label">Reputation</span><strong class="stat-value tabular-nums">${Number(record.reputation?.score || 0)}</strong></div>
        <div class="surface-panel stat-tile"><span class="stat-label">Edits Proposed</span><strong class="stat-value tabular-nums">${Number(record.activity?.editsProposed || 0)}</strong></div>
        <div class="surface-panel stat-tile"><span class="stat-label">Reviews</span><strong class="stat-value tabular-nums">${Number(record.activity?.reviewsDone || 0)}</strong></div>
      </section>

      ${isTrulyOwn ? `
        <section class="surface-panel" aria-labelledby="profile-edit-heading">
          <h2 id="profile-edit-heading" class="section-heading">Account &amp; Preferences</h2>
          <form id="profile-edit-form" style="display:flex;flex-direction:column;gap:14px">
            <div class="field-row">
              <div class="field-group">
                <label class="field-label" for="profile-bio">Bio</label>
                <textarea id="profile-bio" class="field-textarea" rows="2" maxlength="200">${escHtml(record.bio || "")}</textarea>
              </div>
              <div class="field-group">
                <label class="field-label" for="profile-website">Website</label>
                <input type="url" id="profile-website" class="field-input" value="${escAttr(record.website || "")}" placeholder="https://…">
              </div>
            </div>
            <div class="field-group">
              <span class="field-label">Preferred Categories</span>
              <div class="checkbox-chip-grid">
                ${DEFAULT_CATEGORIES.map((c) => `
                  <label class="verified-switch">
                    <input type="checkbox" name="pref-cat" value="${escAttr(c)}"${prefCats.includes(c) ? " checked" : ""}>
                    <span>${escHtml(c)}</span>
                  </label>`).join("")}
              </div>
            </div>
            <div class="field-group">
              <span class="field-label">Preferred Platforms</span>
              <div class="checkbox-chip-grid">
                ${PLATFORMS.map((p) => `
                  <label class="verified-switch">
                    <input type="checkbox" name="pref-plat" value="${escAttr(p)}"${prefPlats.includes(p) ? " checked" : ""}>
                    <span>${escHtml(p)}</span>
                  </label>`).join("")}
              </div>
            </div>
            <p id="profile-form-msg" class="form-msg" hidden></p>
            <div>
              <button type="submit" class="btn btn-primary btn-sm">Save Preferences</button>
            </div>
          </form>
        </section>

        <section class="surface-panel" aria-labelledby="profile-identities-heading">
          <div class="section-head-row">
            <div>
              <h2 id="profile-identities-heading" class="section-heading">Connected Sign-in Methods</h2>
              <p class="muted-note">OpenLib does not merge profiles by email. Supabase may automatically link identities with the same email; review the account shown by your provider before continuing.</p>
            </div>
          </div>
          <div class="entity-list" id="profile-identities-list">
            ${identityRows.map((p) => {
              const linked = activeProviders.has(p.id);
              const isPrimary = primaryProvider === p.id;
              const isSole = linked && activeProviders.size <= 1;
              return `
                <div class="entity-row" data-provider-row="${escAttr(p.id)}">
                  <div class="entity-row-main">
                    ${iconImg(p.id === "github.com" ? "shield-check" : "user")}
                    <div class="entity-row-text">
                      <span class="entity-row-title">${escHtml(p.label)}</span>
                      <span class="entity-row-meta">${linked ? (isPrimary ? "Primary identity · Active" : "Secondary linked identity") : (p.enabled ? "Not connected" : "Disabled on this environment")}</span>
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                    <span class="badge-pill${linked ? " badge-verified" : ""}">${linked ? (isPrimary ? "Primary" : "Connected") : "Not connected"}</span>
                    ${!linked && p.enabled ? `<button type="button" class="btn btn-secondary btn-sm profile-link-provider-btn" data-provider="${escAttr(p.id)}">Link ${escHtml(p.label)}</button>` : ""}
                    ${linked && !isSole ? `<button type="button" class="btn btn-secondary btn-sm profile-unlink-provider-btn" data-provider="${escAttr(p.id)}">Unlink</button>` : ""}
                    ${linked && isSole ? `<span class="mono-caption">Required method</span>` : ""}
                  </div>
                </div>`;
            }).join("")}
          </div>
          <p id="profile-identities-msg" class="form-msg" hidden style="margin-top:10px"></p>
        </section>` : ""}

      <section class="surface-panel" aria-labelledby="profile-orgs-heading">
        <div class="section-head-row">
          <h2 id="profile-orgs-heading" class="section-heading">Organizations (${orgs.length})</h2>
          ${isTrulyOwn ? `<button type="button" class="btn btn-secondary btn-sm" id="profile-new-org-btn">${iconImg("plus")} Create Organization</button>` : ""}
        </div>
        <div class="entity-list">
          ${orgs.length ? orgs.map((o) => `
            <a href="/org/${escAttr(encodeURIComponent(o.id))}" class="entity-row">
              <div class="entity-row-main">
                ${iconImg("user")}
                <div class="entity-row-text">
                  <span class="entity-row-title">${escHtml(o.name)}</span>
                  <span class="entity-row-meta">${(o.members || []).length} members</span>
                </div>
              </div>
              <span class="badge-pill">${escHtml(o.members?.find((m) => m.uid === resolvedUid)?.role || "member")}</span>
            </a>`).join("") : `<p class="muted-note">No organizations yet.</p>`}
        </div>
      </section>

      <section class="surface-panel" aria-labelledby="profile-apps-heading">
        <h2 id="profile-apps-heading" class="section-heading">Apps (${userApps.length})</h2>
        <div class="entity-list" id="profile-apps-list">
          ${userApps.length ? userApps.slice(0, 10).map((a) => `
            <a href="/app/${escAttr(encodeURIComponent(a.id))}" class="entity-row">
              <div class="entity-row-main">
                ${iconImg("rosette-discount-check")}
                <div class="entity-row-text">
                  <span class="entity-row-title">${escHtml(a.name)}</span>
                  <span class="entity-row-meta">${escHtml(a.category || "Software")} · ${Number(a.views || 0)} views</span>
                </div>
              </div>
              <span class="badge-pill">${escHtml(a.license || "FOSS")}</span>
            </a>`).join("") : `<p class="muted-note">No listed apps yet.</p>`}
        </div>
        ${userApps.length > 10 ? `<button type="button" class="btn btn-secondary btn-sm" id="profile-apps-more" style="margin-top:10px">Show all ${userApps.length} apps</button>` : ""}
      </section>

      ${isTrulyOwn ? `
        <section class="surface-panel" aria-labelledby="profile-saved-heading">
          <h2 id="profile-saved-heading" class="section-heading">Saved Apps (${bookmarkedApps.length})</h2>
          <div class="entity-list">
            ${bookmarkedApps.length ? bookmarkedApps.map((a) => `
              <a href="/app/${escAttr(encodeURIComponent(a.id))}" class="entity-row">
                <div class="entity-row-main">
                  ${iconImg("star")}
                  <div class="entity-row-text">
                    <span class="entity-row-title">${escHtml(a.name)}</span>
                    <span class="entity-row-meta">${escHtml(a.category || "Software")}</span>
                  </div>
                </div>
              </a>`).join("") : `<p class="muted-note">Bookmark apps across the catalog to track them here.</p>`}
          </div>
        </section>

        <section class="surface-panel" aria-labelledby="profile-subs-heading">
          <h2 id="profile-subs-heading" class="section-heading">My Submissions (${submissions.length})</h2>
          <div class="entity-list">
            ${submissions.length ? submissions.map((s) => `
              <div class="entity-row">
                <div class="entity-row-main">
                  ${iconImg("upload")}
                  <div class="entity-row-text">
                    <span class="entity-row-title">${escHtml(s.name)}</span>
                    <span class="entity-row-meta">${escHtml(s.category || "Software")} · ${escHtml(formatShortDate(s.createdAt || s.timestamp))}</span>
                    ${s.changesComment ? `<span class="entity-row-meta">Feedback: ${escHtml(s.changesComment)}</span>` : ""}
                    ${s.rejectReason ? `<span class="entity-row-meta">Rejected: ${escHtml(s.rejectReason)}</span>` : ""}
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:8px">
                  <span class="badge-pill status-pill-${escAttr(s.status || "pending")}">${escHtml(s.status || "pending")}</span>
                  ${s.status === "changes_requested" ? `<button type="button" class="btn btn-primary btn-sm profile-resubmit-btn" data-sub-id="${escAttr(s.id)}">Edit &amp; Resubmit</button>` : ""}
                </div>
              </div>`).join("") : `<p class="muted-note">No submissions yet.</p>`}
          </div>
        </section>` : ""}

      <section class="surface-panel" aria-labelledby="profile-ers-heading">
        <h2 id="profile-ers-heading" class="section-heading">Proposed Edits (${editReqs.length})</h2>
        <div class="entity-list">
          ${editReqs.length ? editReqs.slice(0, 12).map((er) => `
            <a href="/app/${escAttr(encodeURIComponent(er.appId))}/edit-requests" class="entity-row">
              <div class="entity-row-main">
                ${iconImg("edit")}
                <div class="entity-row-text">
                  <span class="entity-row-title">${escHtml(er.appId)} — ${escHtml(er.changes?.reason || "Edit")}</span>
                  <span class="entity-row-meta">${escHtml(formatShortDate(er.createdAt))}</span>
                </div>
              </div>
              <span class="badge-pill">${escHtml(er.status || "open")}</span>
            </a>`).join("") : `<p class="muted-note">No edit requests yet.</p>`}
        </div>
      </section>`;

    root.querySelector("#profile-edit-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = root.querySelector("#profile-form-msg");
      msg.hidden = true;
      try {
        await apiFetch("/api/auth/profile", {
          method: "POST",
          body: {
            bio: root.querySelector("#profile-bio").value.trim(),
            website: root.querySelector("#profile-website").value.trim(),
            preferences: {
              categories: [...root.querySelectorAll('input[name="pref-cat"]:checked')].map((el) => el.value),
              platforms: [...root.querySelectorAll('input[name="pref-plat"]:checked')].map((el) => el.value)
            }
          },
          requireAuth: true
        });
        await refreshAuthSession();
        msg.hidden = false;
        msg.className = "form-msg success";
        msg.textContent = "Profile updated";
        showToast("Profile saved");
      } catch (err) {
        msg.hidden = false;
        msg.className = "form-msg error";
        msg.textContent = err.message || "Update failed";
      }
    });

    root.querySelector("#profile-new-org-btn")?.addEventListener("click", () => {
      openCreateOrgModal({
        onCreated: (org) => {
          if (org?.id) window.location.href = `/org/${encodeURIComponent(org.id)}`;
          else load(auth);
        }
      });
    });

    root.querySelectorAll(".profile-resubmit-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sub = submissions.find((s) => s.id === btn.dataset.subId);
        if (sub) openResubmitModal(sub, { onResubmitted: () => load(auth) });
      });
    });

    root.querySelectorAll(".profile-link-provider-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const provider = btn.dataset.provider || "";
        const label = provider === "github.com" ? "GitHub" : "Google";
        const msg = root.querySelector("#profile-identities-msg");
        if (msg) msg.hidden = true;
        const ok = await openConfirmDialog(
          `Link ${label} account`,
          `Explicitly link a ${label} identity to this OpenLib profile? Your primary provider, Supabase UUID, aliases, and permissions will remain intact. Duplicate ${label} accounts already bound to another profile will be rejected.`,
          { confirmLabel: `Confirm & Link ${label}` }
        );
        if (!ok) return;
        btn.disabled = true;
        try {
          await apiFetch("/api/auth/identities/link-intent", {
            method: "POST",
            body: { provider, confirmed: true },
            requireAuth: true
          });
          await linkProviderToCurrentUser(provider);
          showToast(`Redirecting to link ${label}...`);
        } catch (err) {
          btn.disabled = false;
          if (msg) {
            msg.hidden = false;
            msg.className = "form-msg error";
            msg.textContent = err?.message || `Could not link ${label}.`;
          }
          showToast(err?.message || `Could not link ${label}.`);
        }
      });
    });

    const identityMsg = root.querySelector("#profile-identities-msg");
    async function reconcileUnlink(provider) {
      try {
        await apiFetch("/api/auth/identities/unlink", {
          method: "POST", body: { provider, confirmed: true }, requireAuth: true
        });
        clearPendingUnlink(auth.user.uid, provider);
        await refreshAuthSession();
        if (identityMsg) identityMsg.hidden = true;
        showToast(`${provider === "github.com" ? "GitHub" : "Google"} unlinked`);
      } catch (_) {
        savePendingUnlink(auth.user.uid, provider);
        showReconciliationRetry(provider);
      }
    }
    function showReconciliationRetry(provider) {
      if (!identityMsg) return;
      identityMsg.hidden = false;
      identityMsg.className = "form-msg error";
      identityMsg.innerHTML = 'Your sign-in method may have been removed, but OpenLib could not finish account sync. <button type="button" class="btn btn-secondary btn-sm" id="profile-retry-unlink-sync">Retry account sync</button>';
      identityMsg.querySelector("#profile-retry-unlink-sync")?.addEventListener("click", (event) => {
        event.currentTarget.disabled = true;
        reconcileUnlink(provider);
      });
    }
    const liveUser = getAuthState().user || auth.user;
    const supabaseProviders = new Set((liveUser?.providerData || []).map((p) => p?.providerId).filter(Boolean));
    const pendingProvider = isTrulyOwn ? pendingUnlinkFor(auth.user?.uid) : null;
    if (pendingProvider) {
      const canClearObsolete = loadGen === _profileLoadGen && unlinkGenAtStart === _unlinkOpGen && liveUser?.uid === auth.user?.uid;
      if (canClearObsolete && supabaseProviders.has(pendingProvider)) {
        clearPendingUnlink(auth.user.uid, pendingProvider);
      } else {
        showReconciliationRetry(pendingProvider);
      }
    }

    root.querySelectorAll(".profile-unlink-provider-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const provider = btn.dataset.provider || "";
        const label = provider === "github.com" ? "GitHub" : "Google";
        const msg = root.querySelector("#profile-identities-msg");
        if (msg) msg.hidden = true;
        const ok = await openConfirmDialog(
          `Unlink ${label} account`,
          `Remove ${label} as a sign-in method for this OpenLib account? At least one active identity will remain connected and no profile data or permissions will be altered.`,
          { confirmLabel: `Unlink ${label}`, danger: true }
        );
        if (!ok) return;
        btn.disabled = true;
        _unlinkOpGen += 1;
        try {
          await unlinkProviderFromCurrentUser(provider);
          _unlinkOpGen += 1;
          savePendingUnlink(auth.user.uid, provider);
          await reconcileUnlink(provider);
        } catch (err) {
          btn.disabled = false;
          if (err?.code === "auth/unlink-needs-reconciliation" || err?.code === "auth/session-changed") {
            _unlinkOpGen += 1;
            savePendingUnlink(auth.user.uid, provider);
            if (err?.code === "auth/unlink-needs-reconciliation") {
              showReconciliationRetry(provider);
              return;
            }
          }
          if (msg) {
            msg.hidden = false;
            msg.className = "form-msg error";
            msg.textContent = err?.message || `Could not unlink ${label}.`;
          }
          showToast(err?.message || `Could not unlink ${label}.`);
        }
      });
    });

    root.querySelector("#profile-follow-btn")?.addEventListener("click", async (e) => {
      if (!auth.user) {
        const body = openDialog("Sign in to follow contributors", `
          <p class="muted-note" style="margin-bottom:14px">Sign in with your OpenLib account to follow this contributor.</p>
          ${renderSignInButtonsHtml()}
        `);
        bindSignInButtons(body);
        return;
      }
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        await apiFetch(`/api/users/${encodeURIComponent(resolvedUid)}/follow`, {
          method: isFollowing ? "DELETE" : "POST",
          requireAuth: true
        });
        isFollowing = !isFollowing;
        const countEl = document.getElementById("followers-count");
        if (countEl) countEl.textContent = String(Math.max(0, Number(countEl.textContent || 0) + (isFollowing ? 1 : -1)));
        btn.textContent = isFollowing ? "Following" : "+ Follow";
      } catch (err) {
        showToast(err.message || "Follow action failed");
      }
      btn.disabled = false;
    });

    const moreBtn = root.querySelector("#profile-apps-more");
    if (moreBtn) {
      let expanded = false;
      moreBtn.addEventListener("click", () => {
        expanded = !expanded;
        const listEl = document.getElementById("profile-apps-list");
        const slice = expanded ? userApps : userApps.slice(0, 10);
        if (listEl) {
          listEl.innerHTML = slice.map((a) => `
            <a href="/app/${escAttr(encodeURIComponent(a.id))}" class="entity-row">
              <div class="entity-row-main">
                ${iconImg("rosette-discount-check")}
                <div class="entity-row-text">
                  <span class="entity-row-title">${escHtml(a.name)}</span>
                  <span class="entity-row-meta">${escHtml(a.category || "Software")} · ${Number(a.views || 0)} views</span>
                </div>
              </div>
              <span class="badge-pill">${escHtml(a.license || "FOSS")}</span>
            </a>`).join("");
        }
        moreBtn.textContent = expanded ? "Show fewer" : `Show all ${userApps.length} apps`;
      });
    }
  };

  onAuthChange((auth) => { load(auth); });
});
