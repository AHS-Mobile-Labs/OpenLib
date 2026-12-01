import { initPageShell } from "/js/core/bootstrap.js";
import { apiFetch, onAuthChange, handleGoogleSignIn } from "/js/core/auth.js";
import {
  escHtml,
  escAttr,
  escUrl,
  iconImg,
  formatShortDate,
  openPromptDialog,
  showToast
} from "/js/core/utils.js";
import { renderSubmissionsWorkspace, bindSubmissionsHandlers, lookupUserDialog } from "/js/features/submissions-panel.js";
import { renderDiffTable } from "/js/features/app-diff.js";
import { uploadLogoToStorage, uploadScreenshotToStorage } from "/js/core/supabase-facade.js";

initPageShell(() => {
  const root = document.getElementById("admin-root");
  if (!root) return;

  let activeTab = "submissions";
  let subFilter = "pending";
  let reportFilter = "all";
  let state = {
    authCheck: null,
    submissions: [],
    editRequests: [],
    reports: [],
    claims: [],
    roleApps: [],
    users: [],
    orgs: [],
    taxonomy: [],
    logs: [],
    roleLogs: []
  };

  const renderEditRequestsTab = (panel) => {
    const ers = state.editRequests;
    if (!ers.length) {
      panel.innerHTML = `<p class="muted-note">No open edit requests in the queue.</p>`;
      return;
    }
    panel.innerHTML = `<div class="stack-list">${ers.map((er) => {
      const changed = Object.keys(er.changes || {}).filter((k) => k !== "reason");
      return `
        <article class="sub-review-card" data-er-id="${escAttr(er.id)}">
          <div class="section-head-row" style="margin-bottom:0">
            <div>
              <strong>${escHtml(er.appId)}</strong>
              <span class="mono-caption"> · by ${escHtml(er.submitter?.displayName || "Contributor")} · ${escHtml(formatShortDate(er.createdAt))}</span>
            </div>
            <span class="badge-pill">${er.approvals?.length || 0} approval(s)</span>
          </div>
          ${er.changes?.reason ? `<p class="muted-note">"${escHtml(er.changes.reason)}"</p>` : ""}
          ${changed.length ? renderDiffTable(er.changes, null, er.originalSnapshot || null) : ""}
          <div class="sub-card-actions">
            <button type="button" class="btn btn-primary btn-sm adm-er-merge" data-id="${escAttr(er.id)}">Merge</button>
            <button type="button" class="btn btn-secondary btn-sm adm-er-approve" data-id="${escAttr(er.id)}">Approve</button>
            <button type="button" class="btn btn-danger btn-sm adm-er-reject" data-id="${escAttr(er.id)}">Reject</button>
            <a href="/app/${escAttr(encodeURIComponent(er.appId))}/edit-requests" class="btn btn-ghost btn-sm">Open Thread →</a>
          </div>
        </article>`;
    }).join("")}</div>`;

    panel.querySelectorAll(".adm-er-merge").forEach((btn) => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await apiFetch(`/api/edit-requests/${encodeURIComponent(btn.dataset.id)}/merge`, { method: "POST", requireAuth: true });
          showToast("Edit request merged");
          await loadAll();
        } catch (err) { showToast(err.message || "Merge failed"); btn.disabled = false; }
      });
    });
    panel.querySelectorAll(".adm-er-approve").forEach((btn) => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await apiFetch(`/api/edit-requests/${encodeURIComponent(btn.dataset.id)}/approve`, { method: "POST", requireAuth: true });
          showToast("Edit request approved");
          await loadAll();
        } catch (err) { showToast(err.message || "Approve failed"); btn.disabled = false; }
      });
    });
    panel.querySelectorAll(".adm-er-reject").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const reason = await openPromptDialog("Reject Edit Request", "Reason for rejection", { confirmLabel: "Reject" });
        if (!reason) return;
        btn.disabled = true;
        try {
          await apiFetch(`/api/edit-requests/${encodeURIComponent(btn.dataset.id)}/reject`, {
            method: "POST",
            body: { reason },
            requireAuth: true
          });
          showToast("Edit request rejected");
          await loadAll();
        } catch (err) { showToast(err.message || "Reject failed"); btn.disabled = false; }
      });
    });
  };

  const renderReportsTab = (panel) => {
    const reports = reportFilter === "all" ? state.reports : state.reports.filter((r) => r.status === reportFilter);
    panel.innerHTML = `
      <div class="er-filter-tabs" style="margin-bottom:14px">
        ${["all", "pending", "under_review", "resolved", "rejected"].map((st) => `
          <button type="button" class="chip-btn adm-rep-filter${reportFilter === st ? " active" : ""}" data-status="${st}">${escHtml(st.replace("_", " "))}</button>`).join("")}
      </div>
      <div class="stack-list">
        ${reports.length ? reports.map((r) => {
          const canAct = r.status === "pending" || r.status === "under_review";
          return `
            <article class="report-card">
              <div class="section-head-row" style="margin-bottom:0">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                  <strong>${escHtml(r.appName || r.appId)}</strong>
                  <span class="badge-pill status-pill-${escAttr(r.status || "pending")}">${escHtml(r.status || "pending")}</span>
                </div>
                <span class="mono-caption">${escHtml(formatShortDate(r.createdAt || r.timestamp))}</span>
              </div>
              <p><strong>Reason:</strong> ${escHtml(r.reason || "")}</p>
              ${r.details ? `<p class="muted-note">${escHtml(r.details)}</p>` : ""}
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
                <a href="/app/${escAttr(encodeURIComponent(r.appId))}" class="mono-caption">Inspect listing →</a>
                ${state.authCheck.isSiteAdmin && r.userId ? `<button type="button" class="btn btn-ghost btn-sm adm-lookup-user" data-uid="${escAttr(r.userId)}">Lookup Reporter</button>` : ""}
              </div>
              ${canAct ? `
                <div class="sub-card-actions">
                  <button type="button" class="btn btn-primary btn-sm adm-rep-resolve" data-id="${escAttr(r.id)}">Resolve</button>
                  <button type="button" class="btn btn-secondary btn-sm adm-rep-review" data-id="${escAttr(r.id)}">Under Review</button>
                  <button type="button" class="btn btn-danger btn-sm adm-rep-dismiss" data-id="${escAttr(r.id)}">Dismiss</button>
                  <button type="button" class="btn btn-secondary btn-sm adm-app-mod" data-app-id="${escAttr(r.appId)}" data-status="restricted">Restrict App</button>
                  <button type="button" class="btn btn-danger btn-sm adm-app-mod" data-app-id="${escAttr(r.appId)}" data-status="removed">Remove App</button>
                  <button type="button" class="btn btn-ghost btn-sm adm-app-mod" data-app-id="${escAttr(r.appId)}" data-status="active">Restore App</button>
                </div>` : ""}
            </article>`;
        }).join("") : `<p class="muted-note">No reports in this filter.</p>`}
      </div>`;

    panel.querySelectorAll(".adm-rep-filter").forEach((b) => {
      b.addEventListener("click", () => { reportFilter = b.dataset.status || "all"; renderActiveTab(); });
    });
    panel.querySelectorAll(".adm-lookup-user").forEach((b) => {
      b.addEventListener("click", () => lookupUserDialog(b.dataset.uid));
    });
    panel.querySelectorAll(".adm-rep-resolve").forEach((b) => {
      b.addEventListener("click", async () => {
        const notes = await openPromptDialog("Resolve Report", "Resolution note", { initialValue: "Reviewed and resolved" });
        if (!notes) return;
        await apiFetch(`/api/reports/${encodeURIComponent(b.dataset.id)}/resolve`, { method: "POST", body: { notes }, requireAuth: true });
        showToast("Report resolved");
        await loadAll();
      });
    });
    panel.querySelectorAll(".adm-rep-dismiss").forEach((b) => {
      btnHandler(b, async () => {
        const notes = await openPromptDialog("Dismiss Report", "Dismissal note", { initialValue: "No violation found" });
        if (!notes) return;
        await apiFetch(`/api/reports/${encodeURIComponent(b.dataset.id)}/dismiss`, { method: "POST", body: { notes }, requireAuth: true });
        showToast("Report dismissed");
        await loadAll();
      });
    });
    panel.querySelectorAll(".adm-rep-review").forEach((b) => {
      btnHandler(b, async () => {
        await apiFetch(`/api/reports/${encodeURIComponent(b.dataset.id)}`, { method: "PATCH", body: { status: "under_review" }, requireAuth: true });
        showToast("Marked under review");
        await loadAll();
      });
    });
    panel.querySelectorAll(".adm-app-mod").forEach((b) => {
      btnHandler(b, async () => {
        const reason = await openPromptDialog(`Set App Status: ${b.dataset.status}`, "Moderation note", { confirmLabel: "Apply" });
        if (!reason) return;
        await apiFetch(`/api/apps/${encodeURIComponent(b.dataset.appId)}/moderation`, {
          method: "POST",
          body: { moderationStatus: b.dataset.status, reason },
          requireAuth: true
        });
        showToast(`App status set to ${b.dataset.status}`);
        await loadAll();
      });
    });
  };

  function btnHandler(btn, fn) {
    btn.addEventListener("click", async () => {
      try { await fn(); } catch (err) { showToast(err.message || "Action failed"); }
    });
  }

  const renderClaimsTab = (panel) => {
    const claims = state.claims;
    panel.innerHTML = claims.length ? `<div class="stack-list">${claims.map((c) => `
      <div class="sub-review-card">
        <div class="section-head-row" style="margin-bottom:0">
          <strong>${escHtml(c.appId || c.app_id)}</strong>
          <span class="badge-pill status-pill-${escAttr(c.status || "pending")}">${escHtml(c.status || "pending")}</span>
        </div>
        <p class="muted-note">Claimant: ${escHtml(c.claimantName || c.claimant_name || c.claimantUid || c.claimant_uid || "Member")} ${c.claimantEmail ? `(${escHtml(c.claimantEmail)})` : ""}</p>
        ${(c.status || "pending") === "pending" ? `
          <div class="sub-card-actions">
            <button type="button" class="btn btn-primary btn-sm adm-claim-act" data-id="${escAttr(c.id)}" data-act="approve">Approve Transfer</button>
            <button type="button" class="btn btn-danger btn-sm adm-claim-act" data-id="${escAttr(c.id)}" data-act="reject">Reject Claim</button>
          </div>` : ""}
      </div>`).join("")}</div>` : `<p class="muted-note">No ownership claims submitted.</p>`;

    panel.querySelectorAll(".adm-claim-act").forEach((btn) => {
      btnHandler(btn, async () => {
        await apiFetch(`/api/ownership-claims/${encodeURIComponent(btn.dataset.id)}/${btn.dataset.act}`, {
          method: "POST",
          body: {},
          requireAuth: true
        });
        showToast(`Claim ${btn.dataset.act}d`);
        await loadAll();
      });
    });
  };

  const renderRoleAppsTab = (panel) => {
    const apps = state.roleApps;
    panel.innerHTML = apps.length ? `<div class="stack-list">${apps.map((a) => `
      <div class="sub-review-card">
        <div class="section-head-row" style="margin-bottom:0">
          <strong>${escHtml(a.displayName || a.email || a.uid)}</strong>
          <span class="badge-pill">Requested: ${escHtml(a.targetRole || a.target_role)}</span>
        </div>
        <p class="muted-note">Current role: ${escHtml(a.currentRole || "user")} · Rep: ${Number(a.reputationScore || 0)} · Approved apps: ${Number(a.approvedAppSubmissions || 0)}</p>
        ${a.message ? `<p class="muted-note">"${escHtml(a.message)}"</p>` : ""}
        <div class="sub-card-actions">
          <a href="/profile/${escAttr(encodeURIComponent(a.uid))}" class="btn btn-secondary btn-sm">Profile</a>
          <button type="button" class="btn btn-primary btn-sm adm-ra-act" data-id="${escAttr(a.id)}" data-act="approve">Approve</button>
          <button type="button" class="btn btn-danger btn-sm adm-ra-act" data-id="${escAttr(a.id)}" data-act="reject">Reject</button>
        </div>
      </div>`).join("")}</div>` : `<p class="muted-note">No pending role applications.</p>`;

    panel.querySelectorAll(".adm-ra-act").forEach((btn) => {
      btnHandler(btn, async () => {
        await apiFetch(`/api/role-applications/${encodeURIComponent(btn.dataset.id)}/${btn.dataset.act}`, {
          method: "POST",
          body: {},
          requireAuth: true
        });
        showToast(`Role application ${btn.dataset.act}d`);
        await loadAll();
      });
    });
  };

  const renderUsersTab = (panel) => {
    panel.innerHTML = `
      <div class="stack-list">
        <input type="search" id="adm-user-search" class="field-input" placeholder="Search users by name, email, or role…">
        <div class="stack-list" id="adm-users-list">
          ${state.users.map((u) => `
            <div class="admin-user-card adm-user-row" data-query="${escAttr(`${u.displayName || ""} ${u.email || ""} ${u.role || ""}`.toLowerCase())}">
              <div class="section-head-row" style="margin-bottom:0">
                <div class="entity-row-main">
                  ${u.photoURL ? `<img class="team-member-avatar" src="${escUrl(u.photoURL)}" alt="" width="40" height="40" referrerpolicy="no-referrer">` : iconImg("user")}
                  <div class="entity-row-text">
                    <span class="entity-row-title">${escHtml(u.displayName || "User")}</span>
                    <span class="entity-row-meta">${escHtml(u.email || u.uid)}</span>
                  </div>
                </div>
                <div class="inline-action-row">
                  <select class="field-select adm-role-select" data-uid="${escAttr(u.uid)}" aria-label="Role for ${escAttr(u.displayName || u.uid)}">
                    ${["user", "contributor", "maintainer", "openlib-team", "admin"].map((r) => `<option value="${r}"${u.role === r ? " selected" : ""}>${r}</option>`).join("")}
                  </select>
                  <button type="button" class="btn btn-sm ${u.verified ? "btn-primary" : "btn-secondary"} adm-verify-flag" data-uid="${escAttr(u.uid)}" data-next="${!u.verified}">${u.verified ? "Verified" : "Verify"}</button>
                  <button type="button" class="btn btn-sm ${u.teamAccount ? "btn-primary" : "btn-secondary"} adm-team-flag" data-uid="${escAttr(u.uid)}" data-next="${!u.teamAccount}">${u.teamAccount ? "Team Acct" : "Mark Team"}</button>
                </div>
              </div>
            </div>`).join("")}
        </div>
      </div>`;

    panel.querySelector("#adm-user-search")?.addEventListener("input", (e) => {
      const q = e.target.value.trim().toLowerCase();
      panel.querySelectorAll(".adm-user-row").forEach((r) => {
        r.hidden = Boolean(q && !(r.dataset.query || "").includes(q));
      });
    });
    panel.querySelectorAll(".adm-role-select").forEach((sel) => {
      sel.addEventListener("change", async () => {
        try {
          await apiFetch(`/api/admin/users/${encodeURIComponent(sel.dataset.uid)}/role`, {
            method: "POST",
            body: { role: sel.value },
            requireAuth: true
          });
          showToast(`Updated role to ${sel.value}`);
          await loadAll();
        } catch (err) { showToast(err.message || "Role update failed"); }
      });
    });
    panel.querySelectorAll(".adm-verify-flag").forEach((b) => {
      btnHandler(b, async () => {
        await apiFetch(`/api/admin/users/${encodeURIComponent(b.dataset.uid)}/verify`, {
          method: "POST",
          body: { verified: b.dataset.next === "true" },
          requireAuth: true
        });
        showToast("Verification flag updated");
        await loadAll();
      });
    });
    panel.querySelectorAll(".adm-team-flag").forEach((b) => {
      btnHandler(b, async () => {
        await apiFetch(`/api/admin/users/${encodeURIComponent(b.dataset.uid)}/team-account`, {
          method: "POST",
          body: { teamAccount: b.dataset.next === "true" },
          requireAuth: true
        });
        showToast("Team account flag updated");
        await loadAll();
      });
    });
  };

  const renderTaxonomyTab = (panel) => {
    const groups = state.taxonomy;
    panel.innerHTML = `
      <form id="adm-add-cat-form" class="inline-action-row" style="margin-bottom:14px">
        <input type="text" id="adm-new-cat" class="field-input" placeholder="New top-level category" required maxlength="80">
        <button type="submit" class="btn btn-primary btn-sm">Add Category</button>
      </form>
      <div class="taxonomy-grid">
        ${groups.map((g, gi) => `
          <div class="taxonomy-card">
            <div class="section-head-row" style="margin-bottom:4px">
              <strong>${escHtml(g.name)}</strong>
              <button type="button" class="btn btn-ghost btn-sm adm-del-cat" data-idx="${gi}" aria-label="Delete ${escAttr(g.name)}">${iconImg("x")}</button>
            </div>
            <form class="inline-action-row adm-add-sub-form" data-idx="${gi}">
              <input type="text" class="field-input adm-sub-input" placeholder="Add subcategory" required maxlength="80">
              <button type="submit" class="btn btn-secondary btn-sm">Add</button>
            </form>
            <div class="entity-list">
              ${(g.subcategories || []).map((s, si) => `
                <div class="entity-row" style="padding:6px 10px">
                  <span class="entity-row-title">${escHtml(s)}</span>
                  <button type="button" class="btn btn-ghost btn-sm adm-del-sub" data-cat="${gi}" data-sub="${si}" aria-label="Remove ${escAttr(s)}">${iconImg("x")}</button>
                </div>`).join("")}
            </div>
          </div>`).join("")}
      </div>`;

    const persistTax = async (next) => {
      const res = await apiFetch("/api/taxonomy", { method: "PATCH", body: { categories: next }, requireAuth: true });
      state.taxonomy = res?.taxonomy?.categories || next;
      showToast("Taxonomy saved");
      renderTaxonomyTab(panel);
    };

    panel.querySelector("#adm-add-cat-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = panel.querySelector("#adm-new-cat").value.trim();
      if (!name) return;
      await persistTax([...groups, { name, subcategories: [] }]);
    });
    panel.querySelectorAll(".adm-del-cat").forEach((b) => {
      btnHandler(b, async () => {
        const next = groups.filter((_, i) => i !== Number(b.dataset.idx));
        await persistTax(next);
      });
    });
    panel.querySelectorAll(".adm-add-sub-form").forEach((f) => {
      f.addEventListener("submit", async (e) => {
        e.preventDefault();
        const gi = Number(f.dataset.idx);
        const sub = f.querySelector(".adm-sub-input").value.trim();
        if (!sub) return;
        const next = structuredClone(groups);
        next[gi].subcategories = [...(next[gi].subcategories || []), sub];
        await persistTax(next);
      });
    });
    panel.querySelectorAll(".adm-del-sub").forEach((b) => {
      btnHandler(b, async () => {
        const next = structuredClone(groups);
        const gi = Number(b.dataset.cat);
        next[gi].subcategories = (next[gi].subcategories || []).filter((_, si) => si !== Number(b.dataset.sub));
        await persistTax(next);
      });
    });
  };

  const renderAddAppTab = (panel) => {
    const cats = state.taxonomy.length ? state.taxonomy.map((c) => c.name) : ["Development", "Graphics & Design", "Media", "Network", "Privacy", "Productivity", "Security", "Utility"];
    panel.innerHTML = `
      <form id="adm-add-app-form" style="display:flex;flex-direction:column;gap:12px">
        <div class="field-row">
          <div class="field-group"><label class="field-label" for="adm-app-name">Name *</label><input type="text" id="adm-app-name" class="field-input" required></div>
          <div class="field-group"><label class="field-label" for="adm-app-alt">Alternative To *</label><input type="text" id="adm-app-alt" class="field-input" required></div>
        </div>
        <div class="field-row">
          <div class="field-group"><label class="field-label" for="adm-app-cat">Category *</label><select id="adm-app-cat" class="field-select">${cats.map((c) => `<option value="${escAttr(c)}">${escHtml(c)}</option>`).join("")}</select></div>
          <div class="field-group"><label class="field-label" for="adm-app-lic">License *</label><input type="text" id="adm-app-lic" class="field-input" required placeholder="GPL-3.0 / MIT"></div>
        </div>
        <div class="field-group"><label class="field-label" for="adm-app-desc">Description *</label><textarea id="adm-app-desc" class="field-textarea" rows="2" required></textarea></div>
        <div class="field-row">
          <div class="field-group"><label class="field-label" for="adm-app-dl">Download URL</label><input type="url" id="adm-app-dl" class="field-input"></div>
          <div class="field-group"><label class="field-label" for="adm-app-src">Source URL *</label><input type="url" id="adm-app-src" class="field-input" required></div>
        </div>
        <div class="field-row">
          <div class="field-group"><label class="field-label" for="adm-app-web">Website URL</label><input type="url" id="adm-app-web" class="field-input"></div>
          <div class="field-group"><label class="field-label" for="adm-app-ver">Version</label><input type="text" id="adm-app-ver" class="field-input"></div>
        </div>
        <div class="field-row">
          <div class="field-group"><label class="field-label" for="adm-app-logo">Logo Upload</label><input type="file" id="adm-app-logo" class="field-input" accept="image/*"></div>
          <div class="field-group"><label class="field-label" for="adm-app-shots">Screenshots Upload</label><input type="file" id="adm-app-shots" class="field-input" accept="image/*" multiple></div>
        </div>
        <div class="field-group">
          <span class="field-label">Platforms *</span>
          <div class="checkbox-chip-grid">
            ${["Linux", "Windows", "macOS", "Android", "iOS", "Web"].map((p) => `<label class="verified-switch"><input type="checkbox" name="adm-plat" value="${p}"> <span>${p}</span></label>`).join("")}
          </div>
        </div>
        <div><button type="submit" class="btn btn-primary btn-sm">Publish App Immediately</button></div>
      </form>`;

    panel.querySelector("#adm-add-app-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button[type="submit"]');
      const name = panel.querySelector("#adm-app-name").value.trim();
      const plats = [...panel.querySelectorAll('input[name="adm-plat"]:checked')].map((c) => c.value);
      if (!plats.length) { showToast("Select at least one platform"); return; }
      btn.disabled = true;
      try {
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
        const logoFile = panel.querySelector("#adm-app-logo")?.files?.[0];
        const logo = logoFile ? await uploadLogoToStorage(logoFile, slug) : "";
        const shotFiles = [...(panel.querySelector("#adm-app-shots")?.files || [])];
        const screenshots = shotFiles.length
          ? await Promise.all(shotFiles.map((f, i) => uploadScreenshotToStorage(f, slug, i)))
          : [];
        await apiFetch("/api/apps", {
          method: "POST",
          body: {
            name,
            alternative: panel.querySelector("#adm-app-alt").value.trim(),
            category: panel.querySelector("#adm-app-cat").value,
            license: panel.querySelector("#adm-app-lic").value.trim(),
            description: panel.querySelector("#adm-app-desc").value.trim(),
            download: panel.querySelector("#adm-app-dl").value.trim(),
            source: panel.querySelector("#adm-app-src").value.trim(),
            website: panel.querySelector("#adm-app-web").value.trim(),
            version: panel.querySelector("#adm-app-ver").value.trim(),
            platforms: plats,
            logo,
            screenshots,
            openSourceVerified: true
          },
          requireAuth: true
        });
        showToast("App published directly to catalog");
        e.target.reset();
        await loadAll();
      } catch (err) {
        showToast(err.message || "Publish failed");
      }
      btn.disabled = false;
    });
  };

  const renderLogsTab = (panel) => {
    const items = [
      ...state.logs.map((l) => ({ date: l.createdAt || l.timestamp, label: `Moderation: ${l.action || l.type || "event"}`, detail: l.reason || l.appId || "" })),
      ...state.roleLogs.map((r) => ({ date: r.createdAt || r.timestamp, label: `Role Change: ${r.newRole || r.role || ""}`, detail: r.uid || r.targetUid || "" }))
    ].sort((a, b) => Date.parse(b.date || "") - Date.parse(a.date || "")).slice(0, 60);

    panel.innerHTML = items.length ? `<div class="entity-list">${items.map((it) => `
      <div class="entity-row">
        <div class="entity-row-main">
          ${iconImg("clock")}
          <div class="entity-row-text">
            <span class="entity-row-title">${escHtml(it.label)}</span>
            <span class="entity-row-meta">${escHtml(it.detail)}</span>
          </div>
        </div>
        <span class="mono-caption">${escHtml(formatShortDate(it.date))}</span>
      </div>`).join("")}</div>` : `<p class="muted-note">No audit events recorded.</p>`;
  };

  const renderActiveTab = () => {
    const panel = document.getElementById("admin-tab-panel");
    if (!panel) return;
    if (activeTab === "submissions") {
      panel.innerHTML = renderSubmissionsWorkspace({
        submissions: state.submissions,
        activeFilter: subFilter,
        isSiteAdmin: Boolean(state.authCheck?.isSiteAdmin)
      });
      panel.querySelectorAll(".sub-filter-btn").forEach((b) => {
        b.addEventListener("click", () => { subFilter = b.dataset.filter || "pending"; renderActiveTab(); });
      });
      bindSubmissionsHandlers(panel, { onChanged: loadAll });
    } else if (activeTab === "edit-requests") renderEditRequestsTab(panel);
    else if (activeTab === "reports") renderReportsTab(panel);
    else if (activeTab === "claims") renderClaimsTab(panel);
    else if (activeTab === "role-applications") renderRoleAppsTab(panel);
    else if (activeTab === "users") renderUsersTab(panel);
    else if (activeTab === "taxonomy") renderTaxonomyTab(panel);
    else if (activeTab === "add-app") renderAddAppTab(panel);
    else if (activeTab === "orgs") {
      panel.innerHTML = state.orgs.length ? `<div class="entity-list">${state.orgs.map((o) => `
        <a href="/org/${escAttr(encodeURIComponent(o.id))}" class="entity-row">
          <div class="entity-row-main">${iconImg("user")}<span class="entity-row-title">${escHtml(o.name)}</span></div>
          <span class="badge-pill">${(o.members || []).length} members</span>
        </a>`).join("")}</div>` : `<p class="muted-note">No organizations found.</p>`;
    } else if (activeTab === "logs") renderLogsTab(panel);
  };

  const drawShell = () => {
    const { isAdmin, isSiteAdmin } = state.authCheck || {};
    const pendingSubs = state.submissions.filter((s) => s.status === "pending").length;
    const openReports = state.reports.filter((r) => r.status === "pending" || r.status === "under_review").length;
    const pendingClaims = state.claims.filter((c) => (c.status || "pending") === "pending").length;

    const tabs = [
      ["submissions", `Submissions (${pendingSubs})`],
      ["edit-requests", `Edit Requests (${state.editRequests.length})`],
      ["reports", `Reports (${openReports})`]
    ];
    if (isSiteAdmin) {
      tabs.push(["claims", `Ownership Claims (${pendingClaims})`]);
      tabs.push(["role-applications", `Role Applications (${state.roleApps.length})`]);
      tabs.push(["users", `Users (${state.users.length})`]);
      tabs.push(["taxonomy", "Categories"]);
    }
    if (isAdmin) {
      tabs.push(["orgs", `Organizations (${state.orgs.length})`]);
      tabs.push(["add-app", "Add App"]);
    }
    tabs.push(["logs", "Audit Logs"]);

    root.innerHTML = `
      <header class="surface-panel admin-hero">
        <div>
          <h1>${iconImg("settings")} ${isAdmin ? "Admin Dashboard" : "Review Dashboard"}</h1>
          <p class="muted-note">Server-verified role: <strong>${escHtml(state.authCheck?.role || "moderator")}</strong></p>
        </div>
        <div class="section-head-actions">
          <a href="/verify" class="btn btn-secondary btn-sm">Verify Queue</a>
          ${isSiteAdmin ? `<a href="/team/manage" class="btn btn-secondary btn-sm">Manage Team</a>` : ""}
        </div>
      </header>

      <section class="stats-strip" aria-label="Moderation queues">
        <div class="surface-panel stat-tile${pendingSubs ? " is-attention" : ""}"><span class="stat-label">Pending Subs</span><strong class="stat-value tabular-nums">${pendingSubs}</strong></div>
        <div class="surface-panel stat-tile"><span class="stat-label">Open ERs</span><strong class="stat-value tabular-nums">${state.editRequests.length}</strong></div>
        <div class="surface-panel stat-tile${openReports ? " is-danger" : ""}"><span class="stat-label">Open Reports</span><strong class="stat-value tabular-nums">${openReports}</strong></div>
        ${isSiteAdmin ? `<div class="surface-panel stat-tile"><span class="stat-label">Claims</span><strong class="stat-value tabular-nums">${pendingClaims}</strong></div>` : ""}
      </section>

      <section class="surface-panel">
        <div class="admin-tabs-bar" role="tablist" aria-label="Administration sections">
          ${tabs.map(([id, label]) => `
            <button type="button" class="admin-tab-btn${activeTab === id ? " active" : ""}" data-tab="${id}" role="tab" aria-selected="${activeTab === id ? "true" : "false"}">${label}</button>`).join("")}
        </div>
        <div id="admin-tab-panel"></div>
      </section>`;

    root.querySelectorAll(".admin-tab-btn").forEach((b) => {
      b.addEventListener("click", () => {
        activeTab = b.dataset.tab || "submissions";
        drawShell();
      });
    });
    renderActiveTab();
  };

  const loadAll = async () => {
    const check = await apiFetch("/api/auth/admin/check", { requireAuth: true });
    if (!check?.authorized) throw new Error("Unauthorized");
    state.authCheck = check;
    apiFetch("/api/moderation/restore-expired", { method: "POST", requireAuth: true }).catch(() => {});

    const [subsR, erR, repR, logsR, taxR, clmR, raR, usrR, roleLogR, orgR] = await Promise.all([
      apiFetch("/api/submissions", { requireAuth: true }).catch(() => null),
      apiFetch("/api/edit-requests?status=open", { requireAuth: true }).catch(() => null),
      apiFetch("/api/reports", { requireAuth: true }).catch(() => null),
      apiFetch("/api/moderation/logs", { requireAuth: true }).catch(() => null),
      apiFetch("/api/taxonomy").catch(() => null),
      check.isSiteAdmin ? apiFetch("/api/ownership-claims", { requireAuth: true }).catch(() => null) : Promise.resolve(null),
      check.isSiteAdmin ? apiFetch("/api/role-applications?status=pending", { requireAuth: true }).catch(() => null) : Promise.resolve(null),
      check.isSiteAdmin ? apiFetch("/api/auth/admin/users", { requireAuth: true }).catch(() => null) : Promise.resolve(null),
      check.isSiteAdmin ? apiFetch("/api/admin/role-changes", { requireAuth: true }).catch(() => null) : Promise.resolve(null),
      check.isAdmin ? apiFetch("/api/organizations").catch(() => null) : Promise.resolve(null)
    ]);

    state.submissions = subsR?.submissions || [];
    state.editRequests = erR?.editRequests || [];
    state.reports = repR?.reports || [];
    state.claims = clmR?.claims || [];
    state.logs = logsR?.logs || [];
    state.taxonomy = taxR?.taxonomy?.categories || [];
    state.roleApps = raR?.applications || [];
    state.users = usrR?.users || [];
    state.roleLogs = roleLogR?.logs || roleLogR?.changes || [];
    state.orgs = orgR?.organizations || [];
    drawShell();
  };

  onAuthChange(async (auth) => {
    if (!auth.authReady) return;
    if (!auth.user) {
      root.innerHTML = `<section class="surface-panel empty-state"><h1>Sign in required</h1><p class="muted-note">Sign in with your moderator or administrator account to access this workspace.</p><button type="button" class="btn btn-primary" id="adm-signin-btn">Sign in with Google</button></section>`;
      root.querySelector("#adm-signin-btn")?.addEventListener("click", handleGoogleSignIn);
      return;
    }
    try {
      await loadAll();
    } catch (_) {
      root.innerHTML = `<section class="surface-panel empty-state"><h1>Access Denied</h1><p class="muted-note">Maintainer, OpenLib Team, or Admin permissions are required.</p><a href="/" class="btn btn-secondary">Back to library</a></section>`;
    }
  });
});
