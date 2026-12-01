import { initPageShell } from "/js/core/bootstrap.js";
import { apiFetch, getAuthState, onAuthChange } from "/js/core/auth.js";
import {
  escHtml,
  escAttr,
  iconImg,
  copyToClipboard,
  showToast
} from "/js/core/utils.js";
import { bindGridInteractions, syncBookmarkButtons } from "/js/features/card-renderer.js";
import { mountReviewsWidget } from "/js/features/reviews-widget.js";
import { mountEditRequests, mountVersionHistory } from "/js/features/app-diff.js";

function parseBootstrap() {
  const el = document.getElementById("ol-app-bootstrap");
  if (!el) return null;
  try {
    return JSON.parse(el.textContent || "{}");
  } catch (_) {
    return null;
  }
}

function initLightbox() {
  const dialog = document.getElementById("lightbox-dialog");
  const img = document.getElementById("lightbox-img");
  const counter = document.getElementById("lightbox-counter");
  const prevBtn = document.getElementById("lightbox-prev");
  const nextBtn = document.getElementById("lightbox-next");
  const closeBtn = document.getElementById("lightbox-close");
  const items = [...document.querySelectorAll(".screenshot-item[data-full]")];
  if (!dialog || !img || !items.length) return;

  const srcs = items.map((el) => el.dataset.full).filter(Boolean);
  let idx = 0;

  const showAt = (nextIdx) => {
    idx = (nextIdx + srcs.length) % srcs.length;
    img.src = srcs[idx];
    if (counter) counter.textContent = `${idx + 1} / ${srcs.length}`;
    if (prevBtn) prevBtn.hidden = srcs.length <= 1;
    if (nextBtn) nextBtn.hidden = srcs.length <= 1;
  };

  items.forEach((btn) => {
    btn.addEventListener("click", () => {
      showAt(Number(btn.dataset.index || 0));
      if (!dialog.open) dialog.showModal();
    });
  });

  prevBtn?.addEventListener("click", () => showAt(idx - 1));
  nextBtn?.addEventListener("click", () => showAt(idx + 1));
  closeBtn?.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  dialog.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") { e.preventDefault(); showAt(idx - 1); }
    if (e.key === "ArrowRight") { e.preventDefault(); showAt(idx + 1); }
  });
}

function initBadgeBuilder({ app, rank, siteUrl }) {
  const section = document.querySelector(".badge-embed-section");
  if (!section) return;
  let metric = "rank";
  let format = "md";

  const update = () => {
    const liveImg = section.querySelector(".badge-live-img");
    const codeEl = document.getElementById("badge-snippet-code");
    const rankParam = metric === "rank" && rank ? `&rank=${rank}` : "";
    const imgUrl = `${siteUrl}/badge/${encodeURIComponent(app.id)}.svg?metric=${metric}${rankParam}`;
    const appUrl = `${siteUrl}/app/${encodeURIComponent(app.id)}`;
    const alt = metric === "rank"
      ? (rank ? `OpenLib: #${rank}` : "OpenLib")
      : metric === "verified"
        ? "OpenLib: Verified FOSS"
        : (Number(app.avgRating || 0) > 0 ? `OpenLib: ${Number(app.avgRating).toFixed(1)} ★` : "OpenLib: Rating");

    if (liveImg) liveImg.src = `/badge/${encodeURIComponent(app.id)}.svg?metric=${metric}${rankParam}`;
    if (codeEl) {
      codeEl.textContent = format === "md"
        ? `[![${alt}](${imgUrl})](${appUrl})`
        : `<a href="${appUrl}"><img src="${imgUrl}" alt="${escAttr(alt)}"></a>`;
    }
  };

  section.querySelectorAll(".badge-metric-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      section.querySelectorAll(".badge-metric-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      metric = btn.dataset.metric || "rank";
      update();
    });
  });

  section.querySelectorAll(".badge-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      section.querySelectorAll(".badge-tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      format = btn.dataset.tab || "md";
      update();
    });
  });

  section.querySelector(".copy-badge-btn")?.addEventListener("click", async () => {
    const code = document.getElementById("badge-snippet-code")?.textContent || "";
    if (await copyToClipboard(code)) showToast("Badge snippet copied");
  });
}

initPageShell(async () => {
  const boot = parseBootstrap();
  const app = boot?.app;
  if (!app?.id) return;

  const subView = boot.subView || "";
  const appId = app.id;
  const rank = boot.rank || null;
  const siteUrl = boot.siteUrl || window.location.origin;

  const refreshAppFromServer = async () => {
    const fresh = await apiFetch(`/api/apps/${encodeURIComponent(appId)}`).catch(() => null);
    if (fresh?.app) Object.assign(app, fresh.app);
  };

  const openSuggestEdit = async (onDone) => {
    const { openEditRequestModal } = await import("/js/features/edit-request-modal.js");
    openEditRequestModal(app, { onSubmitted: onDone });
  };

  if (subView === "reviews") {
    const container = document.getElementById(`reviews-list-full-${appId}`);
    const formMount = document.getElementById("review-form-mount");
    const writeBtn = document.getElementById(`write-review-btn-${appId}`);
    const sortSelect = document.getElementById("reviews-sort-select");
    const ctrl = await mountReviewsWidget({ container, formMount, writeBtn, appId, sortBy: sortSelect?.value || "latest" });
    sortSelect?.addEventListener("change", () => ctrl?.reload(sortSelect.value));
    onAuthChange(() => ctrl?.reload(sortSelect?.value || "latest"));
    return;
  }

  if (subView === "edit-requests") {
    const container = document.getElementById(`er-list-full-${appId}`);
    let currentFilter = "all";
    const ctrl = await mountEditRequests(container, app, { statusFilter: currentFilter, onAppMutated: refreshAppFromServer });
    document.getElementById("suggest-edit-btn")?.addEventListener("click", () => openSuggestEdit(() => ctrl?.reload(currentFilter)));
    document.querySelectorAll(".er-filter-tabs [data-er-status]").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".er-filter-tabs [data-er-status]").forEach((t) => {
          t.classList.remove("active");
          t.setAttribute("aria-selected", "false");
        });
        tab.classList.add("active");
        tab.setAttribute("aria-selected", "true");
        currentFilter = tab.dataset.erStatus || "all";
        ctrl?.reload(currentFilter);
      });
    });
    onAuthChange(() => ctrl?.reload(currentFilter));
    return;
  }

  if (subView === "versions") {
    const container = document.getElementById(`versions-list-full-${appId}`);
    const ctrl = await mountVersionHistory(container, app, { onAppMutated: refreshAppFromServer });
    document.getElementById("suggest-edit-btn")?.addEventListener("click", () => openSuggestEdit(() => ctrl?.reload()));
    onAuthChange(() => ctrl?.reload());
    return;
  }

  // Main /app/:id view hydration
  apiFetch(`/api/apps/${encodeURIComponent(appId)}/views`, { method: "POST" }).catch(() => {});

  document.querySelectorAll(".download-track-link, .open-track-link").forEach((link) => {
    link.addEventListener("click", () => {
      const kind = link.classList.contains("open-track-link") ? "opens" : "downloads";
      apiFetch(`/api/apps/${encodeURIComponent(appId)}/${kind}`, { method: "POST" }).catch(() => {});
    });
  });

  document.querySelectorAll(".copy-cmd-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (await copyToClipboard(btn.dataset.cmd || "")) {
        showToast("Install command copied");
      }
    });
  });

  // Voting & Bookmark state
  const likeBtn = document.getElementById("vote-like-btn");
  const dislikeBtn = document.getElementById("vote-dislike-btn");
  const likeCountEl = document.getElementById("like-count");
  const dislikeCountEl = document.getElementById("dislike-count");
  const bmBtn = document.getElementById("detail-bookmark-btn");
  const bmLabel = document.getElementById("detail-bookmark-label");

  const syncVoteAndBookmark = async () => {
    const { user } = getAuthState();
    if (!user) {
      likeBtn?.setAttribute("aria-pressed", "false");
      dislikeBtn?.setAttribute("aria-pressed", "false");
      bmBtn?.setAttribute("aria-pressed", "false");
      if (bmLabel) bmLabel.textContent = "Save";
      return;
    }
    try {
      const [voteRes, bmRes] = await Promise.all([
        apiFetch(`/api/apps/${encodeURIComponent(appId)}/vote`, { requireAuth: true }).catch(() => null),
        apiFetch(`/api/apps/${encodeURIComponent(appId)}/bookmark`, { requireAuth: true }).catch(() => null)
      ]);
      const v = voteRes?.voteType || voteRes?.vote || null;
      likeBtn?.setAttribute("aria-pressed", String(v === "like"));
      dislikeBtn?.setAttribute("aria-pressed", String(v === "dislike"));
      const saved = Boolean(bmRes?.bookmarked);
      bmBtn?.setAttribute("aria-pressed", String(saved));
      if (bmLabel) bmLabel.textContent = saved ? "Saved" : "Save";
    } catch (_) {}
  };

  const submitVote = async (type) => {
    if (!getAuthState().user) { showToast("Sign in to vote"); return; }
    try {
      const res = await apiFetch(`/api/apps/${encodeURIComponent(appId)}/vote`, {
        method: "POST",
        body: { type },
        requireAuth: true
      });
      if (res.likes !== undefined && likeCountEl) likeCountEl.textContent = String(res.likes);
      if (res.dislikes !== undefined && dislikeCountEl) dislikeCountEl.textContent = String(res.dislikes);
      await syncVoteAndBookmark();
    } catch (err) {
      showToast(err.message || "Could not update vote");
    }
  };
  likeBtn?.addEventListener("click", () => submitVote("like"));
  dislikeBtn?.addEventListener("click", () => submitVote("dislike"));

  bmBtn?.addEventListener("click", async () => {
    if (!getAuthState().user) { showToast("Sign in to save apps"); return; }
    try {
      const res = await apiFetch(`/api/apps/${encodeURIComponent(appId)}/bookmark`, { method: "POST", requireAuth: true });
      const saved = Boolean(res?.bookmarked);
      bmBtn.setAttribute("aria-pressed", String(saved));
      if (bmLabel) bmLabel.textContent = saved ? "Saved" : "Save";
      showToast(saved ? "Saved to library" : "Removed from saved");
    } catch (err) {
      showToast(err.message || "Failed to update bookmark");
    }
  });

  // Share dropdown
  const shareBtn = document.getElementById("share-btn");
  const shareMenu = document.getElementById("share-dropdown");
  shareBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    const nextOpen = shareMenu.hidden;
    shareMenu.hidden = !nextOpen;
    shareBtn.setAttribute("aria-expanded", String(nextOpen));
  });
  document.addEventListener("click", (e) => {
    if (shareMenu && !shareMenu.hidden && !e.target.closest(".share-menu-wrap")) {
      shareMenu.hidden = true;
      shareBtn?.setAttribute("aria-expanded", "false");
    }
  });
  document.getElementById("copy-share-url")?.addEventListener("click", async (e) => {
    if (await copyToClipboard(e.currentTarget.dataset.url || window.location.href)) showToast("Link copied");
    if (shareMenu) shareMenu.hidden = true;
  });
  document.getElementById("copy-share-md")?.addEventListener("click", async () => {
    const md = `[${app.name}](${siteUrl}/app/${encodeURIComponent(appId)})`;
    if (await copyToClipboard(md)) showToast("Markdown link copied");
    if (shareMenu) shareMenu.hidden = true;
  });

  // Report modal trigger
  document.getElementById("detail-report-btn")?.addEventListener("click", async () => {
    const { openReportModal } = await import("/js/features/report-modal.js");
    openReportModal(appId, app.name);
  });

  // Claim ownership
  document.getElementById("claim-ownership-btn")?.addEventListener("click", async (e) => {
    if (!getAuthState().user) { showToast("Sign in to claim ownership"); return; }
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "Submitting…";
    try {
      await apiFetch("/api/ownership-claims", { method: "POST", body: { appId }, requireAuth: true });
      showToast("Ownership claim submitted");
      btn.textContent = "Claim Submitted";
    } catch (err) {
      showToast(err.message || "Failed to submit claim");
      btn.disabled = false;
      btn.innerHTML = `${iconImg("user")} Claim App Ownership`;
    }
  });

  // Creator attribution resolution
  const creatorEl = document.getElementById("creator-attribution");
  const uidAttr = creatorEl?.dataset?.uid;
  if (uidAttr && !creatorEl.dataset.org) {
    apiFetch(`/api/auth/resolve-uid?uid=${encodeURIComponent(uidAttr)}`)
      .then((res) => {
        if (res?.displayName && creatorEl) {
          creatorEl.innerHTML = `Listed by contributor <a href="/profile/${escAttr(encodeURIComponent(uidAttr))}">${escHtml(res.displayName)}</a>`;
        }
      })
      .catch(() => {});
  }

  initLightbox();
  initBadgeBuilder({ app, rank, siteUrl });

  document.querySelectorAll(".app-grid").forEach((grid) => bindGridInteractions(grid));

  const reviewsCtrl = await mountReviewsWidget({
    container: document.getElementById(`reviews-list-${appId}`),
    formMount: document.getElementById("review-form-mount"),
    writeBtn: document.getElementById(`write-review-btn-${appId}`),
    appId,
    limit: 3,
    sortBy: "helpful"
  });

  const erCtrl = await mountEditRequests(document.getElementById(`er-list-${appId}`), app, {
    limit: 3,
    onAppMutated: refreshAppFromServer
  });

  const verCtrl = await mountVersionHistory(document.getElementById(`version-history-${appId}`), app, {
    limit: 3,
    onAppMutated: refreshAppFromServer
  });

  const bindSuggest = (btnId) => {
    document.getElementById(btnId)?.addEventListener("click", () => {
      openSuggestEdit(async () => {
        await erCtrl?.reload();
      });
    });
  };
  bindSuggest("suggest-edit-btn");
  bindSuggest("section-suggest-edit-btn");

  onAuthChange(() => {
    syncVoteAndBookmark();
    syncBookmarkButtons(document, { forceRefresh: true });
    reviewsCtrl?.reload();
    erCtrl?.reload();
    verCtrl?.reload();
  });
});
