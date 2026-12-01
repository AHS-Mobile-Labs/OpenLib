import { initPageShell } from "/js/core/bootstrap.js";
import { apiFetch, onAuthChange, handleGoogleSignIn } from "/js/core/auth.js";
import { iconImg } from "/js/core/utils.js";
import { renderSubmissionsWorkspace, bindSubmissionsHandlers } from "/js/features/submissions-panel.js";

initPageShell(() => {
  const root = document.getElementById("verify-root");
  if (!root) return;
  let activeFilter = "pending";
  let submissions = [];

  const draw = (isSiteAdmin) => {
    const counts = {
      pending: submissions.filter((s) => s.status === "pending").length,
      changes: submissions.filter((s) => s.status === "changes_requested").length,
      approved: submissions.filter((s) => s.status === "approved").length,
      rejected: submissions.filter((s) => s.status === "rejected").length
    };

    root.innerHTML = `
      <header class="surface-panel">
        <h1>${iconImg("shield-check")} Verify App Submissions</h1>
        <p class="muted-note">Review, approve, request changes, or reject community app submissions.</p>
      </header>
      <section class="stats-strip" aria-label="Submission counts">
        <div class="surface-panel stat-tile${counts.pending ? " is-attention" : ""}"><span class="stat-label">Pending</span><strong class="stat-value tabular-nums">${counts.pending}</strong></div>
        <div class="surface-panel stat-tile"><span class="stat-label">Changes Requested</span><strong class="stat-value tabular-nums">${counts.changes}</strong></div>
        <div class="surface-panel stat-tile"><span class="stat-label">Approved</span><strong class="stat-value tabular-nums">${counts.approved}</strong></div>
        <div class="surface-panel stat-tile"><span class="stat-label">Rejected</span><strong class="stat-value tabular-nums">${counts.rejected}</strong></div>
      </section>
      <section class="surface-panel" id="verify-workspace">
        ${renderSubmissionsWorkspace({ submissions, activeFilter, isSiteAdmin })}
      </section>`;

    const ws = document.getElementById("verify-workspace");
    ws?.querySelectorAll(".sub-filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeFilter = btn.dataset.filter || "pending";
        draw(isSiteAdmin);
      });
    });
    bindSubmissionsHandlers(ws, { onChanged: () => load(lastAuth) });
  };

  let lastAuth = null;
  const load = async (auth) => {
    lastAuth = auth;
    if (!auth?.authReady) return;
    if (!auth.user) {
      root.innerHTML = `
        <section class="surface-panel empty-state">
          <h1>Sign in required</h1>
          <p class="muted-note">Maintainer, OpenLib Team, or Admin access is required to verify submissions.</p>
          <button type="button" class="btn btn-primary" id="verify-signin-btn">Sign in with Google</button>
        </section>`;
      root.querySelector("#verify-signin-btn")?.addEventListener("click", handleGoogleSignIn);
      return;
    }

    try {
      const check = await apiFetch("/api/auth/admin/check", { requireAuth: true });
      if (!check?.authorized) throw new Error("Unauthorized");
      const res = await apiFetch("/api/submissions", { requireAuth: true });
      submissions = Array.isArray(res?.submissions) ? res.submissions : [];
      draw(Boolean(check.isSiteAdmin));
    } catch (_) {
      root.innerHTML = `
        <section class="surface-panel empty-state">
          <h1>Access Denied</h1>
          <p class="muted-note">Maintainer authorization is required for submission verification.</p>
          <a href="/" class="btn btn-secondary">Back to library</a>
        </section>`;
    }
  };

  onAuthChange((auth) => { load(auth); });
});
