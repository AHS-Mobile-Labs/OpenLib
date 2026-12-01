const {
  BASE_URL,
  OG_IMAGE,
  SEO_TOPIC_PAGES,
  escHtml,
  escAttr,
  escUrl,
  slugify,
  truncate,
  titleCaseFromSlug,
  categoryDisplayText,
  getAlternativeTargets,
  formatAlternativeTargets,
  breadcrumbJsonLd,
  alternativeTargetsJsonLd,
  safeJsonLdString
} = require("../shared/seo");
const { calcRankScore, computeRankMap } = require("../shared/discovery");
const { renderAppCard, PLATFORM_ICONS } = require("./components/app-card");

const ICON_FILE_MAP = {
  back: "arrow-left",
  verified: "rosette-discount-check",
  protect: "shield-check",
  like: "thumb-up",
  dislike: "thumb-down",
  account: "user",
  alert: "alert-triangle"
};

function tabIcon(name, cls = "ui-icon", size = 16) {
  const file = ICON_FILE_MAP[name] || name;
  return `<img class="${escAttr(cls)}" src="/assets/tabler-icons-3.44.0/icons/outline/${escAttr(file)}.svg" alt="" width="${size}" height="${size}" aria-hidden="true">`;
}

function parseYouTubeId(rawUrl) {
  const raw = String(rawUrl || "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\./i, "").toLowerCase();
    if (host === "youtu.be") {
      return u.pathname.replace(/^\/+/, "").split("/")[0].replace(/[^a-zA-Z0-9_-]/g, "");
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
      if (u.pathname === "/watch") return (u.searchParams.get("v") || "").replace(/[^a-zA-Z0-9_-]/g, "");
      const m = u.pathname.match(/^\/(?:embed|shorts|v)\/([a-zA-Z0-9_-]+)/);
      if (m) return m[1];
    }
  } catch (_) {}
  return "";
}

function formatCompactCount(value) {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return "0";
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(Math.round(n));
}

function renderPlatformPills(platforms = []) {
  const list = Array.isArray(platforms) ? platforms : [];
  if (!list.length) return `<span class="meta-empty">Cross-platform</span>`;
  return list.map((p) => {
    const icon = PLATFORM_ICONS[p];
    const iconHtml = icon ? `<img class="platform-chip-icon" src="${escAttr(icon)}" alt="" width="13" height="13" aria-hidden="true">` : "";
    return `<span class="badge-pill">${iconHtml}${escHtml(p)}</span>`;
  }).join("");
}

function renderRelatedCollectionPills(apps = [], currentPath = "") {
  const categories = [...new Set(apps.map((a) => a.category).filter(Boolean))]
    .sort()
    .slice(0, 10)
    .map((c) => ({ href: `/category/${slugify(c)}`, label: `${c} apps` }));
  const topics = SEO_TOPIC_PAGES.map((t) => ({ href: `/${t.slug}`, label: t.h1 }));
  const links = [...topics, ...categories].filter((item) => item.href !== currentPath).slice(0, 14);
  if (!links.length) return "";
  return `
    <section class="surface-panel related-panel" aria-labelledby="related-collections-heading">
      <h2 id="related-collections-heading" class="section-heading">Related Collections</h2>
      <div class="related-pills-row">
        ${links.map((l) => `<a href="${escAttr(l.href)}" class="chip-btn">${escHtml(l.label)}</a>`).join("")}
      </div>
    </section>`;
}

function buildAppJsonLd(app, canonicalAppUrl, categoryUrl, alternativeTargets) {
  return {
    "@graph": [
      breadcrumbJsonLd([
        { name: "OpenLib", url: `${canonicalAppUrl.replace(/\/app\/.*$/, "")}/` },
        { name: app.category || "Apps", url: categoryUrl },
        { name: app.name, url: canonicalAppUrl }
      ]),
      {
        "@type": "SoftwareApplication",
        "@id": `${canonicalAppUrl}#software`,
        name: app.name,
        url: canonicalAppUrl,
        description: app.description || "",
        applicationCategory: categoryDisplayText(app) || "DeveloperApplication",
        operatingSystem: (app.platforms || []).join(", ") || "All",
        image: app.logo || OG_IMAGE,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        ...(alternativeTargets.length && { about: alternativeTargetsJsonLd(alternativeTargets) }),
        ...(app.license && { license: app.license }),
        ...(app.download && { downloadUrl: app.download }),
        ...(app.source && { codeRepository: app.source }),
        ...(app.version && { softwareVersion: app.version }),
        ...(app.avgRating && {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: app.avgRating,
            reviewCount: app.reviewCount || 1,
            bestRating: "5",
            worstRating: "1"
          }
        })
      }
    ]
  };
}

function buildComparisonTableHtml(app) {
  const data = app?.comparisonData;
  if (!data || !Array.isArray(data.columns) || !data.columns.length || !Array.isArray(data.rows) || !data.rows.length) {
    return "";
  }
  const headCols = data.columns.map((c) => `<th>${escHtml(c)}</th>`).join("");
  const bodyRows = data.rows.map((row) => {
    const cells = (row.values || []).map((val) => {
      if (val === true) return `<td class="comp-cell comp-yes" aria-label="Yes">Yes</td>`;
      if (val === false) return `<td class="comp-cell comp-no" aria-label="No">No</td>`;
      if (val == null || val === "") return `<td class="comp-cell comp-na">—</td>`;
      return `<td class="comp-cell">${escHtml(String(val))}</td>`;
    }).join("");
    return `<tr><th scope="row">${escHtml(row.feature || "")}</th>${cells}</tr>`;
  }).join("");

  return `
    <section class="surface-panel" aria-labelledby="app-comp-heading">
      <div class="section-head-row">
        <h2 id="app-comp-heading" class="section-heading">Feature Comparison</h2>
        <span class="mono-caption">Community-maintained matrix</span>
      </div>
      <div class="table-scroll-wrap" tabindex="0" role="region" aria-label="Feature comparison table">
        <table class="data-table">
          <thead><tr><th scope="col">Feature</th>${headCols}</tr></thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>
    </section>`;
}

function getSimilarApps(app, apps = []) {
  const appTags = Array.isArray(app?.tags) ? app.tags : [];
  return apps
    .filter((a) => a.id !== app.id && (
      a.category === app.category
      || (app.subcategory && a.subcategory === app.subcategory)
      || appTags.some((t) => Array.isArray(a.tags) && a.tags.includes(t))
    ))
    .sort((a, b) => Number(b.likes || 0) - Number(a.likes || 0))
    .slice(0, 6);
}

function renderAppSubViewShell(app, { subView, rank, appHref, siteUrl }) {
  const subtitleMap = {
    reviews: "Community ratings, user experiences, and helpfulness votes",
    "edit-requests": "Proposed listing updates, field diffs, and review comments",
    versions: "Immutable release snapshots, changelogs, and rollbacks"
  };
  const headingMap = {
    reviews: `Reviews for ${app.name}`,
    "edit-requests": `Edit Requests for ${app.name}`,
    versions: `Version History for ${app.name}`
  };
  const avg = Number(app.avgRating || 0);
  const reviewCount = Number(app.reviewCount || 0);
  const encodedId = encodeURIComponent(app.id);

  let panelHtml = "";
  if (subView === "reviews") {
    panelHtml = `
      <div class="subview-toolbar">
        <div class="subview-stats">
          <span class="badge-pill badge-verified">${tabIcon("star", "ui-icon", 14)} ${avg > 0 ? `${avg.toFixed(1)} / 5` : "No rating yet"} (${reviewCount} reviews)</span>
        </div>
        <div class="subview-actions">
          <label class="sr-only" for="reviews-sort-select">Sort reviews</label>
          <select id="reviews-sort-select" class="field-select">
            <option value="latest">Most Recent</option>
            <option value="helpful">Most Helpful</option>
            <option value="top">Highest Rated</option>
          </select>
          <button type="button" class="btn btn-primary" id="write-review-btn-${escAttr(app.id)}">${tabIcon("edit")} Write a Review</button>
        </div>
      </div>
      <div id="review-form-mount"></div>
      <div id="reviews-list-full-${escAttr(app.id)}" class="stack-list">
        <p class="muted-note">Loading reviews…</p>
      </div>`;
  } else if (subView === "edit-requests") {
    panelHtml = `
      <div class="subview-toolbar">
        <div class="er-filter-tabs" role="tablist" aria-label="Filter edit requests by status">
          <button type="button" class="chip-btn active" data-er-status="all" role="tab" aria-selected="true">All</button>
          <button type="button" class="chip-btn" data-er-status="open" role="tab" aria-selected="false">Open</button>
          <button type="button" class="chip-btn" data-er-status="merged" role="tab" aria-selected="false">Merged</button>
          <button type="button" class="chip-btn" data-er-status="rejected" role="tab" aria-selected="false">Rejected</button>
        </div>
        <button type="button" class="btn btn-primary" id="suggest-edit-btn">${tabIcon("edit")} Suggest an Edit</button>
      </div>
      <div id="er-contributors-${escAttr(app.id)}" class="er-contributors-strip" hidden></div>
      <div id="er-list-full-${escAttr(app.id)}" class="stack-list">
        <p class="muted-note">Loading edit requests…</p>
      </div>`;
  } else {
    panelHtml = `
      <div class="subview-toolbar">
        <span class="mono-caption">Immutable version snapshots stored in PostgreSQL</span>
        <button type="button" class="btn btn-secondary" id="suggest-edit-btn">${tabIcon("edit")} Propose Update</button>
      </div>
      <div id="versions-list-full-${escAttr(app.id)}" class="stack-list">
        <p class="muted-note">Loading version snapshots…</p>
      </div>`;
  }

  return `
    <article class="container detail-page" id="detail-view">
      <nav class="breadcrumb-nav" aria-label="Breadcrumb">
        <a href="/">Library</a>
        <span aria-hidden="true">/</span>
        <a href="${escAttr(appHref)}">${escHtml(app.name)}</a>
        <span aria-hidden="true">/</span>
        <span aria-current="page">${escHtml(subView === "edit-requests" ? "Edit Requests" : subView === "versions" ? "Versions" : "Reviews")}</span>
      </nav>

      <header class="surface-panel subview-header">
        <div class="subview-header-main">
          ${app.logo
            ? `<img class="detail-logo" src="${escUrl(app.logo)}" alt="${escAttr(app.name)} logo" width="56" height="56" loading="eager">`
            : `<div class="detail-logo-fallback" aria-hidden="true">${escHtml((app.name || "?").charAt(0).toUpperCase())}</div>`}
          <div>
            <h1>${escHtml(headingMap[subView] || app.name)}</h1>
            <p class="muted-note">${escHtml(subtitleMap[subView] || "")}</p>
          </div>
        </div>
        <div class="subview-header-nav">
          <a href="${escAttr(appHref)}" class="btn btn-secondary btn-sm">${tabIcon("back")} App Overview</a>
          <a href="/app/${encodedId}/reviews" class="btn btn-sm ${subView === "reviews" ? "btn-primary" : "btn-ghost"}">Reviews</a>
          <a href="/app/${encodedId}/edit-requests" class="btn btn-sm ${subView === "edit-requests" ? "btn-primary" : "btn-ghost"}">Edit Requests</a>
          <a href="/app/${encodedId}/versions" class="btn btn-sm ${subView === "versions" ? "btn-primary" : "btn-ghost"}">Versions</a>
        </div>
      </header>

      <section class="surface-panel" aria-live="polite">
        ${panelHtml}
      </section>
      <script id="ol-app-bootstrap" type="application/json">${safeJsonLdString({ app, subView, rank: rank || null, siteUrl })}</script>
    </article>`;
}

function renderAppPage({ app, appId, subView = "", apps = [], siteUrl = BASE_URL } = {}) {
  const { renderNotFoundPage } = require("./ssr-pages");
  if (!app) {
    return renderNotFoundPage({
      urlPath: `/app/${encodeURIComponent(appId)}`,
      siteUrl,
      title: "App Not Found | OpenLib",
      description: "This OpenLib app listing could not be found."
    });
  }

  const rankMap = apps.length ? computeRankMap(apps) : new Map();
  const rank = rankMap.get(app.id) || null;
  const alternativeTargets = getAlternativeTargets(app);
  const alt = formatAlternativeTargets(app, "");
  const suffix = subView === "reviews" ? "Reviews — " : subView === "edit-requests" ? "Edit Requests — " : subView === "versions" ? "Version History — " : "";
  const cat = categoryDisplayText(app) || "Software";
  const title = alt
    ? `${suffix}${app.name} — Free Open Source Alternative to ${alt} | OpenLib`
    : `${suffix}${app.name} — Free & Open Source ${cat} | OpenLib`;
  const description = truncate(
    alt
      ? `${app.name} is a free, open-source alternative to ${alt}. ${app.description || app.uses || ""}`
      : `${app.name} is a free, open-source ${cat.toLowerCase()}. ${app.description || app.uses || ""}`
  );

  const keywords = [
    app.name,
    `${app.name} open source`,
    `${app.name} download`,
    `${app.name} alternative`,
    ...alternativeTargets.map((t) => `alternative to ${t}`),
    ...(app.tags || []),
    app.category,
    app.subcategory,
    "free software",
    "FOSS"
  ].filter(Boolean);

  const encodedId = encodeURIComponent(app.id);
  const appHref = `/app/${encodedId}`;
  const canonicalAppUrl = `${siteUrl}${appHref}`;
  const categorySlug = slugify(app.category || "apps");
  const categoryUrl = `${siteUrl}/category/${categorySlug}`;
  const jsonLd = buildAppJsonLd(app, canonicalAppUrl, categoryUrl, alternativeTargets);

  if (subView) {
    return {
      statusCode: 200,
      usePhase2Shell: true,
      activeNav: "explore",
      totalApps: apps.length || undefined,
      entryScript: "/js/pages/app-detail-entry.js",
      meta: {
        title,
        description,
        keywords,
        url: canonicalAppUrl,
        image: app.logo,
        imageAlt: `${app.name} logo`,
        type: "article",
        jsonLd
      },
      mainHtml: renderAppSubViewShell(app, { subView, rank, appHref, siteUrl })
    };
  }

  const youtubeId = parseYouTubeId(app.youtube);
  const screenshots = Array.isArray(app.screenshots) ? app.screenshots.filter(Boolean) : [];
  const installMethods = Array.isArray(app.installMethods) ? app.installMethods.filter((m) => m && m.command) : [];
  const features = Array.isArray(app.features) ? app.features.filter(Boolean) : [];
  const tags = Array.isArray(app.tags) ? app.tags.filter(Boolean) : [];
  const similarApps = getSimilarApps(app, apps);
  const isVerifiedFoss = Boolean(app.openSourceVerified || app.ownerType === "openlib-team");
  const isWeb = Boolean(app.isWebApp || ((app.platforms || []).length === 1 && (app.platforms || [])[0] === "Web"));
  const primaryLaunchUrl = app.website || app.download || "";
  const avgRating = Number(app.avgRating || 0);
  const reviewCount = Number(app.reviewCount || 0);
  const defaultBadgeImg = `${siteUrl}/badge/${encodedId}.svg?metric=rank${rank ? `&rank=${rank}` : ""}`;
  const defaultBadgeMd = `[![OpenLib${rank ? `: #${rank}` : ""}](${defaultBadgeImg})](${canonicalAppUrl})`;
  const creatorUid = app.createdBy || app.ownerUid || "";
  const orgId = app.ownerType === "organization" ? app.ownerId : "";

  const mainHtml = `
    <article class="container detail-page" id="detail-view">
      <nav class="breadcrumb-nav" aria-label="Breadcrumb">
        <a href="/">Library</a>
        <span aria-hidden="true">/</span>
        <a href="/category/${escAttr(categorySlug)}">${escHtml(app.category || "Apps")}</a>
        <span aria-hidden="true">/</span>
        <span aria-current="page">${escHtml(app.name)}</span>
      </nav>

      <header class="surface-panel detail-hero">
        <div class="detail-hero-top">
          <div class="detail-identity">
            ${app.logo
              ? `<img class="detail-logo" src="${escUrl(app.logo)}" alt="${escAttr(app.name)} logo" width="68" height="68" loading="eager">`
              : `<div class="detail-logo-fallback" aria-hidden="true">${escHtml((app.name || "?").charAt(0).toUpperCase())}</div>`}
            <div class="detail-identity-text">
              <div class="detail-title-row">
                <h1>${escHtml(app.name)}</h1>
                ${rank ? `<a href="/rankings" class="rank-pill">#${rank} Ranked</a>` : ""}
                ${isVerifiedFoss ? `<span class="badge-pill badge-verified">${tabIcon("verified", "ui-icon", 14)} Verified FOSS</span>` : ""}
                ${app.ownerType === "openlib-team" ? `<span class="badge-pill">${tabIcon("protect", "ui-icon", 14)} OpenLib Curated</span>` : ""}
              </div>
              <p class="detail-subtitle">${escHtml(categoryDisplayText(app))}${app.developer ? ` · by ${escHtml(app.developer)}` : ""}</p>
              <p class="detail-lead">${escHtml(app.description || app.uses || `${app.name} is free and open-source software.`)}</p>
              ${alternativeTargets.length ? `
                <div class="detail-alt-row">
                  <span class="mono-caption">Alternative to</span>
                  ${alternativeTargets.map((t) => `<a href="/alternatives/${escAttr(slugify(t))}" class="chip-btn chip-compact">${escHtml(t)}</a>`).join("")}
                  <a href="/compare/${escAttr(slugify(app.id || app.name))}-vs-${escAttr(slugify(alternativeTargets[0]))}" class="detail-compare-link">Compare vs ${escHtml(alternativeTargets[0])} →</a>
                </div>` : ""}
            </div>
          </div>

          <div class="detail-primary-actions">
            ${!isWeb && app.download ? `<a href="${escUrl(app.download)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary download-track-link" data-app-id="${escAttr(app.id)}">${tabIcon("download")} Download</a>` : ""}
            ${isWeb && primaryLaunchUrl ? `<a href="${escUrl(primaryLaunchUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary open-track-link" data-app-id="${escAttr(app.id)}">${tabIcon("world")} Open Web App</a>` : ""}
            ${!isWeb && app.website ? `<a href="${escUrl(app.website)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary open-track-link" data-app-id="${escAttr(app.id)}">${tabIcon("world")} Website</a>` : ""}
            ${app.source ? `<a href="${escUrl(app.source)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary">${tabIcon("code")} Source Code</a>` : ""}
          </div>
        </div>

        <div class="detail-action-bar">
          <div class="vote-group" role="group" aria-label="Community votes">
            <button type="button" class="btn btn-secondary btn-sm" id="vote-like-btn" data-vote="like" aria-pressed="false">
              ${tabIcon("like")} <span>Upvote</span> <strong id="like-count" class="tabular-nums">${Number(app.likes || 0)}</strong>
            </button>
            <button type="button" class="btn btn-secondary btn-sm" id="vote-dislike-btn" data-vote="dislike" aria-pressed="false">
              ${tabIcon("dislike")} <strong id="dislike-count" class="tabular-nums">${Number(app.dislikes || 0)}</strong>
            </button>
          </div>
          <div class="detail-util-actions">
            <button type="button" class="btn btn-secondary btn-sm" id="detail-bookmark-btn" aria-pressed="false">
              ${tabIcon("bookmark")} <span id="detail-bookmark-label">Save</span>
            </button>
            <div class="share-menu-wrap">
              <button type="button" class="btn btn-secondary btn-sm" id="share-btn" aria-expanded="false" aria-controls="share-dropdown">
                ${tabIcon("link")} Share
              </button>
              <div class="share-dropdown" id="share-dropdown" hidden>
                <button type="button" class="auth-dropdown-item" id="copy-share-url" data-url="${escAttr(canonicalAppUrl)}">${tabIcon("copy")} Copy listing link</button>
                <button type="button" class="auth-dropdown-item" id="copy-share-md">${tabIcon("code")} Copy Markdown link</button>
              </div>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" id="suggest-edit-btn">${tabIcon("edit")} Suggest Edit</button>
            <button type="button" class="btn btn-ghost btn-sm" id="detail-report-btn" data-app-id="${escAttr(app.id)}" data-app-name="${escAttr(app.name)}">${tabIcon("flag")} Report</button>
          </div>
        </div>
      </header>

      <div class="detail-grid">
        <div class="detail-main">
          ${(app.fullDescription || features.length) ? `
            <section class="surface-panel" aria-labelledby="about-app-heading">
              <h2 id="about-app-heading" class="section-heading">About ${escHtml(app.name)}</h2>
              ${app.fullDescription ? `
                <div class="detail-prose" id="full-desc-content">
                  <p>${escHtml(app.fullDescription)}</p>
                </div>` : ""}
              ${features.length ? `
                <div class="detail-features-block">
                  <h3 class="detail-subheading">Key Capabilities</h3>
                  <ul class="feature-list">
                    ${features.map((f) => `<li>${escHtml(f)}</li>`).join("")}
                  </ul>
                </div>` : ""}
            </section>` : ""}

          ${(installMethods.length || app.systemRequirements) ? `
            <section class="surface-panel" aria-labelledby="install-app-heading">
              <h2 id="install-app-heading" class="section-heading">Installation &amp; System Requirements</h2>
              ${installMethods.length ? `
                <div class="install-list">
                  ${installMethods.map((m) => `
                    <div class="install-cmd-row">
                      <span class="badge-pill">${escHtml(m.label || "CLI")}</span>
                      <code class="install-code">${escHtml(m.command)}</code>
                      <button type="button" class="btn btn-secondary btn-sm copy-cmd-btn" data-cmd="${escAttr(m.command)}" aria-label="Copy install command for ${escAttr(m.label || "CLI")}">
                        ${tabIcon("copy")} Copy
                      </button>
                    </div>`).join("")}
                </div>` : ""}
              ${app.systemRequirements ? `
                <div class="sysreq-block">
                  <h3 class="detail-subheading">System Requirements</h3>
                  <pre class="sysreq-pre">${escHtml(app.systemRequirements)}</pre>
                </div>` : ""}
            </section>` : ""}

          ${(youtubeId || screenshots.length) ? `
            <section class="surface-panel" aria-labelledby="media-gallery-heading">
              <h2 id="media-gallery-heading" class="section-heading">Media &amp; Screenshots</h2>
              ${youtubeId ? `
                <div class="video-section">
                  <div class="video-container">
                    <iframe class="youtube-embed" src="https://www.youtube-nocookie.com/embed/${escAttr(youtubeId)}" title="${escAttr(app.name)} video preview" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>
                  </div>
                  <p class="video-fallback-link"><a href="${escUrl(app.youtube)}" target="_blank" rel="noopener noreferrer">Open video on YouTube ↗</a></p>
                </div>` : ""}
              ${screenshots.length ? `
                <div class="screenshots-grid">
                  ${screenshots.map((src, i) => `
                    <button type="button" class="screenshot-item" data-index="${i}" data-full="${escUrl(src)}" aria-label="Open screenshot ${i + 1} of ${screenshots.length}">
                      <img class="screenshot-thumb" src="${escUrl(src)}" alt="${escAttr(app.name)} screenshot ${i + 1}" loading="lazy" referrerpolicy="no-referrer">
                    </button>`).join("")}
                </div>` : ""}
            </section>` : ""}

          ${buildComparisonTableHtml(app)}

          <section class="surface-panel" id="reviews-section" aria-labelledby="reviews-heading">
            <div class="section-head-row">
              <div>
                <h2 id="reviews-heading" class="section-heading">Community Reviews</h2>
                <p class="muted-note tabular-nums">${avgRating > 0 ? `${avgRating.toFixed(1)} average rating across ${reviewCount} reviews` : "Share your experience with the community"}</p>
              </div>
              <div class="section-head-actions">
                <button type="button" class="btn btn-primary btn-sm" id="write-review-btn-${escAttr(app.id)}">${tabIcon("edit")} Write a Review</button>
                <a href="/app/${encodedId}/reviews" class="btn btn-secondary btn-sm" id="view-all-reviews-${escAttr(app.id)}">View all reviews →</a>
              </div>
            </div>
            <div id="review-form-mount"></div>
            <div id="reviews-list-${escAttr(app.id)}" class="stack-list">
              <p class="muted-note">Loading community reviews…</p>
            </div>
          </section>

          <section class="surface-panel" id="edit-requests-section" aria-labelledby="er-heading">
            <div class="section-head-row">
              <div>
                <h2 id="er-heading" class="section-heading">Edit Requests &amp; Contributors</h2>
                <p class="muted-note">Community-submitted listing improvements and diff reviews</p>
              </div>
              <div class="section-head-actions">
                <button type="button" class="btn btn-secondary btn-sm" id="section-suggest-edit-btn">${tabIcon("edit")} Suggest Edit</button>
                <a href="/app/${encodedId}/edit-requests" class="btn btn-secondary btn-sm" id="view-all-er-${escAttr(app.id)}">View all →</a>
              </div>
            </div>
            <div id="er-contributors-${escAttr(app.id)}" class="er-contributors-strip" hidden></div>
            <div id="er-list-${escAttr(app.id)}" class="stack-list">
              <p class="muted-note">Loading edit requests…</p>
            </div>
          </section>

          <section class="surface-panel" id="versions-section" aria-labelledby="versions-heading">
            <div class="section-head-row">
              <div>
                <h2 id="versions-heading" class="section-heading">Version History</h2>
                <p class="muted-note">Audit trail of listing changes and release snapshots</p>
              </div>
              <a href="/app/${encodedId}/versions" class="btn btn-secondary btn-sm" id="view-all-versions-${escAttr(app.id)}">Full changelog →</a>
            </div>
            <div id="version-history-${escAttr(app.id)}" class="stack-list">
              <p class="muted-note">Loading version history…</p>
            </div>
          </section>

          <section class="surface-panel" aria-labelledby="provenance-heading">
            <h2 id="provenance-heading" class="section-heading">Provenance, Tags &amp; README Badge</h2>
            ${tags.length ? `
              <div class="tag-cloud" aria-label="Tags">
                ${tags.map((t) => `<a href="/tag/${escAttr(slugify(t))}" class="chip-btn chip-compact">#${escHtml(t)}</a>`).join("")}
              </div>` : ""}

            <div class="badge-embed-section">
              <div class="badge-embed-head">
                <div>
                  <h3 class="detail-subheading">Embed Live OpenLib Badge</h3>
                  <p class="muted-note">Add a dynamic SVG shield to your project README.</p>
                </div>
                <img class="badge-live-img" src="/badge/${encodedId}.svg?metric=rank${rank ? `&rank=${rank}` : ""}" alt="OpenLib live badge" height="24">
              </div>
              <div class="badge-controls-row">
                <div class="btn-group" role="group" aria-label="Badge metric">
                  <button type="button" class="chip-btn active badge-metric-btn" data-metric="rank">Rank</button>
                  <button type="button" class="chip-btn badge-metric-btn" data-metric="verified">Verified</button>
                  <button type="button" class="chip-btn badge-metric-btn" data-metric="rating">Rating</button>
                </div>
                <div class="btn-group" role="group" aria-label="Snippet format">
                  <button type="button" class="chip-btn active badge-tab-btn" data-tab="md">Markdown</button>
                  <button type="button" class="chip-btn badge-tab-btn" data-tab="html">HTML</button>
                </div>
              </div>
              <div class="install-cmd-row">
                <code class="install-code" id="badge-snippet-code">${escHtml(defaultBadgeMd)}</code>
                <button type="button" class="btn btn-secondary btn-sm copy-badge-btn">${tabIcon("copy")} Copy</button>
              </div>
            </div>

            <div class="ownership-row">
              <div class="ownership-info" id="creator-attribution" data-uid="${escAttr(creatorUid)}" data-org="${escAttr(orgId)}">
                ${orgId ? `Organization listing: <a href="/org/${escAttr(encodeURIComponent(orgId))}">${escHtml(app.ownerName || app.developer || orgId)}</a>`
                  : creatorUid ? `Listed by contributor <a href="/profile/${escAttr(encodeURIComponent(creatorUid))}">${escHtml(app.submittedByName || app.developer || "OpenLib Member")}</a>`
                  : "Listed by OpenLib community"}
              </div>
              <button type="button" class="btn btn-ghost btn-sm" id="claim-ownership-btn">${tabIcon("account")} Claim App Ownership</button>
            </div>
          </section>
        </div>

        <aside class="detail-rail" aria-label="Application archival metadata">
          <div class="surface-panel rail-card">
            <h2 class="rail-heading">Telemetry Index</h2>
            <dl class="metric-grid">
              <div class="metric-box">
                <dt>Rank</dt>
                <dd class="tabular-nums">${rank ? `#${rank}` : "—"}</dd>
              </div>
              <div class="metric-box">
                <dt>Views</dt>
                <dd class="tabular-nums">${escHtml(formatCompactCount(app.views))}</dd>
              </div>
              <div class="metric-box">
                <dt>Downloads</dt>
                <dd class="tabular-nums">${escHtml(formatCompactCount(app.downloads))}</dd>
              </div>
              <div class="metric-box">
                <dt>Rating</dt>
                <dd class="tabular-nums">${avgRating > 0 ? `${avgRating.toFixed(1)} (${reviewCount})` : "—"}</dd>
              </div>
            </dl>
          </div>

          <div class="surface-panel rail-card">
            <h2 class="rail-heading">Platforms</h2>
            <div class="rail-pills">${renderPlatformPills(app.platforms)}</div>
          </div>

          <div class="surface-panel rail-card">
            <h2 class="rail-heading">Specification</h2>
            <dl class="spec-list">
              <div class="spec-item"><dt>Version</dt><dd class="mono-val">${escHtml(app.version || "Latest")}</dd></div>
              <div class="spec-item"><dt>License</dt><dd class="mono-val">${escHtml(app.license || "Open Source")}</dd></div>
              ${app.fileSize ? `<div class="spec-item"><dt>Package Size</dt><dd class="mono-val">${escHtml(app.fileSize)}</dd></div>` : ""}
              <div class="spec-item"><dt>Category</dt><dd><a href="/category/${escAttr(categorySlug)}">${escHtml(categoryDisplayText(app))}</a></dd></div>
              ${app.developer ? `<div class="spec-item"><dt>Maintainer</dt><dd>${app.developerUrl ? `<a href="${escUrl(app.developerUrl)}" target="_blank" rel="noopener noreferrer">${escHtml(app.developer)}</a>` : escHtml(app.developer)}</dd></div>` : ""}
            </dl>
          </div>

          ${(app.website || app.source || app.docs) ? `
            <div class="surface-panel rail-card">
              <h2 class="rail-heading">Verified Links</h2>
              <div class="rail-links">
                ${app.website ? `<a href="${escUrl(app.website)}" target="_blank" rel="noopener noreferrer" class="rail-link-item">${tabIcon("world")} Official Website ↗</a>` : ""}
                ${app.source ? `<a href="${escUrl(app.source)}" target="_blank" rel="noopener noreferrer" class="rail-link-item">${tabIcon("code")} Source Repository ↗</a>` : ""}
                ${app.docs ? `<a href="${escUrl(app.docs)}" target="_blank" rel="noopener noreferrer" class="rail-link-item">${tabIcon("info-circle")} Documentation ↗</a>` : ""}
              </div>
            </div>` : ""}
        </aside>
      </div>

      ${similarApps.length ? `
        <section class="similar-section" aria-labelledby="similar-apps-heading">
          <div class="section-head-row">
            <h2 id="similar-apps-heading" class="section-heading">Similar Open-Source Apps</h2>
            <a href="/category/${escAttr(categorySlug)}" class="btn btn-ghost btn-sm">Explore ${escHtml(app.category || "category")} →</a>
          </div>
          <div class="app-grid">
            ${similarApps.map((sim) => renderAppCard(sim, { rank: rankMap.get(sim.id) })).join("")}
          </div>
        </section>` : ""}

      <dialog id="lightbox-dialog" class="lightbox-dialog" aria-label="Screenshot viewer">
        <div class="lightbox-header">
          <span id="lightbox-counter" class="mono-caption tabular-nums">1 / 1</span>
          <button type="button" class="icon-btn" id="lightbox-close" aria-label="Close screenshot viewer">${tabIcon("x")}</button>
        </div>
        <div class="lightbox-stage">
          <button type="button" class="icon-btn lightbox-nav" id="lightbox-prev" aria-label="Previous screenshot">‹</button>
          <img id="lightbox-img" class="lightbox-img" src="" alt="Screenshot preview">
          <button type="button" class="icon-btn lightbox-nav" id="lightbox-next" aria-label="Next screenshot">›</button>
        </div>
      </dialog>

      <script id="ol-app-bootstrap" type="application/json">${safeJsonLdString({ app, subView: "", rank, siteUrl })}</script>
    </article>`;

  return {
    statusCode: 200,
    usePhase2Shell: true,
    activeNav: "explore",
    totalApps: apps.length || undefined,
    entryScript: "/js/pages/app-detail-entry.js",
    meta: {
      title,
      description,
      keywords,
      url: canonicalAppUrl,
      image: app.logo,
      imageAlt: `${app.name} logo`,
      type: "article",
      jsonLd
    },
    mainHtml
  };
}

function renderComparePage({ compareSlug, apps = [], siteUrl = BASE_URL } = {}) {
  const { renderNotFoundPage } = require("./ssr-pages");
  const parts = String(compareSlug || "").split("-vs-");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return renderNotFoundPage({ urlPath: `/compare/${compareSlug}`, siteUrl });
  }
  const [slugA, slugB] = parts;
  let appA = apps.find((a) => a.id === slugA || slugify(a.name) === slugA);
  let appB = apps.find((a) => a.id === slugB || slugify(a.name) === slugB);
  if (!appA && appB) {
    appA = appB;
    appB = null;
  }
  if (apps.length > 0 && !appA) {
    return renderNotFoundPage({ urlPath: `/compare/${compareSlug}`, siteUrl });
  }

  const altLabelB = appA ? getAlternativeTargets(appA).find((t) => slugify(t) === slugB) : "";
  const nameA = appA ? appA.name : titleCaseFromSlug(slugA);
  const nameB = appB ? appB.name : (altLabelB || titleCaseFromSlug(slugB));
  const title = `${nameA} vs ${nameB}: Open Source Alternative Comparison | OpenLib`;
  const description = `Compare ${nameA} vs ${nameB}. Side-by-side breakdown of open source licensing, privacy, offline ownership, pricing, and platform support.`;
  const comparePath = `/compare/${slugA}-vs-${slugB}`;
  const url = `${siteUrl}${comparePath}`;

  const rows = [
    { feature: "Software License", valA: appA?.license || "Open Source (FOSS)", valB: appB?.license || "Proprietary / Closed Source", advA: true },
    { feature: "Cost & Pricing", valA: "100% Free & Open Source", valB: appB ? "Free / Open Source" : "Paid Subscription / Freemium", advA: !appB },
    { feature: "Privacy & Telemetry", valA: "Zero mandatory telemetry, local control", valB: appB ? "Privacy-focused" : "Vendor cloud sync & telemetry", advA: !appB },
    { feature: "Offline Access", valA: "Offline capable by design", valB: appB ? "Offline supported" : "Frequently account-gated", advA: !appB },
    { feature: "Platform Support", valA: (appA?.platforms || []).join(", ") || "Cross-platform", valB: appB ? ((appB.platforms || []).join(", ") || "Cross-platform") : "Various proprietary targets", advA: false },
    { feature: "Source Auditing", valA: appA?.source ? "Publicly auditable repository" : "Open source listing", valB: appB ? "Public source repository" : "Closed binary distribution", advA: !appB }
  ];

  const switcherOptions = apps.slice(0, 60).map((a) => `<option value="${escAttr(a.id)}">${escHtml(a.name)}</option>`).join("");

  const mainHtml = `
    <article class="container seo-page compare-page">
      <nav class="breadcrumb-nav" aria-label="Breadcrumb">
        <a href="/">Library</a>
        <span aria-hidden="true">/</span>
        <a href="/alternatives/${escAttr(slugB)}">Alternatives to ${escHtml(nameB)}</a>
        <span aria-hidden="true">/</span>
        <span aria-current="page">${escHtml(nameA)} vs ${escHtml(nameB)}</span>
      </nav>

      <header class="seo-page-header">
        <h1>${escHtml(nameA)} vs ${escHtml(nameB)}</h1>
        <p>${escHtml(description)}</p>
      </header>

      <section class="compare-grid" aria-label="Side-by-side summary">
        <div class="surface-panel compare-card compare-card-highlight">
          <div class="compare-card-head">
            ${appA?.logo
              ? `<img class="detail-logo" src="${escUrl(appA.logo)}" alt="${escAttr(nameA)} logo" width="52" height="52">`
              : `<div class="detail-logo-fallback" aria-hidden="true">${escHtml(nameA.charAt(0).toUpperCase())}</div>`}
            <div>
              <span class="badge-pill badge-verified">Open Source</span>
              <h2>${escHtml(nameA)}</h2>
            </div>
          </div>
          <p class="compare-desc">${escHtml(appA?.description || appA?.uses || `Free open-source software alternative.`)}</p>
          <dl class="spec-list">
            <div class="spec-item"><dt>License</dt><dd class="mono-val">${escHtml(appA?.license || "Open Source")}</dd></div>
            <div class="spec-item"><dt>Pricing</dt><dd>Free &amp; Open Source</dd></div>
            <div class="spec-item"><dt>Platforms</dt><dd>${escHtml((appA?.platforms || []).join(", ") || "Cross-platform")}</dd></div>
          </dl>
          ${appA ? `<a href="/app/${escAttr(encodeURIComponent(appA.id))}" class="btn btn-primary">${tabIcon("download")} View ${escHtml(nameA)}</a>` : ""}
        </div>

        <div class="compare-vs-badge" aria-hidden="true">VS</div>

        <div class="surface-panel compare-card">
          <div class="compare-card-head">
            ${appB?.logo
              ? `<img class="detail-logo" src="${escUrl(appB.logo)}" alt="${escAttr(nameB)} logo" width="52" height="52">`
              : `<div class="detail-logo-fallback" aria-hidden="true">${escHtml(nameB.charAt(0).toUpperCase())}</div>`}
            <div>
              <span class="badge-pill">${appB ? "Open Source Alternative" : "Proprietary Software"}</span>
              <h2>${escHtml(nameB)}</h2>
            </div>
          </div>
          <p class="compare-desc">${escHtml(appB?.description || `Proprietary software commonly replaced by ${nameA}.`)}</p>
          <dl class="spec-list">
            <div class="spec-item"><dt>License</dt><dd class="mono-val">${escHtml(appB?.license || "Proprietary")}</dd></div>
            <div class="spec-item"><dt>Pricing</dt><dd>${appB ? "Free &amp; Open Source" : "Commercial / Freemium"}</dd></div>
            <div class="spec-item"><dt>Platforms</dt><dd>${escHtml((appB?.platforms || []).join(", ") || "Various")}</dd></div>
          </dl>
          ${appB
            ? `<a href="/app/${escAttr(encodeURIComponent(appB.id))}" class="btn btn-secondary">View ${escHtml(nameB)}</a>`
            : `<a href="/alternatives/${escAttr(slugB)}" class="btn btn-secondary">All ${escHtml(nameB)} alternatives →</a>`}
        </div>
      </section>

      <section class="surface-panel" aria-labelledby="policy-matrix-heading">
        <div class="section-head-row">
          <h2 id="policy-matrix-heading" class="section-heading">Feature &amp; Policy Breakdown</h2>
        </div>
        <div class="table-scroll-wrap" tabindex="0" role="region" aria-label="Comparison criteria">
          <table class="data-table">
            <thead>
              <tr><th scope="col">Criteria</th><th scope="col">${escHtml(nameA)}</th><th scope="col">${escHtml(nameB)}</th></tr>
            </thead>
            <tbody>
              ${rows.map((r) => `
                <tr>
                  <th scope="row">${escHtml(r.feature)}</th>
                  <td class="${r.advA ? "comp-yes" : ""}">${escHtml(r.valA)}</td>
                  <td class="${!r.advA && !appB ? "comp-no" : ""}">${escHtml(r.valB)}</td>
                </tr>`).join("")}
            </tbody>
          </table>
        </div>
      </section>

      <section class="compare-pillars" aria-labelledby="why-choose-heading">
        <h2 id="why-choose-heading" class="section-heading">Why choose ${escHtml(nameA)} over ${escHtml(nameB)}?</h2>
        <div class="pillars-grid">
          <div class="surface-panel pillar-card">
            <div class="pillar-icon">${tabIcon("verified", "ui-icon", 18)}</div>
            <h3>Data Sovereignty</h3>
            <p>Keep local workflows under your own control without mandatory vendor lock-in or opaque account tracking.</p>
          </div>
          <div class="surface-panel pillar-card">
            <div class="pillar-icon">${tabIcon("protect", "ui-icon", 18)}</div>
            <h3>No Subscription Lock</h3>
            <p>Install, audit, and keep using core features freely without recurring seat fees or abrupt licensing tiers.</p>
          </div>
          <div class="surface-panel pillar-card">
            <div class="pillar-icon">${tabIcon("code", "ui-icon", 18)}</div>
            <h3>Auditable Codebase</h3>
            <p>Inspect source code, package manifests, and community reviews directly from OpenLib's indexed metadata.</p>
          </div>
        </div>
      </section>

      ${apps.length >= 2 ? `
        <section class="surface-panel" aria-labelledby="compare-builder-heading">
          <h2 id="compare-builder-heading" class="section-heading">Compare Another Pair</h2>
          <form id="compare-switcher-form" class="compare-switcher-form">
            <label class="sr-only" for="compare-app-a">First app</label>
            <select id="compare-app-a" class="field-select">${switcherOptions}</select>
            <span class="mono-caption">vs</span>
            <label class="sr-only" for="compare-app-b">Second app or target</label>
            <input type="text" id="compare-app-b" class="field-input" value="${escAttr(nameB)}" placeholder="App ID or proprietary product" required>
            <button type="submit" class="btn btn-primary">Compare</button>
          </form>
        </section>` : ""}

      ${renderRelatedCollectionPills(apps, comparePath)}
    </article>`;

  return {
    statusCode: 200,
    usePhase2Shell: true,
    activeNav: "explore",
    totalApps: apps.length || undefined,
    entryScript: "/js/pages/compare-entry.js",
    meta: {
      title,
      description,
      keywords: [`${nameA} vs ${nameB}`, `alternative to ${nameB}`, "software comparison", "FOSS"],
      url,
      type: "article",
      jsonLd: {
        "@graph": [
          breadcrumbJsonLd([
            { name: "OpenLib", url: `${siteUrl}/` },
            { name: `Alternatives to ${nameB}`, url: `${siteUrl}/alternatives/${slugB}` },
            { name: `${nameA} vs ${nameB}`, url }
          ]),
          {
            "@type": "WebPage",
            "@id": `${url}#webpage`,
            url,
            name: title,
            description,
            isPartOf: { "@id": `${siteUrl}/#website` }
          }
        ]
      }
    },
    mainHtml
  };
}

function renderRankingsPage({ apps = [], siteUrl = BASE_URL } = {}) {
  const ranked = [...apps].sort((a, b) => calcRankScore(b) - calcRankScore(a));
  const title = "Top Ranked Open Source Apps | OpenLib";
  const description = "Community leaderboard of free and open-source software ranked by net votes and readership.";
  const url = `${siteUrl}/rankings`;
  const categories = [...new Set(ranked.map((a) => a.category).filter(Boolean))].sort();

  const mainHtml = `
    <article class="container seo-page rankings-page" id="rankings-view">
      <a href="/" class="back-link">${tabIcon("back")} Back to library</a>
      <header class="seo-page-header">
        <h1>Top Ranked Open Source Apps</h1>
        <p>${escHtml(description)}</p>
        <p class="mono-caption">Formula: (likes × 2) − dislikes + (views × 0.05) · ${ranked.length} indexed apps</p>
      </header>

      <div class="surface-panel rankings-filter-bar">
        <div class="field-group">
          <label class="sr-only" for="rankings-search">Filter ranked apps</label>
          <input type="search" id="rankings-search" class="field-input" placeholder="Filter leaderboard by app or license…">
        </div>
        <div class="field-group">
          <label class="sr-only" for="rankings-category">Category</label>
          <select id="rankings-category" class="field-select">
            <option value="All">All categories</option>
            ${categories.map((c) => `<option value="${escAttr(c)}">${escHtml(c)}</option>`).join("")}
          </select>
        </div>
      </div>

      <section class="surface-panel" aria-label="Community rankings table">
        <div class="table-scroll-wrap" tabindex="0">
          <table class="data-table rankings-table" id="rankings-table">
            <thead>
              <tr>
                <th scope="col">Rank</th>
                <th scope="col">Application</th>
                <th scope="col">Category</th>
                <th scope="col" class="num-col">Votes</th>
                <th scope="col" class="num-col">Views</th>
                <th scope="col" class="num-col">Rating</th>
                <th scope="col" class="num-col">Score</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody id="rankings-tbody">
              ${ranked.map((app, idx) => {
                const pos = idx + 1;
                const score = Math.round(calcRankScore(app));
                const netVotes = Number(app.likes || 0) - Number(app.dislikes || 0);
                const tierCls = pos <= 3 ? ` rank-row-top-${pos}` : "";
                return `
                  <tr class="rankings-row${tierCls}" data-category="${escAttr(app.category || "")}" data-name="${escAttr((app.name || "").toLowerCase())}" data-license="${escAttr((app.license || "").toLowerCase())}">
                    <td class="tabular-nums"><span class="rank-pill${pos <= 3 ? " rank-pill-top" : ""}">#${pos}</span></td>
                    <td>
                      <a href="/app/${escAttr(encodeURIComponent(app.id))}" class="rank-app-cell">
                        ${app.logo
                          ? `<img class="rank-app-logo" src="${escUrl(app.logo)}" alt="" width="32" height="32" loading="lazy">`
                          : `<span class="rank-app-fallback" aria-hidden="true">${escHtml((app.name || "?").charAt(0).toUpperCase())}</span>`}
                        <span>
                          <strong>${escHtml(app.name)}</strong>
                          <span class="rank-app-meta">${escHtml(app.license || "FOSS")}${app.openSourceVerified ? " · Verified" : ""}</span>
                        </span>
                      </a>
                    </td>
                    <td><a href="/category/${escAttr(slugify(app.category || "other"))}">${escHtml(app.category || "Other")}</a></td>
                    <td class="num-col tabular-nums">${netVotes}</td>
                    <td class="num-col tabular-nums">${escHtml(formatCompactCount(app.views))}</td>
                    <td class="num-col tabular-nums">${app.avgRating ? `${Number(app.avgRating).toFixed(1)} ★` : "—"}</td>
                    <td class="num-col tabular-nums"><strong>${score}</strong></td>
                    <td><a href="/app/${escAttr(encodeURIComponent(app.id))}" class="btn btn-secondary btn-sm">Open</a></td>
                  </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
        <p id="rankings-empty" class="muted-note" hidden>No ranked apps match that filter.</p>
      </section>
    </article>`;

  return {
    statusCode: 200,
    usePhase2Shell: true,
    activeNav: "rankings",
    totalApps: apps.length || undefined,
    entryScript: "/js/pages/rankings-entry.js",
    meta: {
      title,
      description,
      keywords: ["open source rankings", "best open source apps", "top FOSS software"],
      url,
      jsonLd: {
        "@graph": [
          breadcrumbJsonLd([
            { name: "OpenLib", url: `${siteUrl}/` },
            { name: "Rankings", url }
          ]),
          {
            "@type": "ItemList",
            name: "Top Ranked Open Source Apps",
            numberOfItems: ranked.length,
            itemListElement: ranked.slice(0, 50).map((app, i) => ({
              "@type": "ListItem",
              position: i + 1,
              name: app.name,
              url: `${siteUrl}/app/${encodeURIComponent(app.id)}`
            }))
          }
        ]
      }
    },
    mainHtml
  };
}

function computeTrendingScore(app, period = "week", nowMs = Date.now()) {
  const likes = Number(app?.likes || 0);
  const dislikes = Number(app?.dislikes || 0);
  const views = Number(app?.views || 0);
  const weeklyDl = Number(app?.weeklyDownloads || 0);
  const downloads = Number(app?.downloads || 0);
  const createdMs = Date.parse(app?.createdAt || "") || 0;
  const ageDays = createdMs ? Math.max(0, (nowMs - createdMs) / 86400000) : 90;

  if (period === "today") {
    const recency = ageDays <= 1 ? 60 : ageDays <= 7 ? 20 : 0;
    return weeklyDl * 2 + (likes - dislikes) * 1.5 + views * 0.1 + recency;
  }
  if (period === "month") {
    const recency = ageDays <= 30 ? 35 : 0;
    return (likes * 2 - dislikes) + downloads * 0.25 + views * 0.08 + recency;
  }
  const recency = ageDays <= 7 ? 45 : ageDays <= 14 ? 15 : 0;
  return weeklyDl * 1.5 + (likes * 1.8 - dislikes) + views * 0.09 + recency;
}

function renderTrendingPage({ apps = [], period = "week", siteUrl = BASE_URL } = {}) {
  const activePeriod = ["today", "week", "month"].includes(period) ? period : "week";
  const rankMap = computeRankMap(apps);
  const trending = [...apps]
    .sort((a, b) => computeTrendingScore(b, activePeriod) - computeTrendingScore(a, activePeriod))
    .slice(0, 50);

  const periodLabels = { today: "Today", week: "This Week", month: "This Month" };
  const title = `Trending Open Source Apps (${periodLabels[activePeriod]}) | OpenLib`;
  const description = "Discover rising free and open-source applications gaining downloads, upvotes, and community momentum on OpenLib.";
  const url = `${siteUrl}/trending`;

  const mainHtml = `
    <article class="container seo-page trending-page" id="trending-view">
      <a href="/" class="back-link">${tabIcon("back")} Back to library</a>
      <header class="seo-page-header">
        <h1>Trending Open Source Apps</h1>
        <p>${escHtml(description)}</p>
        <div class="trending-period-tabs" role="tablist" aria-label="Trending window">
          ${["today", "week", "month"].map((p) => `
            <a href="/trending?period=${p}" class="chip-btn trending-period-btn${activePeriod === p ? " active" : ""}" data-period="${p}" role="tab" aria-selected="${activePeriod === p ? "true" : "false"}">${periodLabels[p]}</a>`).join("")}
        </div>
      </header>

      <section aria-label="Trending catalog grid">
        <div class="app-grid" id="trending-grid">
          ${trending.length
            ? trending.map((app, i) => renderAppCard(app, {
              rank: i + 1,
              badge: app.openSourceVerified ? "Verified FOSS" : `#${rankMap.get(app.id) || i + 1} Overall`
            })).join("")
            : `<div class="empty-state"><h3>No trending apps yet</h3><p>Check back soon or browse the main catalog.</p></div>`}
        </div>
      </section>
    </article>`;

  return {
    statusCode: 200,
    usePhase2Shell: true,
    activeNav: "trending",
    totalApps: apps.length || undefined,
    entryScript: "/js/pages/trending-entry.js",
    meta: {
      title,
      description,
      keywords: ["trending open source", "rising foss projects", "popular software alternatives"],
      url,
      jsonLd: {
        "@graph": [
          breadcrumbJsonLd([
            { name: "OpenLib", url: `${siteUrl}/` },
            { name: "Trending", url }
          ]),
          {
            "@type": "ItemList",
            name: "Trending Open Source Apps",
            numberOfItems: trending.length,
            itemListElement: trending.map((app, i) => ({
              "@type": "ListItem",
              position: i + 1,
              name: app.name,
              url: `${siteUrl}/app/${encodeURIComponent(app.id)}`
            }))
          }
        ]
      }
    },
    mainHtml
  };
}

const ROLE_TIERS = [
  {
    id: "user",
    label: "User",
    code: "U",
    badge: "Default tier",
    summary: "Browse the catalog, bookmark apps, vote, submit listings, suggest edits, and leave community reviews."
  },
  {
    id: "contributor",
    label: "Contributor",
    code: "C",
    badge: "Automatic progression",
    summary: "Unlocked via verified account age (30+ days), approved contributions, reputation score, and clean moderation standing."
  },
  {
    id: "maintainer",
    label: "Maintainer",
    code: "M",
    badge: "Application reviewed",
    summary: "Can review incoming app submissions, moderate flagged reviews and reports, and approve community edit requests."
  },
  {
    id: "openlib-team",
    label: "OpenLib Team",
    code: "OL",
    badge: "Stewardship role",
    summary: "Trusted library stewards with moderation audit visibility, edit-request merging, and version restore authority."
  },
  {
    id: "admin",
    label: "Admin",
    code: "A",
    badge: "Platform Governance",
    summary: "Full administrative oversight across user roles, ownership transfers, organization verification, and system config."
  }
];

function renderRolesPage({ apps = [], siteUrl = BASE_URL } = {}) {
  const title = "OpenLib Roles and Achievements | OpenLib";
  const description = "Learn how OpenLib user, contributor, maintainer, and OpenLib Team roles work, track eligibility progress, and apply for trusted roles.";
  const url = `${siteUrl}/roles`;

  const mainHtml = `
    <article class="container seo-page roles-page" id="roles-view">
      <a href="/" class="back-link">${tabIcon("back")} Back to library</a>
      <header class="seo-page-header">
        <h1>OpenLib Roles and Achievements</h1>
        <p>${escHtml(description)}</p>
      </header>

      <section class="surface-panel" id="roles-account-panel" aria-live="polite">
        <div class="roles-account-placeholder">
          <h2>Your Role Progress</h2>
          <p class="muted-note">Sign in to inspect your current tier, achievement eligibility, and role applications.</p>
          <button type="button" class="btn btn-primary" id="roles-signin-btn">${tabIcon("account")} Continue with Google</button>
        </div>
      </section>

      <section aria-labelledby="roles-ladder-heading">
        <h2 id="roles-ladder-heading" class="section-heading">Progression Ladder</h2>
        <div class="roles-grid">
          ${ROLE_TIERS.map((tier, idx) => `
            <div class="surface-panel role-tier-card" data-role-tier="${escAttr(tier.id)}">
              <div class="role-tier-head">
                <span class="role-glyph" aria-hidden="true">${escHtml(tier.code)}</span>
                <div>
                  <h3>${escHtml(tier.label)}</h3>
                  <span class="mono-caption">Tier ${idx + 1} · ${escHtml(tier.badge)}</span>
                </div>
              </div>
              <p class="muted-note">${escHtml(tier.summary)}</p>
            </div>`).join("")}
        </div>
      </section>
    </article>`;

  return {
    statusCode: 200,
    usePhase2Shell: true,
    activeNav: "roles",
    totalApps: apps.length || undefined,
    entryScript: "/js/pages/roles-entry.js",
    meta: {
      title,
      description,
      keywords: ["openlib roles", "contributor roles", "open source maintainer"],
      url,
      jsonLd: {
        "@graph": [
          breadcrumbJsonLd([
            { name: "OpenLib", url: `${siteUrl}/` },
            { name: "Roles", url }
          ]),
          {
            "@type": "WebPage",
            "@id": `${url}#webpage`,
            name: "OpenLib Roles and Achievements",
            url,
            description,
            isPartOf: { "@id": `${siteUrl}/#website` }
          }
        ]
      }
    },
    mainHtml
  };
}

module.exports = {
  renderAppPage,
  renderComparePage,
  renderRankingsPage,
  renderTrendingPage,
  renderRolesPage,
  computeTrendingScore
};
