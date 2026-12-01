import {
  escHtml,
  escAttr,
  escUrl,
  iconImg,
  formatShortDate,
  openDialog,
  openPromptDialog,
  openConfirmDialog,
  showToast
} from "/js/core/utils.js";
import { apiFetch } from "/js/core/auth.js";

function statusLabel(status) {
  if (status === "changes_requested") return "Changes Requested";
  return String(status || "unknown").replace(/^./, (c) => c.toUpperCase());
}

export function renderSubmissionsWorkspace({ submissions = [], activeFilter = "pending", isSiteAdmin = false } = {}) {
  const counts = {
    all: submissions.length,
    pending: submissions.filter((s) => s.status === "pending").length,
    changes_requested: submissions.filter((s) => s.status === "changes_requested").length,
    approved: submissions.filter((s) => s.status === "approved").length,
    rejected: submissions.filter((s) => s.status === "rejected").length
  };
  const visible = activeFilter === "all" ? submissions : submissions.filter((s) => s.status === activeFilter);

  const cards = visible.length
    ? visible.map((sub) => {
      const canAct = sub.status === "pending" || sub.status === "changes_requested";
      const platforms = Array.isArray(sub.platforms) ? sub.platforms : [];
      const features = Array.isArray(sub.features) ? sub.features : [];
      const uid = sub.userId || sub.submittedByUid || "";
      return `
        <article class="sub-review-card" data-sub-id="${escAttr(sub.id)}" data-status="${escAttr(sub.status || "pending")}">
          <div class="section-head-row" style="margin-bottom:0">
            <div class="entity-row-main">
              ${sub.logo
                ? `<img class="rank-app-logo" src="${escUrl(sub.logo)}" alt="" width="40" height="40">`
                : `<span class="rank-app-fallback" aria-hidden="true">${escHtml((sub.name || "?").charAt(0).toUpperCase())}</span>`}
              <div class="entity-row-text">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                  <strong>${escHtml(sub.name || "Untitled Submission")}</strong>
                  <span class="badge-pill status-pill-${escAttr(sub.status || "pending")}">${escHtml(statusLabel(sub.status))}</span>
                </div>
                <span class="entity-row-meta">
                  ${escHtml(sub.category || "Other")}${sub.subcategory ? ` / ${escHtml(sub.subcategory)}` : ""}
                  ${sub.version ? ` · v${escHtml(sub.version)}` : ""}
                  ${sub.license ? ` · ${escHtml(sub.license)}` : ""}
                  · ${escHtml(formatShortDate(sub.createdAt || sub.timestamp))}
                </span>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="mono-caption">By ${escHtml(sub.submittedByName || (uid ? `${uid.slice(0, 10)}…` : "Member"))}</span>
              ${isSiteAdmin && uid ? `<button type="button" class="btn btn-secondary btn-sm sub-lookup-btn" data-uid="${escAttr(uid)}">${iconImg("user")} Lookup</button>` : ""}
            </div>
          </div>

          <div class="sub-card-grid">
            <div class="stack-list">
              <p class="muted-note">${escHtml(sub.description || "No description provided.")}</p>
              ${sub.fullDescription ? `<details><summary class="mono-caption" style="cursor:pointer">Full description</summary><p class="muted-note" style="margin-top:6px">${escHtml(sub.fullDescription)}</p></details>` : ""}
              ${features.length ? `<ul class="feature-list">${features.slice(0, 6).map((f) => `<li>${escHtml(f)}</li>`).join("")}</ul>` : ""}
            </div>
            <div class="stack-list">
              <div style="display:flex;flex-wrap:wrap;gap:6px">
                ${platforms.map((p) => `<span class="badge-pill">${escHtml(p)}</span>`).join("")}
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:6px">
                ${sub.download ? `<a href="${escUrl(sub.download)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">${iconImg("download")} Download ↗</a>` : ""}
                ${sub.source ? `<a href="${escUrl(sub.source)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">${iconImg("code")} Source ↗</a>` : ""}
                ${sub.website ? `<a href="${escUrl(sub.website)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">${iconImg("world")} Website ↗</a>` : ""}
              </div>
              ${sub.alternative ? `<span class="mono-caption">Alternative to: ${escHtml(sub.alternative)}</span>` : ""}
              ${sub.changesComment ? `<span class="mono-caption">Feedback: ${escHtml(sub.changesComment)}</span>` : ""}
              ${sub.rejectReason ? `<span class="mono-caption">Rejection: ${escHtml(sub.rejectReason)}</span>` : ""}
            </div>
          </div>

          <div class="sub-card-actions">
            ${canAct ? `
              <button type="button" class="btn btn-primary btn-sm sub-approve-btn" data-id="${escAttr(sub.id)}">${iconImg("rosette-discount-check")} Approve &amp; Publish</button>
              <button type="button" class="btn btn-secondary btn-sm sub-changes-btn" data-id="${escAttr(sub.id)}">${iconImg("edit")} Request Changes</button>
              <button type="button" class="btn btn-danger btn-sm sub-reject-btn" data-id="${escAttr(sub.id)}">${iconImg("alert-triangle")} Reject</button>
            ` : ""}
            <button type="button" class="btn btn-ghost btn-sm sub-delete-btn" data-id="${escAttr(sub.id)}">${iconImg("x")} Delete</button>
          </div>
        </article>`;
    }).join("")
    : `<p class="muted-note">No ${activeFilter === "all" ? "" : `${escHtml(statusLabel(activeFilter).toLowerCase())} `}submissions found.</p>`;

  return `
    <div class="er-filter-tabs" role="tablist" aria-label="Filter submissions" style="margin-bottom:14px">
      ${[
        ["pending", `Pending (${counts.pending})`],
        ["changes_requested", `Changes Requested (${counts.changes_requested})`],
        ["approved", `Approved (${counts.approved})`],
        ["rejected", `Rejected (${counts.rejected})`],
        ["all", `All (${counts.all})`]
      ].map(([key, label]) => `
        <button type="button" class="chip-btn sub-filter-btn${activeFilter === key ? " active" : ""}" data-filter="${key}" role="tab" aria-selected="${activeFilter === key ? "true" : "false"}">${label}</button>`).join("")}
    </div>
    <div class="stack-list">${cards}</div>`;
}

export async function lookupUserDialog(uid) {
  try {
    const res = await apiFetch(`/api/auth/resolve-uid?uid=${encodeURIComponent(uid)}`, { requireAuth: true });
    const u = res?.userRecord || {};
    openDialog(`Contributor — ${u.displayName || "Profile"}`, `
      <dl class="spec-list">
        <div class="spec-item"><dt>Display Name</dt><dd>${escHtml(u.displayName || "Unknown")}</dd></div>
        <div class="spec-item"><dt>Role</dt><dd class="mono-val">${escHtml(u.role || "user")}</dd></div>
        <div class="spec-item"><dt>Reputation</dt><dd class="tabular-nums">${Number(u.reputation?.score || 0)}</dd></div>
        <div class="spec-item"><dt>Approved Apps</dt><dd class="tabular-nums">${Number(u.approvedAppSubmissions || 0)}</dd></div>
        ${u.email ? `<div class="spec-item"><dt>Email</dt><dd class="mono-val">${escHtml(u.email)}</dd></div>` : ""}
      </dl>
      <div style="margin-top:14px">
        <a href="/profile/${escAttr(encodeURIComponent(res?.resolvedUuid || uid))}" class="btn btn-primary btn-sm">Open Full Profile</a>
      </div>
    `);
  } catch (err) {
    showToast(err.message || "Could not look up user");
  }
}

export function bindSubmissionsHandlers(root, { onChanged } = {}) {
  if (!root || root.dataset.subHandlersBound === "1") return;
  root.dataset.subHandlersBound = "1";

  root.addEventListener("click", async (e) => {
    const lookupBtn = e.target.closest(".sub-lookup-btn");
    if (lookupBtn) {
      await lookupUserDialog(lookupBtn.dataset.uid || "");
      return;
    }

    const approveBtn = e.target.closest(".sub-approve-btn");
    if (approveBtn) {
      approveBtn.disabled = true;
      try {
        await apiFetch(`/api/submissions/${encodeURIComponent(approveBtn.dataset.id)}/approve`, { method: "POST", requireAuth: true });
        showToast("Submission approved & published");
        if (typeof onChanged === "function") await onChanged();
      } catch (err) {
        showToast(err.message || "Approval failed");
        approveBtn.disabled = false;
      }
      return;
    }

    const changesBtn = e.target.closest(".sub-changes-btn");
    if (changesBtn) {
      const comment = await openPromptDialog("Request Changes", "Explain what the submitter should update", { confirmLabel: "Send Request" });
      if (!comment) return;
      changesBtn.disabled = true;
      try {
        await apiFetch(`/api/submissions/${encodeURIComponent(changesBtn.dataset.id)}/request-changes`, {
          method: "POST",
          body: { comment },
          requireAuth: true
        });
        showToast("Changes requested");
        if (typeof onChanged === "function") await onChanged();
      } catch (err) {
        showToast(err.message || "Failed to request changes");
        changesBtn.disabled = false;
      }
      return;
    }

    const rejectBtn = e.target.closest(".sub-reject-btn");
    if (rejectBtn) {
      const reason = await openPromptDialog("Reject Submission", "Reason for rejection", { confirmLabel: "Reject" });
      if (!reason) return;
      rejectBtn.disabled = true;
      try {
        await apiFetch(`/api/submissions/${encodeURIComponent(rejectBtn.dataset.id)}/reject`, {
          method: "POST",
          body: { reason },
          requireAuth: true
        });
        showToast("Submission rejected");
        if (typeof onChanged === "function") await onChanged();
      } catch (err) {
        showToast(err.message || "Rejection failed");
        rejectBtn.disabled = false;
      }
      return;
    }

    const delBtn = e.target.closest(".sub-delete-btn");
    if (delBtn) {
      const ok = await openConfirmDialog("Delete Submission", "Permanently delete this submission?", { confirmLabel: "Delete", danger: true });
      if (!ok) return;
      delBtn.disabled = true;
      try {
        await apiFetch(`/api/submissions/${encodeURIComponent(delBtn.dataset.id)}`, { method: "DELETE", requireAuth: true });
        showToast("Submission deleted");
        if (typeof onChanged === "function") await onChanged();
      } catch (err) {
        showToast(err.message || "Delete failed");
        delBtn.disabled = false;
      }
    }
  });
}
