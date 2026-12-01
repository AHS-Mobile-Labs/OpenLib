import { escHtml, escAttr, escUrl, slugify, truncate, showToast } from "/js/core/utils.js";
import { apiFetch, getAuthState } from "/js/core/auth.js";

const PLATFORM_ICONS = {
  Linux: "/assets/Icons8/os%20icons/icons8-linux-100.png",
  Windows: "/assets/Icons8/os%20icons/icons8-windows-10-100.png",
  macOS: "/assets/Icons8/os%20icons/icons8-mac-logo-100.png",
  Android: "/assets/Icons8/os%20icons/icons8-android-os-100.png",
  iOS: "/assets/Icons8/util/white-theme/icons8-apple-100.png",
  Web: "/assets/Icons8/os%20icons/icons8-web-100.png"
};

function iconImg(file, cls = "ui-icon") {
  return `<img class="${escAttr(cls)}" src="/assets/tabler-icons-3.44.0/icons/outline/${escAttr(file)}.svg" alt="" width="16" height="16" aria-hidden="true">`;
}

function isWebOnly(platforms) {
  return Array.isArray(platforms) && platforms.length === 1 && platforms[0] === "Web";
}

function getPrimaryUrl(app) {
  if (isWebOnly(app.platforms)) {
    return app.website || app.source || app.download || "#";
  }
  return app.download || app.website || "#";
}

function safeExternalUrl(url) {
  const raw = String(url || "").trim();
  if (!raw || raw === "#") return "";
  return /^https?:\/\//i.test(raw) ? raw : "";
}

function splitAlternatives(value) {
  return String(value || "")
    .split(/[,，\n;]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 2);
}

export function renderAppCard(app, { rank = null, priority = false } = {}) {
  const id = String(app.id || "");
  const name = String(app.name || "Untitled");
  const initial = name.charAt(0).toUpperCase() || "?";
  const category = String(app.category || "");
  const subcategory = String(app.subcategory || "General");
  const categoryText = category ? `${category} / ${subcategory}` : "";
  const altTargets = splitAlternatives(app.alternative);
  const platforms = Array.isArray(app.platforms) ? app.platforms : [];
  const webOnly = isWebOnly(platforms);
  const primaryUrl = safeExternalUrl(getPrimaryUrl(app));
  const sourceUrl = safeExternalUrl(app.source);
  const score = Number(app.likes || 0) - Number(app.dislikes || 0);
  const views = Number(app.views || 0);
  const downloadsOrOpens = webOnly ? Number(app.opens || 0) : Number(app.downloads || 0);
  const avgRating = Number(app.avgRating || 0);
  const logoUrl = String(app.logo || "").trim();
  const loadingAttr = priority ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';

  const logoHtml = logoUrl
    ? `<img class="app-logo" src="${escUrl(logoUrl)}" alt="${escAttr(name)} logo" width="44" height="44" ${loadingAttr} decoding="async" data-fallback-char="${escAttr(initial)}">`
    : `<div class="app-logo-fallback" aria-hidden="true">${escHtml(initial)}</div>`;

  const altHtml = altTargets.length
    ? `<div class="app-alt-line">Alternative to ${altTargets.map((t) => `<a href="/alternatives/${escAttr(slugify(t))}">${escHtml(t)}</a>`).join(", ")}</div>`
    : "";

  const metaPills = [
    app.openSourceVerified ? `<span class="badge-pill badge-verified">${iconImg("rosette-discount-check")} Verified FOSS</span>` : "",
    app.version ? `<span class="badge-pill">${escHtml(app.version)}</span>` : "",
    app.license ? `<span class="badge-pill">${escHtml(app.license)}</span>` : ""
  ].filter(Boolean).join("");

  const platformHtml = platforms.slice(0, 5).map((p) => {
    const iconSrc = PLATFORM_ICONS[p];
    const img = iconSrc
      ? `<img class="ui-icon platform-icon" src="${iconSrc}" alt="" width="14" height="14" aria-hidden="true">`
      : "";
    return `<span class="badge-pill">${img} ${escHtml(p)}</span>`;
  }).join("");

  const primaryAction = primaryUrl
    ? `<a href="${escUrl(primaryUrl)}" class="btn btn-primary ${webOnly ? "open-track-link" : "download-track-link"}" target="_blank" rel="noopener" data-app-id="${escAttr(id)}" data-app-name="${escAttr(name)}">${iconImg(webOnly ? "world" : "download")} ${webOnly ? "Open App" : "Download"}</a>`
    : `<a href="/app/${escAttr(encodeURIComponent(id))}" class="btn btn-primary">View Details</a>`;

  const sourceAction = sourceUrl
    ? `<a href="${escUrl(sourceUrl)}" class="btn btn-secondary" target="_blank" rel="noopener">${iconImg("code")} Source</a>`
    : "";

  return `
    <article class="app-card" data-id="${escAttr(id)}" role="listitem">
      <div class="app-card-head">
        ${logoHtml}
        <div class="app-head-meta">
          <div class="app-title-row">
            ${rank ? `<span class="rank-pill" title="Community rank">#${rank}</span>` : ""}
            <a class="app-name" href="/app/${escAttr(encodeURIComponent(id))}">${escHtml(name)}</a>
          </div>
          ${category ? `<a class="app-category-link" href="/category/${escAttr(slugify(category))}">${escHtml(categoryText)}</a>` : ""}
        </div>
        <button type="button" class="btn-icon card-bookmark-btn" data-app-id="${escAttr(id)}" title="Save app" aria-label="Bookmark ${escAttr(name)}">${iconImg("bookmark")}</button>
      </div>
      <p class="app-description">${escHtml(truncate(app.description || app.uses || "", 150))}</p>
      ${altHtml}
      ${metaPills || platformHtml ? `<div class="app-meta-row">${metaPills}${platformHtml}</div>` : ""}
      <div class="app-stats-row">
        <span class="app-stat" title="Community score">${iconImg("thumb-up")} ${score}</span>
        <span class="app-stat" title="Views">${iconImg("clock")} ${views}</span>
        <span class="app-stat" title="${webOnly ? "Opens" : "Downloads"}">${iconImg(webOnly ? "world" : "download")} ${downloadsOrOpens}</span>
        ${avgRating > 0 ? `<span class="app-stat" title="Average rating">${iconImg("star")} ${avgRating.toFixed(1)}</span>` : ""}
        <button type="button" class="btn btn-ghost btn-sm report-btn" style="margin-left:auto" data-app-id="${escAttr(id)}" data-app-name="${escAttr(name)}" aria-label="Report ${escAttr(name)}">${iconImg("flag")} Report</button>
      </div>
      <div class="app-card-actions">
        ${primaryAction}
        ${sourceAction}
      </div>
    </article>`;
}

export function bindCardLogoFallbacks(root = document) {
  root.querySelectorAll("img.app-logo").forEach((img) => {
    if (img.dataset.fallbackBound) return;
    img.dataset.fallbackBound = "1";
    img.addEventListener("error", () => {
      const fb = document.createElement("div");
      fb.className = "app-logo-fallback";
      fb.setAttribute("aria-hidden", "true");
      fb.textContent = img.dataset.fallbackChar || "?";
      img.replaceWith(fb);
    }, { once: true });
  });
}

let cachedBookmarkIds = null;

export async function syncBookmarkButtons(root = document, { forceRefresh = false } = {}) {
  const { user } = getAuthState();
  if (!user) {
    cachedBookmarkIds = null;
    root.querySelectorAll(".card-bookmark-btn.is-active").forEach((btn) => {
      btn.classList.remove("is-active");
      btn.innerHTML = iconImg("bookmark");
    });
    return;
  }

  try {
    if (!cachedBookmarkIds || forceRefresh) {
      const res = await apiFetch("/api/bookmarks", { requireAuth: true });
      const ids = Array.isArray(res?.bookmarks)
        ? res.bookmarks.map((b) => (typeof b === "string" ? b : b.appId || b.app_id)).filter(Boolean)
        : [];
      cachedBookmarkIds = new Set(ids);
    }
    root.querySelectorAll(".card-bookmark-btn[data-app-id]").forEach((btn) => {
      const saved = cachedBookmarkIds.has(btn.dataset.appId);
      btn.classList.toggle("is-active", saved);
      btn.innerHTML = iconImg(saved ? "star" : "bookmark");
      btn.title = saved ? "Remove bookmark" : "Save app";
    });
  } catch (_) {}
}

export function bindGridInteractions(gridEl) {
  if (!gridEl || gridEl.dataset.gridBound) return;
  gridEl.dataset.gridBound = "1";
  bindCardLogoFallbacks(gridEl);

  gridEl.addEventListener("click", async (e) => {
    const bookmarkBtn = e.target.closest(".card-bookmark-btn");
    if (bookmarkBtn) {
      e.preventDefault();
      const { user } = getAuthState();
      if (!user) {
        showToast("Sign in to bookmark apps.");
        return;
      }
      const appId = bookmarkBtn.dataset.appId;
      bookmarkBtn.disabled = true;
      try {
        const res = await apiFetch(`/api/apps/${encodeURIComponent(appId)}/bookmark`, {
          method: "POST",
          requireAuth: true
        });
        const saved = Boolean(res?.bookmarked);
        bookmarkBtn.classList.toggle("is-active", saved);
        bookmarkBtn.innerHTML = iconImg(saved ? "star" : "bookmark");
        showToast(saved ? "Saved to bookmarks" : "Removed from bookmarks");
      } catch (err) {
        showToast(err?.message || "Could not update bookmark.");
      } finally {
        bookmarkBtn.disabled = false;
      }
      return;
    }

    const reportBtn = e.target.closest(".report-btn");
    if (reportBtn) {
      e.preventDefault();
      const { openReportModal } = await import("/js/features/report-modal.js");
      openReportModal(reportBtn.dataset.appId, reportBtn.dataset.appName);
      return;
    }

    const trackLink = e.target.closest(".open-track-link, .download-track-link");
    if (trackLink) {
      const appId = trackLink.dataset.appId;
      const kind = trackLink.classList.contains("open-track-link") ? "opens" : "downloads";
      if (appId) {
        apiFetch(`/api/apps/${encodeURIComponent(appId)}/${kind}`, { method: "POST" }).catch(() => {});
      }
    }
  });
}

let cachedBookmarkIds = null;

export async function syncBookmarkButtons(root = document, { forceRefresh = false } = {}) {
  const { user } = getAuthState();
  if (!user) {
    cachedBookmarkIds = null;
    root.querySelectorAll(".card-bookmark-btn.is-active").forEach((btn) => {
      btn.classList.remove("is-active");
      btn.innerHTML = iconImg("bookmark");
    });
    return;
  }

  try {
    if (!cachedBookmarkIds || forceRefresh) {
      const res = await apiFetch("/api/bookmarks", { requireAuth: true });
      const ids = Array.isArray(res?.bookmarks)
        ? res.bookmarks.map((b) => (typeof b === "string" ? b : b.appId || b.app_id)).filter(Boolean)
        : [];
      cachedBookmarkIds = new Set(ids);
    }
    root.querySelectorAll(".card-bookmark-btn[data-app-id]").forEach((btn) => {
      const saved = cachedBookmarkIds.has(btn.dataset.appId);
      btn.classList.toggle("is-active", saved);
      btn.innerHTML = iconImg(saved ? "star" : "bookmark");
      btn.title = saved ? "Remove bookmark" : "Save app";
    });
  } catch (_) {}
}
