import { initPageShell } from "/js/core/bootstrap.js";
import { apiFetch, onAuthChange, renderSignInButtonsHtml, bindSignInButtons } from "/js/core/auth.js";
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

function parseBootstrap() {
  const el = document.getElementById("ol-org-bootstrap");
  if (!el) return {};
  try { return JSON.parse(el.textContent || "{}"); } catch (_) { return {}; }
}

initPageShell(() => {
  const root = document.getElementById("org-root");
  if (!root) return;
  const boot = parseBootstrap();

  const loadDirectory = async (auth) => {
    const res = await apiFetch("/api/organizations").catch(() => null);
    const orgs = res?.organizations || [];
    root.innerHTML = `
      <header class="surface-panel org-header-card">
        <div>
          <h1>Open-Source Organizations</h1>
          <p class="muted-note">Collectives, foundations, and development teams maintaining software listings on OpenLib.</p>
        </div>
        <div>
          <button type="button" class="btn btn-primary btn-sm" id="org-dir-create-btn">${iconImg("plus")} Create Organization</button>
        </div>
      </header>
      <section class="surface-panel">
        <div class="entity-list">
          ${orgs.length ? orgs.map((o) => `
            <a href="/org/${escAttr(encodeURIComponent(o.id))}" class="entity-row">
              <div class="entity-row-main">
                ${o.logoURL ? `<img class="rank-app-logo" src="${escUrl(o.logoURL)}" alt="" width="36" height="36">` : iconImg("user")}
                <div class="entity-row-text">
                  <span class="entity-row-title">${escHtml(o.name)}</span>
                  <span class="entity-row-meta">${escHtml(o.description || "Open-source organization")}</span>
                </div>
              </div>
              <span class="badge-pill">${(o.members || []).length} members</span>
            </a>`).join("") : `<p class="muted-note">No organizations created yet.</p>`}
        </div>
      </section>`;

    root.querySelector("#org-dir-create-btn")?.addEventListener("click", () => {
      if (!auth.user) {
        const body = openDialog("Sign in to create an organization", `
          <p class="muted-note" style="margin-bottom:14px">Sign in with your OpenLib account to register an organization profile.</p>
          ${renderSignInButtonsHtml()}
        `);
        bindSignInButtons(body);
        return;
      }
      window.location.href = "/profile";
    });
  };

  const loadSingleOrg = async (orgId, auth) => {
    let org = null;
    try {
      const res = await apiFetch(`/api/organizations/${encodeURIComponent(orgId)}`);
      org = res?.organization || null;
    } catch (_) {}

    if (!org) {
      root.innerHTML = `
        <section class="surface-panel empty-state">
          <h1>Organization not found</h1>
          <p class="muted-note">The requested organization ID could not be found.</p>
          <a href="/org" class="btn btn-primary">Browse Organizations</a>
        </section>`;
      return;
    }

    const appsRes = await apiFetch(`/api/apps?owner=${encodeURIComponent(org.id)}&limit=500`).catch(() => null);
    const orgApps = appsRes?.apps || [];
    const uid = auth.user?.uid || "";
    const isAdmin = auth.authFlags?.isSiteAdmin;
    const isOwner = Boolean(uid && org.ownerId === uid);
    const memberRole = org.members?.find((m) => m.uid === uid)?.role;
    const isMember = Boolean(memberRole);
    const canManage = isOwner || memberRole === "maintainer" || isAdmin;

    root.innerHTML = `
      <header class="surface-panel org-header-card">
        <div class="org-identity">
          ${org.logoURL
            ? `<img class="org-logo" src="${escUrl(org.logoURL)}" alt="" width="72" height="72">`
            : `<div class="org-logo-fallback" aria-hidden="true">${escHtml((org.name || "O").charAt(0).toUpperCase())}</div>`}
          <div class="detail-identity-text">
            <div class="detail-title-row">
              <h1>${escHtml(org.name)}</h1>
              ${org.verified ? `<span class="badge-pill badge-verified">${iconImg("rosette-discount-check")} Verified Org</span>` : ""}
              ${org.ownerType === "corporation" ? `<span class="badge-pill">Corporation: ${escHtml(org.corporationName || "Entity")}</span>` : ""}
            </div>
            ${org.description ? `<p class="muted-note">${escHtml(org.description)}</p>` : ""}
            <div class="profile-follow-row">
              ${org.website ? `<a href="${escUrl(org.website)}" target="_blank" rel="noopener noreferrer" class="mono-caption">${escHtml(org.website)}</a>` : ""}
              <span class="mono-caption">Created ${escHtml(formatShortDate(org.createdAt))}</span>
            </div>
          </div>
        </div>
        ${isMember ? `<button type="button" class="btn btn-primary btn-sm" id="org-submit-app-btn">${iconImg("plus")} Submit Org App</button>` : ""}
      </header>

      <section class="stats-strip">
        <div class="surface-panel stat-tile"><span class="stat-label">Members</span><strong class="stat-value tabular-nums">${(org.members || []).length}</strong></div>
        <div class="surface-panel stat-tile"><span class="stat-label">Catalog Apps</span><strong class="stat-value tabular-nums">${orgApps.length}</strong></div>
      </section>

      ${canManage ? `
        <section class="surface-panel" aria-labelledby="org-edit-heading">
          <h2 id="org-edit-heading" class="section-heading">Organization Settings</h2>
          <form id="org-edit-form" style="display:flex;flex-direction:column;gap:12px">
            <div class="field-row">
              <div class="field-group"><label class="field-label" for="org-edit-name">Name</label><input type="text" id="org-edit-name" class="field-input" value="${escAttr(org.name)}" required></div>
              <div class="field-group"><label class="field-label" for="org-edit-website">Website</label><input type="url" id="org-edit-website" class="field-input" value="${escAttr(org.website || "")}"></div>
            </div>
            <div class="field-group"><label class="field-label" for="org-edit-desc">Description</label><textarea id="org-edit-desc" class="field-textarea" rows="2">${escHtml(org.description || "")}</textarea></div>
            <div><button type="submit" class="btn btn-secondary btn-sm">Update Organization</button></div>
          </form>
        </section>` : ""}

      <section class="surface-panel" aria-labelledby="org-members-heading">
        <h2 id="org-members-heading" class="section-heading">Members (${(org.members || []).length})</h2>
        ${canManage ? `
          <form id="org-add-member-form" class="inline-action-row" style="margin-bottom:12px">
            <input type="email" id="org-add-email" class="field-input" placeholder="member@example.com" required>
            <select id="org-add-role" class="field-select">
              <option value="contributor">Contributor</option>
              <option value="maintainer">Maintainer</option>
            </select>
            <button type="submit" class="btn btn-primary btn-sm">Add Member</button>
          </form>` : ""}
        <div class="entity-list">
          ${(org.members || []).map((m) => `
            <div class="entity-row">
              <a href="/profile/${escAttr(encodeURIComponent(m.uid))}" class="entity-row-main" style="text-decoration:none;color:inherit">
                ${iconImg("user")}
                <span class="entity-row-title">${escHtml(m.displayName || "Member")}</span>
              </a>
              <div style="display:flex;align-items:center;gap:8px">
                <span class="badge-pill">${escHtml(m.role)}</span>
                ${(isOwner || isAdmin) && m.uid !== org.ownerId ? `<button type="button" class="btn btn-ghost btn-sm org-remove-member" data-uid="${escAttr(m.uid)}" aria-label="Remove member">${iconImg("x")}</button>` : ""}
              </div>
            </div>`).join("")}
        </div>
      </section>

      ${(isOwner || isAdmin) ? `
        <section class="surface-panel" aria-labelledby="org-transfer-heading">
          <h2 id="org-transfer-heading" class="section-heading">Ownership Transfer</h2>
          <div class="stack-list">
            <form id="org-transfer-member-form" class="inline-action-row">
              <select id="org-transfer-uid" class="field-select">
                <option value="">Select member to transfer ownership…</option>
                ${(org.members || []).filter((m) => m.uid !== org.ownerId).map((m) => `<option value="${escAttr(m.uid)}">${escHtml(m.displayName)}</option>`).join("")}
              </select>
              <button type="submit" class="btn btn-secondary btn-sm">Transfer to Member</button>
            </form>
            <form id="org-transfer-corp-form" class="inline-action-row">
              <input type="text" id="org-corp-name" class="field-input" placeholder="Legal corporation / foundation name" required>
              <button type="submit" class="btn btn-secondary btn-sm">Assign Corporation</button>
            </form>
          </div>
        </section>` : ""}

      <section class="surface-panel" aria-labelledby="org-apps-heading">
        <h2 id="org-apps-heading" class="section-heading">Apps by ${escHtml(org.name)} (${orgApps.length})</h2>
        <div class="entity-list">
          ${orgApps.length ? orgApps.map((a) => `
            <a href="/app/${escAttr(encodeURIComponent(a.id))}" class="entity-row">
              <div class="entity-row-main">
                ${iconImg("rosette-discount-check")}
                <div class="entity-row-text">
                  <span class="entity-row-title">${escHtml(a.name)}</span>
                  <span class="entity-row-meta">${escHtml(a.category || "Software")} · ${escHtml(a.license || "FOSS")}</span>
                </div>
              </div>
            </a>`).join("") : `<p class="muted-note">No apps published under this organization yet.</p>`}
        </div>
      </section>`;

    root.querySelector("#org-submit-app-btn")?.addEventListener("click", async () => {
      const { openSubmitModal } = await import("/js/features/submit-modal.js");
      openSubmitModal();
    });

    root.querySelector("#org-edit-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await apiFetch(`/api/organizations/${encodeURIComponent(org.id)}`, {
          method: "PATCH",
          body: {
            name: root.querySelector("#org-edit-name").value.trim(),
            website: root.querySelector("#org-edit-website").value.trim(),
            description: root.querySelector("#org-edit-desc").value.trim()
          },
          requireAuth: true
        });
        showToast("Organization updated");
        await loadSingleOrg(orgId, auth);
      } catch (err) { showToast(err.message || "Update failed"); }
    });

    root.querySelector("#org-add-member-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await apiFetch(`/api/organizations/${encodeURIComponent(org.id)}/members`, {
          method: "POST",
          body: {
            email: root.querySelector("#org-add-email").value.trim(),
            role: root.querySelector("#org-add-role").value
          },
          requireAuth: true
        });
        showToast("Member added");
        await loadSingleOrg(orgId, auth);
      } catch (err) { showToast(err.message || "Could not add member"); }
    });

    root.querySelectorAll(".org-remove-member").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ok = await openConfirmDialog("Remove Member", "Remove this user from the organization?", { confirmLabel: "Remove", danger: true });
        if (!ok) return;
        try {
          await apiFetch(`/api/organizations/${encodeURIComponent(org.id)}/members/${encodeURIComponent(btn.dataset.uid)}`, {
            method: "DELETE",
            requireAuth: true
          });
          showToast("Member removed");
          await loadSingleOrg(orgId, auth);
        } catch (err) { showToast(err.message || "Remove failed"); }
      });
    });

    root.querySelector("#org-transfer-member-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const newOwnerUid = root.querySelector("#org-transfer-uid").value;
      if (!newOwnerUid) return;
      try {
        await apiFetch(`/api/organizations/${encodeURIComponent(org.id)}/transfer`, {
          method: "POST",
          body: { newOwnerUid },
          requireAuth: true
        });
        showToast("Ownership transferred");
        await loadSingleOrg(orgId, auth);
      } catch (err) { showToast(err.message || "Transfer failed"); }
    });

    root.querySelector("#org-transfer-corp-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const corporationName = root.querySelector("#org-corp-name").value.trim();
      if (!corporationName) return;
      try {
        await apiFetch(`/api/organizations/${encodeURIComponent(org.id)}/transfer`, {
          method: "POST",
          body: { corporationName },
          requireAuth: true
        });
        showToast("Corporation ownership updated");
        await loadSingleOrg(orgId, auth);
      } catch (err) { showToast(err.message || "Update failed"); }
    });
  };

  onAuthChange((auth) => {
    if (boot.orgId) loadSingleOrg(boot.orgId, auth);
    else loadDirectory(auth);
  });
});
