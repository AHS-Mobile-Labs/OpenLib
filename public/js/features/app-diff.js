import {
  escHtml,
  escAttr,
  escUrl,
  iconImg,
  copyToClipboard,
  formatShortDate,
  openPromptDialog,
  openConfirmDialog,
  showToast
} from "/js/core/utils.js";
import { apiFetch, getAuthState } from "/js/core/auth.js";

export const FIELD_LABELS = {
  name: "Name",
  description: "Description",
  uses: "Uses",
  alternative: "Alternative To",
  logo: "Logo URL",
  download: "Download URL",
  source: "Source URL",
  category: "Category",
  subcategory: "Subcategory",
  website: "Website",
  docs: "Documentation",
  youtube: "YouTube Video",
  version: "Version",
  license: "License",
  fileSize: "File Size",
  developer: "Developer",
  developerUrl: "Developer URL",
  fullDescription: "Full Description",
  features: "Features",
  tags: "Tags",
  screenshots: "Screenshots",
  installMethods: "Install Methods",
  platforms: "Platforms",
  systemRequirements: "System Requirements",
  comparisonData: "Comparison Table"
};

const IMAGE_FIELDS = new Set(["logo", "screenshots"]);

function looksLikeImageUrl(value) {
  if (typeof value !== "string") return false;
  const u = value.trim();
  if (!/^https?:\/\//i.test(u) && !u.startsWith("/api/media/file/")) return false;
  return /\.(png|jpe?g|webp|gif|svg)(?:[?#].*)?$/i.test(u) || /\/(?:logos?|screenshots?)\//i.test(u);
}

function renderImageDiffValue(val) {
  const urls = (Array.isArray(val) ? val : [val]).filter((u) => typeof u === "string" && u.trim());
  if (!urls.length) return `<span class="comp-na">—</span>`;
  return `<div class="diff-image-list">${urls.map((u) => `
    <div class="diff-image-item">
      <a href="${escUrl(u)}" target="_blank" rel="noopener noreferrer">
        <img class="diff-image-preview" src="${escUrl(u)}" alt="Changed media preview" loading="lazy" referrerpolicy="no-referrer">
      </a>
      <button type="button" class="btn btn-ghost btn-sm diff-image-copy" data-url="${escAttr(u)}">${iconImg("copy")} Copy URL</button>
    </div>`).join("")}</div>`;
}

export function formatFieldValue(val, key) {
  if (val == null || val === "") return `<span class="comp-na">—</span>`;
  if (key === "comparisonData" && val.columns?.length && val.rows?.length) {
    const hdr = val.columns.map((c) => `<th>${escHtml(c)}</th>`).join("");
    const rows = val.rows.map((r) => `<tr><th>${escHtml(r.feature || "")}</th>${(r.values || []).map((cell) => {
      if (cell === true) return `<td class="comp-yes">Yes</td>`;
      if (cell === false) return `<td class="comp-no">No</td>`;
      return `<td>${cell == null ? "—" : escHtml(String(cell))}</td>`;
    }).join("")}</tr>`).join("");
    return `<div class="table-scroll-wrap"><table class="data-table"><thead><tr><th>Feature</th>${hdr}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  if (key === "installMethods" && Array.isArray(val)) {
    if (!val.length) return `<span class="comp-na">—</span>`;
    return val.map((m) => `<div><span class="badge-pill">${escHtml(m.label || "CLI")}</span> <code>${escHtml(m.command || "")}</code></div>`).join("");
  }
  if (Array.isArray(val)) {
    if (!val.length) return `<span class="comp-na">—</span>`;
    if (key === "screenshots" || val.every(looksLikeImageUrl)) return renderImageDiffValue(val);
    return val.map((item) => `<span class="badge-pill">${escHtml(typeof item === "object" ? JSON.stringify(item) : String(item))}</span>`).join(" ");
  }
  if (IMAGE_FIELDS.has(key) || looksLikeImageUrl(val)) return renderImageDiffValue(val);
  if (typeof val === "object") return `<pre class="sysreq-pre">${escHtml(JSON.stringify(val, null, 2))}</pre>`;
  return escHtml(String(val));
}

export function renderDiffTable(changes = {}, originalApp = null, snapshot = null) {
  const keys = Object.keys(changes).filter((k) => k !== "reason");
  if (!keys.length) return `<p class="muted-note">No field changes recorded.</p>`;
  return `
    <div class="table-scroll-wrap">
      <table class="data-table">
        <thead>
          <tr><th scope="col">Field</th><th scope="col">Original</th><th scope="col">Proposed</th></tr>
        </thead>
        <tbody>
          ${keys.map((k) => {
            const prev = snapshot && snapshot[k] !== undefined ? snapshot[k] : originalApp?.[k];
            return `<tr>
              <th scope="row">${escHtml(FIELD_LABELS[k] || k)}</th>
              <td>${formatFieldValue(prev, k)}</td>
              <td>${formatFieldValue(changes[k], k)}</td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>
    </div>`;
}

function bindImageCopyButtons(root) {
  if (!root || root.dataset.imgCopyBound === "1") return;
  root.dataset.imgCopyBound = "1";
  root.addEventListener("click", async (e) => {
    const btn = e.target.closest(".diff-image-copy");
    if (!btn) return;
    if (await copyToClipboard(btn.dataset.url || "")) {
      showToast("Image URL copied");
    }
  });
}

function renderContributorsStrip(appId, requests = [], comments = []) {
  const el = document.getElementById(`er-contributors-${appId}`);
  if (!el) return;
  const map = new Map();
  const track = (person) => {
    if (!person) return;
    const name = String(person.displayName || person.authorName || person.name || "").trim();
    const uid = String(person.uid || person.authorUid || "").trim();
    const photo = person.photoURL || person.authorPhoto || "";
    if (!name && !uid) return;
    const key = uid || name;
    const prev = map.get(key) || { uid, name: name || "Contributor", photo, count: 0 };
    prev.count += 1;
    if (!prev.photo && photo) prev.photo = photo;
    map.set(key, prev);
  };
  requests.forEach((er) => track(er.submitter));
  comments.forEach(track);
  const list = [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  if (!list.length) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  el.hidden = false;
  el.innerHTML = `
    <span class="mono-caption">Contributors (${list.length})</span>
    <div class="er-contributors-avatars">
      ${list.slice(0, 14).map((c) => {
        const inner = c.photo
          ? `<img class="er-contributor-img" src="${escUrl(c.photo)}" alt="${escAttr(c.name)}" referrerpolicy="no-referrer">`
          : escHtml(c.name.charAt(0).toUpperCase());
        const title = `${c.name} (${c.count})`;
        return c.uid
          ? `<a href="/profile/${escAttr(encodeURIComponent(c.uid))}" class="er-contributor-avatar" title="${escAttr(title)}">${inner}</a>`
          : `<span class="er-contributor-avatar" title="${escAttr(title)}">${inner}</span>`;
      }).join("")}
    </div>`;
}

async function renderComments(editRequestId, { canModerate = false, uid = "" } = {}) {
  const box = document.getElementById(`er-comments-${editRequestId}`);
  if (!box) return [];
  try {
    const res = await apiFetch(`/api/edit-requests/${encodeURIComponent(editRequestId)}/comments`);
    const comments = Array.isArray(res?.comments) ? res.comments : (Array.isArray(res) ? res : []);
    if (!comments.length) {
      box.innerHTML = "";
      return [];
    }
    let shown = 3;
    const draw = () => {
      const slice = comments.slice(0, shown);
      const rem = comments.length - slice.length;
      box.innerHTML = slice.map((c) => {
        const isOwn = uid && (c.authorUid === uid || c.author_uid === uid);
        const canDel = canModerate || isOwn;
        return `
          <div class="er-comment" data-comment-id="${escAttr(c.id)}">
            ${c.authorPhoto
              ? `<img class="er-comment-avatar" src="${escUrl(c.authorPhoto)}" alt="" referrerpolicy="no-referrer">`
              : `<div class="er-comment-avatar-fallback" aria-hidden="true">${escHtml((c.authorName || "U").charAt(0).toUpperCase())}</div>`}
            <div class="er-comment-body">
              <span class="er-comment-author">${escHtml(c.authorName || "Member")}</span>
              <span>${escHtml(c.text || "")}</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px">
              <span class="mono-caption">${escHtml(formatShortDate(c.createdAt))}</span>
              ${isOwn ? `<button type="button" class="btn btn-ghost btn-sm er-comment-edit" data-comment-id="${escAttr(c.id)}" data-er-id="${escAttr(editRequestId)}" data-text="${escAttr(c.text || "")}" aria-label="Edit comment">${iconImg("edit")}</button>` : ""}
              ${canDel ? `<button type="button" class="btn btn-ghost btn-sm er-comment-del" data-comment-id="${escAttr(c.id)}" data-er-id="${escAttr(editRequestId)}" aria-label="Delete comment">${iconImg("x")}</button>` : ""}
            </div>
          </div>`;
      }).join("") + (rem > 0 ? `<button type="button" class="btn btn-ghost btn-sm" id="er-more-comments-${escAttr(editRequestId)}">Show ${Math.min(10, rem)} more comments (${rem} remaining)</button>` : "");

      document.getElementById(`er-more-comments-${editRequestId}`)?.addEventListener("click", () => {
        shown = Math.min(comments.length, shown + 10);
        draw();
      });
    };
    draw();
    return comments;
  } catch (_) {
    box.innerHTML = "";
    return [];
  }
}

function renderERCard(er, appId, { canModerate = false, signedIn = false } = {}) {
  const statusCls = `changelog-type-${er.status === "merged" ? "merged" : er.status === "rejected" ? "rejected" : "open"}`;
  const changedFields = Object.keys(er.changes || {}).filter((k) => k !== "reason");
  const sub = er.submitter || {};
  const canReview = canModerate && er.status === "open";
  const snapshot = er.mergeSnapshot || er.originalSnapshot || null;

  return `
    <article class="er-card" data-er-id="${escAttr(er.id)}">
      <div class="changelog-header">
        <div class="changelog-header-left">
          <span class="badge-pill ${statusCls}">${escHtml(er.status || "open")}</span>
          ${er.approvals?.length ? `<span class="badge-pill">${iconImg("rosette-discount-check")} ${er.approvals.length} approval${er.approvals.length > 1 ? "s" : ""}</span>` : ""}
        </div>
        <span class="mono-caption">${escHtml(formatShortDate(er.createdAt))}</span>
      </div>
      <div class="changelog-author">
        ${sub.photoURL
          ? `<img class="changelog-avatar" src="${escUrl(sub.photoURL)}" alt="" referrerpolicy="no-referrer">`
          : `<div class="changelog-avatar-fallback" aria-hidden="true">${escHtml((sub.displayName || "U").charAt(0).toUpperCase())}</div>`}
        <span><strong>${escHtml(sub.displayName || "Contributor")}</strong></span>
      </div>
      ${er.changes?.reason ? `<p class="muted-note">"${escHtml(er.changes.reason)}"</p>` : ""}
      ${changedFields.length ? `
        <div class="changelog-tags">
          ${changedFields.map((f) => `<span class="badge-pill">${escHtml(FIELD_LABELS[f] || f)}</span>`).join("")}
        </div>
        <div>
          <button type="button" class="btn btn-secondary btn-sm er-diff-toggle" data-er-id="${escAttr(er.id)}" aria-expanded="false">
            ${iconImg("edit")} View Changes (${changedFields.length})
          </button>
        </div>
        <div id="er-diff-${escAttr(er.id)}" data-changes="${escAttr(JSON.stringify(er.changes || {}))}" data-snapshot="${escAttr(JSON.stringify(snapshot))}" hidden></div>` : ""}

      <div class="er-comments-section" id="er-comments-${escAttr(er.id)}"></div>

      ${signedIn ? `
        <form class="er-comment-form" data-er-id="${escAttr(er.id)}">
          <label class="sr-only" for="er-comment-input-${escAttr(er.id)}">Add a comment</label>
          <input type="text" id="er-comment-input-${escAttr(er.id)}" class="field-input er-comment-input" placeholder="Add review comment…" maxlength="500" required>
          <button type="submit" class="btn btn-secondary btn-sm">Comment</button>
        </form>` : ""}

      ${canReview ? `
        <div class="er-review-actions">
          <button type="button" class="btn btn-primary btn-sm er-merge-btn" data-er-id="${escAttr(er.id)}">Merge</button>
          <button type="button" class="btn btn-secondary btn-sm er-approve-btn" data-er-id="${escAttr(er.id)}">Approve</button>
          <button type="button" class="btn btn-danger btn-sm er-reject-btn" data-er-id="${escAttr(er.id)}">Reject</button>
        </div>` : ""}
    </article>`;
}

export async function mountEditRequests(container, app, { limit = null, statusFilter = "all", onAppMutated = null } = {}) {
  if (!container || !app?.id) return;
  bindImageCopyButtons(container);

  const load = async (activeStatus = statusFilter) => {
    const { user, userRecord } = getAuthState();
    const canModerate = ["maintainer", "openlib-team", "admin"].includes(userRecord?.role || "user");
    try {
      const res = await apiFetch(`/api/apps/${encodeURIComponent(app.id)}/edit-requests`);
      const all = Array.isArray(res?.editRequests) ? res.editRequests : (Array.isArray(res) ? res : []);
      renderContributorsStrip(app.id, all, []);

      const filtered = activeStatus && activeStatus !== "all"
        ? all.filter((er) => (er.status || "open") === activeStatus)
        : all;

      if (!filtered.length) {
        container.innerHTML = `<p class="muted-note">No ${activeStatus === "all" ? "" : `${escHtml(activeStatus)} `}edit requests yet. Suggest an edit to help keep this listing accurate.</p>`;
        return;
      }

      const visible = limit ? filtered.slice(0, limit) : filtered;
      container.innerHTML = visible.map((er) => renderERCard(er, app.id, { canModerate, signedIn: Boolean(user) })).join("");

      if (limit) {
        const viewAll = document.getElementById(`view-all-er-${app.id}`);
        if (viewAll) viewAll.hidden = all.length <= limit;
      }

      const commentLists = await Promise.all(visible.map((er) => renderComments(er.id, { canModerate, uid: user?.uid || "" })));
      renderContributorsStrip(app.id, all, commentLists.flat());
    } catch (_) {
      container.innerHTML = `<p class="muted-note">Could not load edit requests right now.</p>`;
    }
  };

  if (container.dataset.erBound !== "1") {
    container.dataset.erBound = "1";
    container.addEventListener("submit", async (e) => {
      const form = e.target.closest(".er-comment-form");
      if (!form) return;
      e.preventDefault();
      const erId = form.dataset.erId;
      const input = form.querySelector(".er-comment-input");
      const text = input?.value.trim();
      if (!text) return;
      try {
        await apiFetch(`/api/edit-requests/${encodeURIComponent(erId)}/comments`, {
          method: "POST",
          body: { text },
          requireAuth: true
        });
        input.value = "";
        const { user, userRecord } = getAuthState();
        await renderComments(erId, {
          canModerate: ["maintainer", "openlib-team", "admin"].includes(userRecord?.role || "user"),
          uid: user?.uid || ""
        });
      } catch (err) {
        showToast(err.message || "Failed to post comment");
      }
    });

    container.addEventListener("click", async (e) => {
      const diffBtn = e.target.closest(".er-diff-toggle");
      if (diffBtn) {
        const erId = diffBtn.dataset.erId;
        const panel = document.getElementById(`er-diff-${erId}`);
        if (!panel) return;
        const isHidden = panel.hidden;
        if (isHidden && !panel.innerHTML) {
          const changes = JSON.parse(panel.dataset.changes || "{}");
          const snap = JSON.parse(panel.dataset.snapshot || "null");
          panel.innerHTML = renderDiffTable(changes, app, snap);
        }
        panel.hidden = !isHidden;
        diffBtn.setAttribute("aria-expanded", String(isHidden));
        diffBtn.innerHTML = `${iconImg("edit")} ${isHidden ? "Hide" : "View"} Changes`;
        return;
      }

      const editComment = e.target.closest(".er-comment-edit");
      if (editComment) {
        const nextText = await openPromptDialog("Edit Comment", "Update comment text", {
          initialValue: editComment.dataset.text || "",
          confirmLabel: "Save"
        });
        if (!nextText) return;
        try {
          await apiFetch(`/api/comments/${encodeURIComponent(editComment.dataset.commentId)}`, {
            method: "PATCH",
            body: { text: nextText },
            requireAuth: true
          });
          showToast("Comment updated");
          await load();
        } catch (err) { showToast(err.message || "Could not edit comment"); }
        return;
      }

      const delComment = e.target.closest(".er-comment-del");
      if (delComment) {
        const ok = await openConfirmDialog("Delete Comment", "Remove this comment permanently?", { confirmLabel: "Delete", danger: true });
        if (!ok) return;
        try {
          await apiFetch(`/api/comments/${encodeURIComponent(delComment.dataset.commentId)}`, {
            method: "DELETE",
            requireAuth: true
          });
          showToast("Comment deleted");
          await load();
        } catch (err) { showToast(err.message || "Could not delete comment"); }
        return;
      }

      const mergeBtn = e.target.closest(".er-merge-btn");
      if (mergeBtn) {
        mergeBtn.disabled = true;
        try {
          await apiFetch(`/api/edit-requests/${encodeURIComponent(mergeBtn.dataset.erId)}/merge`, { method: "POST", requireAuth: true });
          showToast("Edit request merged into listing");
          if (typeof onAppMutated === "function") await onAppMutated();
          await load();
        } catch (err) { showToast(err.message || "Merge failed"); }
        mergeBtn.disabled = false;
        return;
      }

      const approveBtn = e.target.closest(".er-approve-btn");
      if (approveBtn) {
        approveBtn.disabled = true;
        try {
          await apiFetch(`/api/edit-requests/${encodeURIComponent(approveBtn.dataset.erId)}/approve`, { method: "POST", requireAuth: true });
          showToast("Approval recorded");
          await load();
        } catch (err) { showToast(err.message || "Approval failed"); }
        approveBtn.disabled = false;
        return;
      }

      const rejectBtn = e.target.closest(".er-reject-btn");
      if (rejectBtn) {
        const reason = await openPromptDialog("Reject Edit Request", "Reason for rejection", { confirmLabel: "Reject" });
        if (!reason) return;
        rejectBtn.disabled = true;
        try {
          await apiFetch(`/api/edit-requests/${encodeURIComponent(rejectBtn.dataset.erId)}/reject`, {
            method: "POST",
            body: { reason },
            requireAuth: true
          });
          showToast("Edit request rejected");
          await load();
        } catch (err) { showToast(err.message || "Rejection failed"); }
        rejectBtn.disabled = false;
      }
    });
  }

  await load(statusFilter);
  return { reload: load };
}

export async function mountVersionHistory(container, app, { limit = null, onAppMutated = null } = {}) {
  if (!container || !app?.id) return;
  bindImageCopyButtons(container);

  const load = async () => {
    const { userRecord } = getAuthState();
    const role = userRecord?.role || "user";
    const isTeamOrAdmin = ["admin", "openlib-team"].includes(role);
    try {
      const res = await apiFetch(`/api/apps/${encodeURIComponent(app.id)}/versions`);
      const versions = Array.isArray(res?.versions) ? res.versions : (Array.isArray(res) ? res : []);
      if (!versions.length) {
        container.innerHTML = `<p class="muted-note">No version snapshots recorded yet.</p>`;
        return;
      }
      if (limit) {
        const viewAll = document.getElementById(`view-all-versions-${app.id}`);
        if (viewAll) viewAll.hidden = versions.length <= limit;
      }
      const list = limit ? versions.slice(0, limit) : versions;
      container.innerHTML = list.map((v) => {
        const changedFields = Object.keys(v.changes || {});
        const typeLabel = v.type === "initial" ? "Initial" : v.type === "restore" ? "Restore" : v.type === "ownership_transfer" ? "Transfer" : "Edit";
        const typeCls = v.type === "restore" ? "changelog-type-restore" : v.type === "initial" ? "changelog-type-merged" : "changelog-type-open";
        const canRestore = isTeamOrAdmin && v.fullSnapshot && Object.keys(v.fullSnapshot).length > 0;
        return `
          <article class="changelog-card" data-version-id="${escAttr(v.id)}">
            <div class="changelog-header">
              <div class="changelog-header-left">
                ${v.versionNumber != null ? `<span class="rank-pill">#${v.versionNumber}</span>` : ""}
                <span class="badge-pill ${typeCls}">${escHtml(typeLabel)}</span>
                ${v.editRequestId ? `<a href="/app/${escAttr(encodeURIComponent(app.id))}/edit-requests" class="badge-pill">${iconImg("link")} ER</a>` : ""}
              </div>
              <span class="mono-caption">${escHtml(formatShortDate(v.createdAt))}</span>
            </div>
            <p>${escHtml(v.commitMessage || "Catalog update")}</p>
            <div class="changelog-author">
              ${v.authorPhoto
                ? `<img class="changelog-avatar" src="${escUrl(v.authorPhoto)}" alt="" referrerpolicy="no-referrer">`
                : `<div class="changelog-avatar-fallback" aria-hidden="true">${escHtml((v.authorName || "U").charAt(0).toUpperCase())}</div>`}
              <span class="muted-note">${escHtml(v.authorName || "OpenLib Maintainer")}</span>
            </div>
            ${changedFields.length ? `
              <div class="changelog-tags">
                ${changedFields.map((f) => `<span class="badge-pill">${escHtml(FIELD_LABELS[f] || f)}</span>`).join("")}
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="button" class="btn btn-secondary btn-sm version-diff-toggle" data-version-id="${escAttr(v.id)}" aria-expanded="false">${iconImg("edit")} View Changes (${changedFields.length})</button>
                ${canRestore ? `<button type="button" class="btn btn-secondary btn-sm version-restore-btn" data-version-id="${escAttr(v.id)}">${iconImg("arrow-left")} Restore Snapshot</button>` : ""}
              </div>
              <div id="ver-diff-${escAttr(v.id)}" data-changes="${escAttr(JSON.stringify(v.changes || {}))}" hidden></div>`
              : (canRestore ? `<div><button type="button" class="btn btn-secondary btn-sm version-restore-btn" data-version-id="${escAttr(v.id)}">${iconImg("arrow-left")} Restore Snapshot</button></div>` : "")}
          </article>`;
      }).join("");
    } catch (_) {
      container.innerHTML = `<p class="muted-note">Could not load version history.</p>`;
    }
  };

  if (container.dataset.verBound !== "1") {
    container.dataset.verBound = "1";
    container.addEventListener("click", async (e) => {
      const diffBtn = e.target.closest(".version-diff-toggle");
      if (diffBtn) {
        const vId = diffBtn.dataset.versionId;
        const panel = document.getElementById(`ver-diff-${vId}`);
        if (!panel) return;
        const isHidden = panel.hidden;
        if (isHidden && !panel.innerHTML) {
          const rawChanges = JSON.parse(panel.dataset.changes || "{}");
          const normalized = {};
          const snap = {};
          Object.entries(rawChanges).forEach(([k, val]) => {
            normalized[k] = val && typeof val === "object" && "new" in val ? val.new : val;
            if (val && typeof val === "object" && "old" in val) snap[k] = val.old;
          });
          panel.innerHTML = renderDiffTable(normalized, null, snap);
        }
        panel.hidden = !isHidden;
        diffBtn.setAttribute("aria-expanded", String(isHidden));
        diffBtn.innerHTML = `${iconImg("edit")} ${isHidden ? "Hide" : "View"} Changes`;
        return;
      }

      const restoreBtn = e.target.closest(".version-restore-btn");
      if (restoreBtn) {
        const ok = await openConfirmDialog(
          "Restore Version Snapshot",
          "Restore the listing to this historical snapshot? Current state will be preserved as a prior version entry.",
          { confirmLabel: "Restore Version", danger: true }
        );
        if (!ok) return;
        restoreBtn.disabled = true;
        try {
          await apiFetch(`/api/apps/${encodeURIComponent(app.id)}/versions/${encodeURIComponent(restoreBtn.dataset.versionId)}/restore`, {
            method: "POST",
            requireAuth: true
          });
          showToast("App restored to selected version");
          if (typeof onAppMutated === "function") await onAppMutated();
          await load();
        } catch (err) {
          showToast(err.message || "Restore failed");
          restoreBtn.disabled = false;
        }
      }
    });
  }

  await load();
  return { reload: load };
}
