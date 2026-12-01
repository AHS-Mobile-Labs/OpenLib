import { initPageShell } from "/js/core/bootstrap.js";
import { apiFetch, getAuthState, onAuthChange, handleGoogleSignIn } from "/js/core/auth.js";
import { escHtml, escAttr, iconImg, formatShortDate, showToast } from "/js/core/utils.js";

const ROLE_ORDER = ["user", "contributor", "maintainer", "openlib-team", "admin"];

function roleDisplay(role) {
  return {
    user: "User",
    contributor: "Contributor",
    maintainer: "Maintainer",
    "openlib-team": "OpenLib Team",
    admin: "Admin"
  }[role] || "User";
}

initPageShell(() => {
  const panel = document.getElementById("roles-account-panel");
  if (!panel) return;

  const paintLadder = (role) => {
    const curIdx = Math.max(0, ROLE_ORDER.indexOf(role || "user"));
    document.querySelectorAll(".role-tier-card[data-role-tier]").forEach((card) => {
      const tier = card.dataset.roleTier;
      const idx = ROLE_ORDER.indexOf(tier);
      card.classList.toggle("is-current", idx === curIdx);
      card.classList.toggle("is-unlocked", idx >= 0 && idx < curIdx);
    });
  };

  const renderPanel = async ({ user, userRecord }) => {
    if (!user) {
      paintLadder("user");
      panel.innerHTML = `
        <div class="roles-account-placeholder">
          <h2>Your Role Progress</h2>
          <p class="muted-note">Sign in to inspect your current tier, reputation, and submit a Maintainer or OpenLib Team application.</p>
          <button type="button" class="btn btn-primary" id="roles-signin-btn">${iconImg("user")} Sign in with Google</button>
        </div>`;
      panel.querySelector("#roles-signin-btn")?.addEventListener("click", handleGoogleSignIn);
      return;
    }

    const role = userRecord?.role || "user";
    const rep = Number(userRecord?.reputation || 0);
    const verified = Boolean(userRecord?.verified);
    paintLadder(role);

    let appsHtml = `<p class="muted-note">Loading your applications…</p>`;
    let hasPending = false;
    try {
      const res = await apiFetch("/api/role-applications", { requireAuth: true });
      const list = Array.isArray(res?.applications) ? res.applications : [];
      hasPending = list.some((a) => a.status === "pending");
      appsHtml = list.length
        ? `<div class="stack-list">${list.map((a) => `
            <div class="changelog-card">
              <div class="changelog-header">
                <strong>${escHtml(roleDisplay(a.targetRole || a.target_role))}</strong>
                <span class="badge-pill">${escHtml(a.status || "pending")}</span>
              </div>
              ${a.message ? `<p class="muted-note">${escHtml(a.message)}</p>` : ""}
              <span class="mono-caption">Submitted ${escHtml(formatShortDate(a.createdAt || a.created_at))}</span>
            </div>`).join("")}</div>`
        : `<p class="muted-note">No role applications submitted yet.</p>`;
    } catch (_) {
      appsHtml = `<p class="muted-note">Could not load applications.</p>`;
    }

    const canApplyMaintainer = ROLE_ORDER.indexOf(role) < ROLE_ORDER.indexOf("maintainer");
    const canApplyTeam = ROLE_ORDER.indexOf(role) < ROLE_ORDER.indexOf("openlib-team");
    const canApply = (canApplyMaintainer || canApplyTeam) && !hasPending;

    panel.innerHTML = `
      <div class="roles-account-grid">
        <div class="section-head-row" style="margin-bottom:0">
          <div>
            <h2>${escHtml(user.displayName || "Signed-in Member")}</h2>
            <p class="muted-note">Current role: <strong>${escHtml(roleDisplay(role))}</strong> · Reputation: <strong class="tabular-nums">${rep}</strong>${verified ? " · Verified account" : ""}</p>
          </div>
          <a href="/profile" class="btn btn-secondary btn-sm">View Profile</a>
        </div>

        ${canApply ? `
          <form id="role-application-form" style="display:flex;flex-direction:column;gap:12px;padding-top:12px;border-top:1px solid var(--border-subtle)">
            <h3>Apply for a Trusted Role</h3>
            <div class="field-row">
              <div class="field-group">
                <label class="field-label" for="role-target-select">Target Role</label>
                <select id="role-target-select" class="field-select">
                  ${canApplyMaintainer ? `<option value="maintainer">Maintainer</option>` : ""}
                  ${canApplyTeam ? `<option value="openlib-team">OpenLib Team</option>` : ""}
                </select>
              </div>
              <div class="field-group">
                <label class="field-label" for="role-app-message">Motivation &amp; Experience</label>
                <input type="text" id="role-app-message" class="field-input" maxlength="500" placeholder="Share open-source or moderation background…">
              </div>
            </div>
            <div>
              <button type="submit" class="btn btn-primary btn-sm">Submit Role Application</button>
            </div>
          </form>`
        : hasPending ? `<p class="badge-pill">You already have a pending role application under review.</p>` : ""}

        <div style="padding-top:12px;border-top:1px solid var(--border-subtle)">
          <h3 class="detail-subheading">Application History</h3>
          ${appsHtml}
        </div>
      </div>`;

    panel.querySelector("#role-application-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const targetRole = panel.querySelector("#role-target-select")?.value;
      const message = panel.querySelector("#role-app-message")?.value.trim() || "";
      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        await apiFetch("/api/role-applications", {
          method: "POST",
          body: { targetRole, message },
          requireAuth: true
        });
        showToast("Role application submitted");
        await renderPanel(getAuthState());
      } catch (err) {
        showToast(err.message || "Application failed");
        btn.disabled = false;
      }
    });
  };

  onAuthChange((state) => {
    renderPanel(state);
  });
});
