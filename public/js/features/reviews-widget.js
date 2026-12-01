import {
  escHtml,
  escAttr,
  escUrl,
  iconImg,
  formatShortDate,
  openPromptDialog,
  openConfirmDialog,
  showToast
} from "/js/core/utils.js";
import { apiFetch, getAuthState, handleGoogleSignIn } from "/js/core/auth.js";

function renderStarsText(rating) {
  const n = Math.max(1, Math.min(5, Math.round(Number(rating || 5))));
  return `${"★".repeat(n)}${"☆".repeat(5 - n)}`;
}

function renderReviewCard(r, { currentUid = "", canModerate = false } = {}) {
  const isMine = Boolean(currentUid && (r.authorUid === currentUid || r.author_uid === currentUid));
  const helpfulPressed = r._userVote === "helpful" ? "true" : "false";
  const unhelpfulPressed = r._userVote === "unhelpful" ? "true" : "false";
  return `
    <article class="review-card" data-review-id="${escAttr(r.id)}">
      <div class="review-card-header">
        <div class="review-author">
          ${r.authorPhoto
            ? `<img class="review-avatar" src="${escUrl(r.authorPhoto)}" alt="" referrerpolicy="no-referrer">`
            : `<div class="review-avatar-fallback" aria-hidden="true">${escHtml((r.authorName || "U").charAt(0).toUpperCase())}</div>`}
          <strong>${escHtml(r.authorName || "OpenLib User")}</strong>
          <span class="mono-caption">${escHtml(formatShortDate(r.createdAt))}</span>
        </div>
        <span class="review-stars" aria-label="${Number(r.rating || 5)} out of 5 stars">${renderStarsText(r.rating)}</span>
      </div>
      ${r.title ? `<h3>${escHtml(r.title)}</h3>` : ""}
      <p>${escHtml(r.text || "")}</p>
      <div class="review-actions">
        <button type="button" class="btn btn-secondary btn-sm review-vote-btn" data-review-id="${escAttr(r.id)}" data-vote-type="helpful" aria-pressed="${helpfulPressed}">
          ${iconImg("thumb-up")} Helpful (${Number(r.helpful || 0)})
        </button>
        <button type="button" class="btn btn-secondary btn-sm review-vote-btn" data-review-id="${escAttr(r.id)}" data-vote-type="unhelpful" aria-pressed="${unhelpfulPressed}">
          ${iconImg("thumb-down")} Not Helpful (${Number(r.unhelpful || 0)})
        </button>
        ${isMine ? `
          <button type="button" class="btn btn-ghost btn-sm review-edit-btn" data-review-id="${escAttr(r.id)}" data-rating="${Number(r.rating || 5)}" data-title="${escAttr(r.title || "")}" data-text="${escAttr(r.text || "")}">
            ${iconImg("edit")} Edit
          </button>
          <button type="button" class="btn btn-ghost btn-sm review-delete-btn" data-review-id="${escAttr(r.id)}">
            ${iconImg("x")} Delete
          </button>` : ""}
        ${canModerate ? `
          <button type="button" class="btn btn-danger btn-sm review-moderate-btn" data-review-id="${escAttr(r.id)}">
            ${iconImg("alert-triangle")} Remove
          </button>` : ""}
      </div>
    </article>`;
}

export async function mountReviewsWidget({ container, formMount, writeBtn, appId, limit = null, sortBy = "helpful" }) {
  if (!container || !appId) return;
  let currentSort = sortBy;
  let editingReviewId = null;

  const openOrCloseForm = (initial = null) => {
    if (!formMount) return;
    const { user } = getAuthState();
    if (!user) {
      formMount.innerHTML = `
        <div class="surface-panel" style="margin-bottom:14px">
          <p class="muted-note" style="margin-bottom:10px">Sign in with Google to leave a community review.</p>
          <button type="button" class="btn btn-primary btn-sm" id="review-signin-cta">Sign in with Google</button>
        </div>`;
      formMount.querySelector("#review-signin-cta")?.addEventListener("click", handleGoogleSignIn);
      return;
    }

    editingReviewId = initial?.id || null;
    let rating = Number(initial?.rating || 5);
    formMount.innerHTML = `
      <form id="review-form-${escAttr(appId)}" class="surface-panel" style="margin-bottom:16px;display:flex;flex-direction:column;gap:12px">
        <div class="section-head-row" style="margin-bottom:0">
          <strong>${editingReviewId ? "Edit Your Review" : "Write a Review"}</strong>
          <div class="review-star-picker" role="group" aria-label="Select rating">
            ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="review-star-btn${n <= rating ? " selected" : ""}" data-star="${n}" aria-label="${n} stars">★</button>`).join("")}
          </div>
        </div>
        <div class="field-group">
          <label class="field-label" for="review-title-${escAttr(appId)}">Headline</label>
          <input type="text" id="review-title-${escAttr(appId)}" class="field-input" maxlength="120" value="${escAttr(initial?.title || "")}" placeholder="Short summary (optional)">
        </div>
        <div class="field-group">
          <label class="field-label" for="review-text-${escAttr(appId)}">Review <span class="field-required">*</span></label>
          <textarea id="review-text-${escAttr(appId)}" class="field-textarea" rows="3" maxlength="2000" required placeholder="What works well, privacy tradeoffs, stability…">${escHtml(initial?.text || "")}</textarea>
        </div>
        <p class="form-msg" id="review-form-msg" hidden></p>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn btn-secondary btn-sm" id="review-cancel-${escAttr(appId)}">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">${editingReviewId ? "Save Changes" : "Submit Review"}</button>
        </div>
      </form>`;

    const form = formMount.querySelector("form");
    const starBtns = [...form.querySelectorAll(".review-star-btn")];
    const paintStars = (val) => {
      starBtns.forEach((b, i) => b.classList.toggle("selected", i < val));
    };
    starBtns.forEach((b) => {
      b.addEventListener("click", () => {
        rating = Number(b.dataset.star || 5);
        paintStars(rating);
      });
    });

    form.querySelector(`#review-cancel-${CSS.escape(appId)}`)?.addEventListener("click", () => {
      formMount.innerHTML = "";
      editingReviewId = null;
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = form.querySelector(`#review-title-${CSS.escape(appId)}`)?.value.trim() || "";
      const text = form.querySelector(`#review-text-${CSS.escape(appId)}`)?.value.trim() || "";
      const msg = form.querySelector("#review-form-msg");
      if (!text) {
        if (msg) {
          msg.hidden = false;
          msg.className = "form-msg error";
          msg.textContent = "Please write your review text.";
        }
        return;
      }
      const btn = form.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        if (editingReviewId) {
          await apiFetch(`/api/reviews/${encodeURIComponent(editingReviewId)}`, {
            method: "PATCH",
            body: { rating, title, text },
            requireAuth: true
          });
          showToast("Review updated");
        } else {
          await apiFetch(`/api/apps/${encodeURIComponent(appId)}/reviews`, {
            method: "POST",
            body: { rating, title, text },
            requireAuth: true
          });
          showToast("Review published");
        }
        formMount.innerHTML = "";
        editingReviewId = null;
        await load();
      } catch (err) {
        if (msg) {
          msg.hidden = false;
          msg.className = "form-msg error";
          msg.textContent = err.message || "Failed to save review.";
        }
        btn.disabled = false;
      }
    });
  };

  const load = async (nextSort = currentSort) => {
    currentSort = nextSort;
    const { user, userRecord } = getAuthState();
    const canModerate = ["maintainer", "openlib-team", "admin"].includes(userRecord?.role || "user");
    try {
      const [listRes, mineRes] = await Promise.all([
        apiFetch(`/api/apps/${encodeURIComponent(appId)}/reviews?sortBy=${encodeURIComponent(currentSort)}`),
        user ? apiFetch(`/api/apps/${encodeURIComponent(appId)}/reviews/mine`, { requireAuth: true }).catch(() => null) : Promise.resolve(null)
      ]);
      const reviews = Array.isArray(listRes?.reviews) ? listRes.reviews : (Array.isArray(listRes) ? listRes : []);
      const existingMine = mineRes?.review || null;
      if (writeBtn) {
        if (existingMine) {
          writeBtn.innerHTML = `${iconImg("edit")} Edit Your Review`;
          writeBtn.dataset.mode = "edit";
        } else {
          writeBtn.innerHTML = `${iconImg("edit")} Write a Review`;
          writeBtn.dataset.mode = "create";
        }
        writeBtn.onclick = () => openOrCloseForm(existingMine || null);
      }

      if (limit) {
        const viewAll = document.getElementById(`view-all-reviews-${appId}`);
        if (viewAll) viewAll.hidden = reviews.length <= limit;
      }

      if (!reviews.length) {
        container.innerHTML = `<p class="muted-note">No reviews yet. Be the first to review this software.</p>`;
        return;
      }

      const visible = limit ? reviews.slice(0, limit) : reviews;
      if (user) {
        await Promise.all(visible.map(async (r) => {
          const v = await apiFetch(`/api/reviews/${encodeURIComponent(r.id)}/vote`, { requireAuth: true }).catch(() => null);
          r._userVote = v?.voteType || v?.type || null;
        }));
      }

      container.innerHTML = visible.map((r) => renderReviewCard(r, { currentUid: user?.uid || "", canModerate })).join("");
    } catch (_) {
      container.innerHTML = `<p class="muted-note">Could not load community reviews.</p>`;
    }
  };

  if (container.dataset.reviewsBound !== "1") {
    container.dataset.reviewsBound = "1";
    container.addEventListener("click", async (e) => {
      const voteBtn = e.target.closest(".review-vote-btn");
      if (voteBtn) {
        if (!getAuthState().user) { showToast("Sign in to rate reviews"); return; }
        voteBtn.disabled = true;
        try {
          await apiFetch(`/api/reviews/${encodeURIComponent(voteBtn.dataset.reviewId)}/vote`, {
            method: "POST",
            body: { type: voteBtn.dataset.voteType },
            requireAuth: true
          });
          await load();
        } catch (err) { showToast(err.message || "Could not record vote"); }
        voteBtn.disabled = false;
        return;
      }

      const editBtn = e.target.closest(".review-edit-btn");
      if (editBtn) {
        openOrCloseForm({
          id: editBtn.dataset.reviewId,
          rating: Number(editBtn.dataset.rating || 5),
          title: editBtn.dataset.title || "",
          text: editBtn.dataset.text || ""
        });
        formMount?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        return;
      }

      const delBtn = e.target.closest(".review-delete-btn");
      if (delBtn) {
        const ok = await openConfirmDialog("Delete Review", "Delete your review permanently?", { confirmLabel: "Delete", danger: true });
        if (!ok) return;
        delBtn.disabled = true;
        try {
          await apiFetch(`/api/reviews/${encodeURIComponent(delBtn.dataset.reviewId)}`, { method: "DELETE", requireAuth: true });
          showToast("Review deleted");
          await load();
        } catch (err) {
          showToast(err.message || "Could not delete review");
          delBtn.disabled = false;
        }
        return;
      }

      const modBtn = e.target.closest(".review-moderate-btn");
      if (modBtn) {
        const reason = await openPromptDialog("Remove Review", "Moderation reason", { confirmLabel: "Remove Review" });
        if (!reason) return;
        modBtn.disabled = true;
        try {
          await apiFetch(`/api/reviews/${encodeURIComponent(modBtn.dataset.reviewId)}/moderate`, {
            method: "POST",
            body: { reason },
            requireAuth: true
          });
          showToast("Review removed by moderator");
          await load();
        } catch (err) {
          showToast(err.message || "Moderation failed");
          modBtn.disabled = false;
        }
      }
    });
  }

  await load(currentSort);
  return { reload: load };
}
