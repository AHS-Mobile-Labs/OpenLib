import { initPageShell } from "/js/core/bootstrap.js";
import { apiFetch, onAuthChange, handleGoogleSignIn } from "/js/core/auth.js";
import { escHtml, escAttr, iconImg, openConfirmDialog, showToast } from "/js/core/utils.js";

const PERMISSION_LABELS = [
  ["canAddApps", "Add apps directly"],
  ["canEditApps", "Edit existing apps"],
  ["canDeleteApps", "Delete apps"],
  ["canApproveSubmissions", "Approve submissions"],
  ["canRejectSubmissions", "Reject submissions"],
  ["canRequestChanges", "Request changes"],
  ["canMergeEditRequests", "Merge edit requests"],
  ["canViewReports", "View & handle reports"],
  ["canManageUsers", "Manage users"],
  ["canManageOrgs", "Manage organizations"],
  ["canManageTeam", "Manage team"]
];

initPageShell(() => {
  const root = document.getElementById("team-manage-root");
  if (!root) return;
  let activeTab = "tm-profile";
  let config = {};
  let members = [];
  let allUsers = [];
  let permsByUid = {};

  const renderTab = () => {
    const panel = document.getElementById("tm-tab-panel");
    if (!panel) return;

    if (activeTab === "tm-profile") {
      panel.innerHTML = `
        <form id="tm-profile-form" style="display:flex;flex-direction:column;gap:14px">
          <div class="field-row">
            <div class="field-group"><label class="field-label" for="tm-name">Display Name</label><input type="text" id="tm-name" class="field-input" value="${escAttr(config.displayName || "OpenLib")}" maxlength="50"></div>
            <div class="field-group"><label class="field-label" for="tm-avatar">Avatar Monogram</label><input type="text" id="tm-avatar" class="field-input" value="${escAttr(config.avatarText || "OL")}" maxlength="4"></div>
          </div>
          <div class="field-group"><label class="field-label" for="tm-bio">Bio</label><textarea id="tm-bio" class="field-textarea" rows="3" maxlength="500">${escHtml(config.bio || "")}</textarea></div>
          <div class="field-row">
            <div class="field-group"><label class="field-label" for="tm-website">Website</label><input type="url" id="tm-website" class="field-input" value="${escAttr(config.website || "")}"></div>
            <div class="field-group"><label class="field-label" for="tm-github">GitHub</label><input type="url" id="tm-github" class="field-input" value="${escAttr(config.github || "")}"></div>
          </div>
          <div class="field-group" style="max-width:200px"><label class="field-label" for="tm-est">Established Year</label><input type="text" id="tm-est" class="field-input" value="${escAttr(config.established || "")}" maxlength="20"></div>
          <div><button type="submit" class="btn btn-primary btn-sm">Save OpenLib Profile</button></div>
        </form>`;
      panel.querySelector("#tm-profile-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          const res = await apiFetch("/api/openlib-config", {
            method: "PATCH",
            body: {
              displayName: panel.querySelector("#tm-name").value.trim(),
              avatarText: panel.querySelector("#tm-avatar").value.trim(),
              bio: panel.querySelector("#tm-bio").value.trim(),
              website: panel.querySelector("#tm-website").value.trim(),
              github: panel.querySelector("#tm-github").value.trim(),
              established: panel.querySelector("#tm-est").value.trim()
            },
            requireAuth: true
          });
          if (res?.profile || res?.config) config = res.profile || res.config;
          showToast("OpenLib team profile saved");
        } catch (err) { showToast(err.message || "Save failed"); }
      });
      return;
    }

    if (activeTab === "tm-members") {
      panel.innerHTML = `<div class="entity-list">${members.length ? members.map((m) => `
        <div class="entity-row">
          <div class="entity-row-main">
            ${iconImg("user")}
            <div class="entity-row-text">
              <span class="entity-row-title">${escHtml(m.displayName || m.email || "Team Member")}</span>
              <span class="entity-row-meta">${escHtml(m.email || m.uid)} · ${escHtml(m.role)}</span>
            </div>
          </div>
          ${m.role !== "admin" ? `<button type="button" class="btn btn-danger btn-sm tm-remove-btn" data-uid="${escAttr(m.uid || m.id)}">Remove from Team</button>` : `<span class="badge-pill">Admin</span>`}
        </div>`).join("") : `<p class="muted-note">No team members found.</p>`}</div>`;

      panel.querySelectorAll(".tm-remove-btn").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const ok = await openConfirmDialog("Remove Team Member", "Demote this curator back to regular user role?", { confirmLabel: "Remove", danger: true });
          if (!ok) return;
          try {
            await apiFetch(`/api/admin/team/${encodeURIComponent(btn.dataset.uid)}`, { method: "DELETE", requireAuth: true });
            showToast("Team member removed");
            await loadData();
          } catch (err) { showToast(err.message || "Remove failed"); }
        });
      });
      return;
    }

    if (activeTab === "tm-permissions") {
      const curators = members.filter((m) => m.role === "openlib-team");
      panel.innerHTML = curators.length ? `<div class="stack-list">${curators.map((m) => {
        const uid = m.uid || m.id;
        const p = permsByUid[uid] || {};
        return `
          <form class="sub-review-card tm-perm-form" data-uid="${escAttr(uid)}">
            <div class="section-head-row" style="margin-bottom:4px">
              <strong>${escHtml(m.displayName || m.email || uid)}</strong>
              <button type="submit" class="btn btn-primary btn-sm">Save Permissions</button>
            </div>
            <div class="perm-grid">
              ${PERMISSION_LABELS.map(([key, label]) => `
                <label class="verified-switch">
                  <input type="checkbox" name="${escAttr(key)}"${p[key] ? " checked" : ""}>
                  <span>${escHtml(label)}</span>
                </label>`).join("")}
            </div>
          </form>`;
      }).join("")}</div>` : `<p class="muted-note">No OpenLib Team members exist yet. Add one under the Add Member tab.</p>`;

      panel.querySelectorAll(".tm-perm-form").forEach((form) => {
        form.addEventListener("submit", async (e) => {
          e.preventDefault();
          const uid = form.dataset.uid;
          const payload = {};
          PERMISSION_LABELS.forEach(([key]) => {
            payload[key] = Boolean(form.querySelector(`input[name="${key}"]`)?.checked);
          });
          try {
            const res = await apiFetch(`/api/admin/team/${encodeURIComponent(uid)}/permissions`, {
              method: "PATCH",
              body: payload,
              requireAuth: true
            });
            permsByUid[uid] = res?.permissions || payload;
            showToast("Permissions saved");
          } catch (err) { showToast(err.message || "Update failed"); }
        });
      });
      return;
    }

    // tm-add
    const nonTeam = allUsers.filter((u) => !["admin", "openlib-team"].includes(u.role));
    panel.innerHTML = `
      <div class="stack-list">
        <input type="search" id="tm-user-search" class="field-input" placeholder="Filter users by name or email…">
        <div class="entity-list" id="tm-add-list">
          ${nonTeam.map((u) => `
            <div class="entity-row tm-add-row" data-query="${escAttr(`${u.displayName || ""} ${u.email || ""}`.toLowerCase())}">
              <div class="entity-row-main">
                ${iconImg("user")}
                <div class="entity-row-text">
                  <span class="entity-row-title">${escHtml(u.displayName || "User")}</span>
                  <span class="entity-row-meta">${escHtml(u.email || u.uid)} · ${escHtml(u.role || "user")}</span>
                </div>
              </div>
              <button type="button" class="btn btn-primary btn-sm tm-add-btn" data-uid="${escAttr(u.uid)}">Add to Team</button>
            </div>`).join("")}
        </div>
      </div>`;

    panel.querySelector("#tm-user-search")?.addEventListener("input", (e) => {
      const q = e.target.value.trim().toLowerCase();
      panel.querySelectorAll(".tm-add-row").forEach((r) => {
        r.hidden = Boolean(q && !(r.dataset.query || "").includes(q));
      });
    });

    panel.querySelectorAll(".tm-add-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await apiFetch(`/api/admin/team/${encodeURIComponent(btn.dataset.uid)}`, { method: "POST", requireAuth: true });
          showToast("Added user to OpenLib Team");
          await loadData();
        } catch (err) {
          showToast(err.message || "Could not add member");
          btn.disabled = false;
        }
      });
    });
  };

  const drawWorkspace = () => {
    root.innerHTML = `
      <header class="surface-panel">
        <h1>${iconImg("settings")} Team Management</h1>
        <p class="muted-note">Configure the OpenLib public team profile, assign team curators, and manage granular permissions.</p>
      </header>
      <section class="surface-panel">
        <div class="admin-tabs-bar" role="tablist" aria-label="Team management sections">
          ${[
            ["tm-profile", "OpenLib Profile"],
            ["tm-members", `Team Members (${members.length})`],
            ["tm-permissions", "Permissions"],
            ["tm-add", "Add Member"]
          ].map(([id, label]) => `
            <button type="button" class="admin-tab-btn${activeTab === id ? " active" : ""}" data-tab="${id}" role="tab" aria-selected="${activeTab === id ? "true" : "false"}">${label}</button>`).join("")}
        </div>
        <div id="tm-tab-panel"></div>
      </section>`;

    root.querySelectorAll(".admin-tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTab = btn.dataset.tab || "tm-profile";
        drawWorkspace();
      });
    });
    renderTab();
  };

  const loadData = async () => {
    const [cfgRes, memRes, usersRes] = await Promise.all([
      apiFetch("/api/openlib-config", { requireAuth: true }).catch(() => null),
      apiFetch("/api/admin/team", { requireAuth: true }),
      apiFetch("/api/auth/admin/users", { requireAuth: true })
    ]);
    config = cfgRes?.profile || cfgRes?.config || {};
    members = Array.isArray(memRes?.members) ? memRes.members : [];
    allUsers = Array.isArray(usersRes?.users) ? usersRes.users : [];
    permsByUid = {};
    await Promise.all(members.filter((m) => m.role === "openlib-team").map(async (m) => {
      const uid = m.uid || m.id;
      const pRes = await apiFetch(`/api/admin/team/${encodeURIComponent(uid)}/permissions`, { requireAuth: true }).catch(() => null);
      permsByUid[uid] = pRes?.permissions || {};
    }));
    drawWorkspace();
  };

  onAuthChange(async (auth) => {
    if (!auth.authReady) return;
    if (!auth.user) {
      root.innerHTML = `<section class="surface-panel empty-state"><h1>Sign in required</h1><button type="button" class="btn btn-primary" id="tm-signin-btn">Sign in with Google</button></section>`;
      root.querySelector("#tm-signin-btn")?.addEventListener("click", handleGoogleSignIn);
      return;
    }
    try {
      const check = await apiFetch("/api/auth/admin/check?scope=site", { requireAuth: true });
      if (!check?.authorized) throw new Error("Forbidden");
      await loadData();
    } catch (_) {
      root.innerHTML = `<section class="surface-panel empty-state"><h1>Access Denied</h1><p class="muted-note">Site administrator access is required.</p><a href="/team" class="btn btn-secondary">Back to team page</a></section>`;
    }
  });
});
