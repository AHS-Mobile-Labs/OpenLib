const {
  escHtml,
  escAttr,
  escUrl,
  slugify,
  truncate,
  categoryDisplayText,
  getAlternativeTargets
} = require("../../shared/seo");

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
  if (/^https?:\/\//i.test(raw)) return raw;
  return "";
}

function renderAppCard(app, { rank = null, priority = false } = {}) {
  const id = String(app.id || "");
  const name = String(app.name || "Untitled");
  const initial = name.charAt(0).toUpperCase() || "?";
  const category = String(app.category || "");
  const categoryText = categoryDisplayText(app);
  const altTargets = getAlternativeTargets(app).slice(0, 2);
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

module.exports = {
  PLATFORM_ICONS,
  iconImg,
  renderAppCard
};
