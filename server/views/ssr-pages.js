const {
  BASE_URL,
  GITHUB_URL,
  OG_IMAGE,
  SEO_TOPIC_PAGES,
  SEO_TOPIC_BY_SLUG,
  escHtml,
  escAttr,
  escUrl,
  slugify,
  truncate,
  titleCaseFromSlug,
  categoryDisplayText,
  getAlternativeTargets,
  formatAlternativeTargets,
  matchesAlternativeSlug,
  getAlternativeLabelForSlug,
  getAlternativeTargetsForSlug,
  breadcrumbJsonLd,
  alternativeTargetsJsonLd,
  collectionJsonLd,
  renderPolicyText
} = require("../shared/seo");
const {
  ALLOWED_PLATFORMS,
  DEFAULT_PAGE_SIZE,
  computeRankMap,
  filterApps,
  sortApps,
  computeFacets
} = require("../shared/discovery");
const { renderAppCard, iconImg } = require("./components/app-card");

function buildQueryHref(overrides = {}, current = {}) {
  const merged = { ...current, ...overrides };
  const qs = new URLSearchParams();
  if (merged.q) qs.set("q", merged.q);
  if (merged.category && merged.category !== "All") qs.set("category", merged.category);
  if (merged.subcategory && merged.subcategory !== "All") qs.set("subcategory", merged.subcategory);
  if (merged.platform && merged.platform !== "All") qs.set("platform", merged.platform);
  if (merged.verified) qs.set("verified", "true");
  if (merged.sort && merged.sort !== "popular") qs.set("sort", merged.sort);
  if (merged.page && merged.page > 1) qs.set("page", String(merged.page));
  const str = qs.toString();
  return str ? `/?${str}` : "/";
}

function renderDiscoveryPagination({ page, totalPages, total, pageSize, params }) {
  if (total <= pageSize) return "";
  const shownEnd = Math.min(page * pageSize, total);
  const hasMore = shownEnd < total;
  const pageButtons = [];
  const startPage = Math.max(1, page - 2);
  const endPage = Math.min(totalPages, page + 2);
  for (let p = startPage; p <= endPage; p += 1) {
    const active = p === page;
    pageButtons.push(
      `<a href="${escAttr(buildQueryHref({ page: p }, params))}" class="btn btn-sm ${active ? "btn-primary" : "btn-secondary"}" data-page="${p}"${active ? ' aria-current="page"' : ""}>${p}</a>`
    );
  }

  return `
    <div class="pagination-bar" id="pagination-bar" aria-label="Catalog pagination">
      <div class="pagination-pages">
        ${page > 1 ? `<a href="${escAttr(buildQueryHref({ page: page - 1 }, params))}" class="btn btn-secondary btn-sm" data-page="${page - 1}">← Previous</a>` : ""}
        ${pageButtons.join("")}
        ${page < totalPages ? `<a href="${escAttr(buildQueryHref({ page: page + 1 }, params))}" class="btn btn-secondary btn-sm" data-page="${page + 1}">Next →</a>` : ""}
      </div>
      ${hasMore ? `<button type="button" class="btn btn-secondary" id="load-more-btn" data-next-page="${page + 1}">Load ${Math.min(pageSize, total - shownEnd)} more</button>` : ""}
    </div>`;
}

function renderHomePage({ apps = [], params = {}, siteUrl = BASE_URL, config = {} } = {}) {
  const rankMap = computeRankMap(apps);
  const filtered = filterApps(apps, params);
  const sorted = sortApps(filtered, params.sort || "popular", params.q || "");
  const facets = computeFacets(apps, params);

  const pageSize = params.limit || DEFAULT_PAGE_SIZE;
  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(Math.max(1, params.page || 1), totalPages);
  const offset = (currentPage - 1) * pageSize;
  const pageItems = sorted.slice(offset, offset + pageSize);

  const hasFilters = Boolean(
    params.q
    || (params.category && params.category !== "All")
    || (params.subcategory && params.subcategory !== "All")
    || (params.platform && params.platform !== "All")
    || params.verified
    || (params.sort && params.sort !== "popular")
    || currentPage > 1
  );

  const title = params.q
    ? `Search: ${params.q} | OpenLib`
    : "OpenLib — Open Source App Library";
  const description = "Discover free, open-source alternatives to popular apps. Compare FOSS software, read community reviews, and find the best free alternatives to Photoshop, Office, and more.";
  const keywords = ["open source", "free software", "FOSS", "app library", "software alternatives", "open-source apps", "Linux apps", "free alternatives"];
  const url = `${siteUrl}/`;

  const jsonLd = {
    "@graph": [
      {
        "@type": "WebApplication",
        "@id": `${siteUrl}/#app`,
        name: "OpenLib",
        url,
        description: "A curated open-source app library. Discover, rate, and explore the best free and open-source software alternatives.",
        applicationCategory: "DeveloperApplication",
        operatingSystem: "All",
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        author: { "@id": `${siteUrl}/#organization` }
      }
    ]
  };

  const categoryChips = [
    `<a href="${escAttr(buildQueryHref({ category: "All", subcategory: "All", page: 1 }, params))}" class="chip-btn category-chip${!params.category || params.category === "All" ? " active" : ""}" data-category="All">All <span class="chip-count">${facets.totalQueryPool}</span></a>`,
    ...facets.categories.map((cat) => {
      const isActive = params.category === cat.name;
      return `<a href="${escAttr(buildQueryHref({ category: cat.name, subcategory: "All", page: 1 }, params))}" class="chip-btn category-chip${isActive ? " active" : ""}" data-category="${escAttr(cat.name)}">${escHtml(cat.name)} <span class="chip-count">${cat.count}</span></a>`;
    })
  ].join("");

  const subcategoryRow = (params.category && params.category !== "All" && facets.subcategories.length)
    ? `<div class="facet-row" id="subcategory-facet-row">
        <span class="facet-label">Subcategory</span>
        <div class="facet-scroll" role="group" aria-label="Subcategory filters">
          <a href="${escAttr(buildQueryHref({ subcategory: "All", page: 1 }, params))}" class="chip-btn subcategory-chip${!params.subcategory || params.subcategory === "All" ? " active" : ""}" data-subcategory="All">All</a>
          ${facets.subcategories.map((sub) => {
            const isActive = params.subcategory === sub.name;
            return `<a href="${escAttr(buildQueryHref({ subcategory: sub.name, page: 1 }, params))}" class="chip-btn subcategory-chip${isActive ? " active" : ""}" data-subcategory="${escAttr(sub.name)}">${escHtml(sub.name)} <span class="chip-count">${sub.count}</span></a>`;
          }).join("")}
        </div>
      </div>`
    : `<div class="facet-row" id="subcategory-facet-row" hidden></div>`;

  const platformChips = [
    `<a href="${escAttr(buildQueryHref({ platform: "All", page: 1 }, params))}" class="chip-btn platform-chip${!params.platform || params.platform === "All" ? " active" : ""}" data-platform="All">All platforms</a>`,
    ...ALLOWED_PLATFORMS.map((plat) => {
      const isActive = params.platform === plat;
      const count = facets.platforms.find((p) => p.name === plat)?.count || 0;
      return `<a href="${escAttr(buildQueryHref({ platform: plat, page: 1 }, params))}" class="chip-btn platform-chip${isActive ? " active" : ""}" data-platform="${escAttr(plat)}">${escHtml(plat)} <span class="chip-count">${count}</span></a>`;
    })
  ].join("");

  const sortOptions = [
    { value: "popular", label: "Most Popular" },
    { value: "rating", label: "Top Rated" },
    { value: "views", label: "Most Viewed" },
    { value: "newest", label: "Newest" },
    { value: "name", label: "Name (A–Z)" }
  ].map((opt) => `<option value="${opt.value}"${(params.sort || "popular") === opt.value ? " selected" : ""}>${opt.label}</option>`).join("");

  const gridHtml = pageItems.length
    ? pageItems.map((app, i) => renderAppCard(app, { rank: rankMap.get(app.id) || null, priority: i < 4 })).join("")
    : `<div class="empty-state">
        ${iconImg("search")}
        <h2>No matching open-source apps found</h2>
        <p>Try broadening your search keywords, switching platforms, or clearing active filters.</p>
        <a href="/" class="btn btn-primary" id="clear-filters-btn">Reset all filters</a>
      </div>`;

  const collectionsHtml = SEO_TOPIC_PAGES.map((topic) => `
    <a href="/${escAttr(topic.slug)}" class="collection-card">
      <span class="collection-card-title">${escHtml(topic.h1)}</span>
      <span class="collection-card-desc">${escHtml(truncate(topic.description, 110))}</span>
    </a>`).join("");

  const activeTags = [];
  if (params.q) activeTags.push(`Query: "${escHtml(params.q)}"`);
  if (params.category && params.category !== "All") activeTags.push(`Category: ${escHtml(params.category)}`);
  if (params.subcategory && params.subcategory !== "All") activeTags.push(`Subcategory: ${escHtml(params.subcategory)}`);
  if (params.platform && params.platform !== "All") activeTags.push(`Platform: ${escHtml(params.platform)}`);
  if (params.verified) activeTags.push("Verified FOSS only");

  const mainHtml = `
    <section class="discovery-band" aria-label="Search and filter open-source software">
      <div class="container">
        <div class="discovery-hero-head">
          <div>
            <h1 class="discovery-title">The open-source app library</h1>
            <p class="discovery-subtitle">Discover free, privacy-respecting alternatives to proprietary software with transparent licenses, install commands, and community reviews.</p>
          </div>
        </div>

        <form action="/" method="get" class="discovery-search-row" id="discovery-form" role="search">
          <div class="search-combobox" id="search-combobox">
            <div class="search-input-shell">
              ${iconImg("search")}
              <label for="search-input" class="sr-only">Search open-source apps</label>
              <input
                type="search"
                id="search-input"
                name="q"
                class="search-field"
                value="${escAttr(params.q || "")}"
                placeholder="Search apps, proprietary alternatives (e.g. Photoshop), licenses, tags…"
                autocomplete="off"
                spellcheck="false"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded="false"
                aria-controls="search-suggestions"
                aria-activedescendant=""
              >
              <button type="button" class="search-clear-btn" id="search-clear-btn" aria-label="Clear search"${params.q ? "" : " hidden"}>${iconImg("x")}</button>
              <kbd class="search-kbd" aria-hidden="true">/</kbd>
            </div>
            <div id="search-suggestions" class="search-suggestions" role="listbox" aria-label="Search suggestions" hidden></div>
          </div>

          <div class="sort-control">
            <label for="sort-select">Sort by</label>
            <select id="sort-select" name="sort" class="field-select">
              ${sortOptions}
            </select>
          </div>
        </form>

        <div class="facets-bar" id="facets-bar">
          <div class="facet-row">
            <span class="facet-label">Category</span>
            <div class="facet-scroll" id="category-filters" role="group" aria-label="Category filters">
              ${categoryChips}
            </div>
          </div>
          ${subcategoryRow}
          <div class="facet-row">
            <span class="facet-label">Platform</span>
            <div class="facet-scroll" id="platform-filters" role="group" aria-label="Platform filters">
              ${platformChips}
              <label class="verified-switch">
                <input type="checkbox" id="verified-toggle" name="verified" value="true"${params.verified ? " checked" : ""}>
                <span>Verified FOSS</span>
              </label>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="catalog-section container" aria-label="Software catalog">
      <div class="results-bar">
        <p class="results-summary" id="results-count" aria-live="polite">
          Showing <strong>${pageItems.length}</strong> of <strong>${total}</strong> apps${total !== apps.length ? ` (${apps.length} total)` : ""}
        </p>
        <div class="active-filters-bar" id="active-filters-bar">
          ${activeTags.map((t) => `<span class="badge-pill">${t}</span>`).join("")}
          ${hasFilters ? `<a href="/" class="btn btn-ghost btn-sm" id="reset-filters-link">Clear filters</a>` : ""}
        </div>
      </div>

      <div id="app-grid" class="app-grid" role="list">
        ${gridHtml}
      </div>

      <div id="pagination-container">
        ${renderDiscoveryPagination({ page: currentPage, totalPages, total, pageSize, params })}
      </div>

      ${config?.adsEnabled ? "<!-- openlib-ad-slot:home-banner -->" : ""}

      <section class="collections-section" aria-label="Curated open-source collections">
        <h2 class="section-heading">Explore curated collections</h2>
        <div class="collections-grid">
          ${collectionsHtml}
        </div>
      </section>
    </section>`;

  return {
    usePhase2Shell: true,
    statusCode: 200,
    activeNav: "explore",
    totalApps: apps.length,
    meta: {
      title,
      description,
      keywords,
      url,
      robots: hasFilters ? "noindex, follow" : "index, follow, max-snippet:-1, max-image-preview:large",
      type: "website",
      jsonLd
    },
    mainHtml,
    entryScript: "/js/pages/discovery-entry.js"
  };
}

function renderCollectionPage({ kind, slug, apps = [], siteUrl = BASE_URL, config = {} } = {}) {
  let page = null;
  let pageApps = [];

  if (kind === "topic") {
    const topic = SEO_TOPIC_BY_SLUG.get(slug);
    if (!topic) return renderNotFoundPage({ urlPath: `/${slug}`, siteUrl });
    pageApps = apps.filter(topic.match);
    if (!pageApps.length) pageApps = apps.slice(0, 12);
    page = {
      path: `/${topic.slug}`,
      title: topic.title,
      h1: topic.h1,
      description: topic.description,
      keywords: topic.keywords
    };
  } else if (kind === "category") {
    pageApps = apps.filter((app) => slugify(app.category) === slug);
    const label = pageApps[0]?.category || titleCaseFromSlug(slug);
    page = {
      path: `/category/${slug}`,
      title: `${label} Open Source Apps and Alternatives | OpenLib`,
      h1: `${label} open-source apps`,
      description: `Browse ${label.toLowerCase()} open-source apps and free software alternatives on OpenLib.`,
      keywords: [`open source ${label.toLowerCase()} apps`, `${label.toLowerCase()} software alternatives`, `free ${label.toLowerCase()} software`]
    };
  } else if (kind === "tag") {
    pageApps = apps.filter((app) => (app.tags || []).some((tag) => slugify(tag) === slug));
    const label = titleCaseFromSlug(slug);
    page = {
      path: `/tag/${slug}`,
      title: `${label} Open Source Software | OpenLib`,
      h1: `${label} software`,
      description: `Discover open-source software tagged ${label.toLowerCase()} on OpenLib, with app details, alternatives, platforms, licenses, and source links.`,
      keywords: [`${label.toLowerCase()} open source software`, `${label.toLowerCase()} apps`]
    };
  } else if (kind === "alternative") {
    pageApps = apps.filter((app) => matchesAlternativeSlug(app, slug) || slugify(app.alternative) === slug);
    const label = getAlternativeLabelForSlug(pageApps, slug);
    const alternativeTargets = getAlternativeTargetsForSlug(pageApps, slug);
    page = {
      path: `/alternatives/${slug}`,
      title: `Open Source Alternatives to ${label} | OpenLib`,
      h1: `Open source alternatives to ${label}`,
      description: `Compare free and open-source alternatives to ${label} on OpenLib.`,
      keywords: alternativeTargets.length
        ? alternativeTargets.map((target) => `alternative to ${target}`)
        : [`open source alternative to ${label}`, `free ${label} alternative`, `${label} alternatives`],
      alternativeTargets
    };
  }

  if (!page || (apps.length > 0 && !pageApps.length && kind !== "topic")) {
    return renderNotFoundPage({ urlPath: page?.path || `/${kind}/${slug}`, siteUrl });
  }

  const rankMap = computeRankMap(apps);
  const url = `${siteUrl}${page.path}`;
  const cardsHtml = pageApps.length
    ? pageApps.slice(0, 100).map((app, i) => renderAppCard(app, { rank: rankMap.get(app.id) || null, priority: i < 4 })).join("")
    : `<div class="empty-state"><h2>No matching apps yet</h2><p>Browse all open-source software in the <a href="/">main library</a>.</p></div>`;

  const relatedTopics = SEO_TOPIC_PAGES
    .filter((topic) => `/${topic.slug}` !== page.path)
    .map((topic) => `
      <a href="/${escAttr(topic.slug)}" class="collection-card">
        <span class="collection-card-title">${escHtml(topic.h1)}</span>
        <span class="collection-card-desc">${escHtml(truncate(topic.description, 100))}</span>
      </a>`).join("");

  const mainHtml = `
    <div class="container seo-page">
      <a href="/" class="back-link">← Back to library</a>
      <header class="seo-page-header">
        <h1>${escHtml(page.h1)}</h1>
        <p>${escHtml(page.description)}</p>
        <div class="seo-keywords" aria-label="Collection metadata">
          <span class="badge-pill">${pageApps.length} ${pageApps.length === 1 ? "app" : "apps"}</span>
          ${page.keywords.slice(0, 4).map((kw) => `<span class="badge-pill">${escHtml(kw)}</span>`).join("")}
        </div>
      </header>

      <section aria-label="Recommended applications">
        <h2 class="section-heading">Recommended Apps</h2>
        <div class="app-grid" role="list">
          ${cardsHtml}
        </div>
      </section>

      ${config?.adsEnabled ? "<!-- openlib-ad-slot:category-banner -->" : ""}

      <section class="collections-section" aria-label="Related collections">
        <h2 class="section-heading">Related Collections</h2>
        <div class="collections-grid">
          ${relatedTopics}
        </div>
      </section>
    </div>`;

  return {
    usePhase2Shell: true,
    statusCode: 200,
    activeNav: "explore",
    totalApps: apps.length,
    meta: {
      title: page.title,
      description: page.description,
      keywords: page.keywords,
      url,
      type: "website",
      jsonLd: collectionJsonLd({
        url,
        name: page.h1,
        description: page.description,
        apps: pageApps,
        about: page.alternativeTargets?.length ? alternativeTargetsJsonLd(page.alternativeTargets) : undefined,
        siteUrl
      })
    },
    mainHtml,
    entryScript: "/js/pages/collection-entry.js"
  };
}

function renderPolicyPage({ kind, policyText = "", siteUrl = BASE_URL } = {}) {
  const isPrivacy = kind === "privacy";
  const pathName = isPrivacy ? "/privacy" : "/terms";
  const title = isPrivacy ? "Privacy Policy | OpenLib" : "Terms and Conditions | OpenLib";
  const h1 = isPrivacy ? "Privacy Policy" : "Terms and Conditions";
  const description = isPrivacy
    ? "Read OpenLib's privacy policy for app discovery, submissions, account data, analytics, and community features."
    : "Read OpenLib's terms and conditions for app submissions, reviews, community use, ownership, and acceptable behavior.";
  const url = `${siteUrl}${pathName}`;
  const policyFile = isPrivacy ? "/privacy.txt" : "/terms.txt";

  const mainHtml = `
    <div class="container seo-page">
      <a href="/" class="back-link">← Back to library</a>
      <header class="seo-page-header">
        <h1>${h1}</h1>
        <p>${escHtml(description)}</p>
      </header>
      <article class="policy-text">
        ${policyText ? renderPolicyText(policyText) : "<p>Policy text is currently unavailable.</p>"}
      </article>
      <p>Plain text: <a href="${policyFile}">${isPrivacy ? "privacy.txt" : "terms.txt"}</a></p>
    </div>`;

  return {
    usePhase2Shell: true,
    statusCode: 200,
    activeNav: "",
    meta: {
      title,
      description,
      keywords: [isPrivacy ? "privacy policy" : "terms and conditions", "openlib policy"],
      url,
      jsonLd: {
        "@graph": [
          breadcrumbJsonLd([
            { name: "OpenLib", url: `${siteUrl}/` },
            { name: h1, url }
          ]),
          {
            "@type": "WebPage",
            "@id": `${url}#webpage`,
            name: h1,
            url,
            description,
            isPartOf: { "@id": `${siteUrl}/#website` }
          }
        ]
      }
    },
    mainHtml,
    entryScript: "/js/pages/collection-entry.js"
  };
}

function renderNotFoundPage({
  urlPath = "/404",
  siteUrl = BASE_URL,
  title = "Page Not Found | OpenLib",
  description = "This OpenLib page could not be found."
} = {}) {
  const url = `${siteUrl}${urlPath}`;
  return {
    usePhase2Shell: true,
    statusCode: 404,
    activeNav: "",
    noindex: true,
    meta: {
      title,
      description,
      keywords: ["open source apps", "page not found"],
      url,
      robots: "noindex, follow",
      jsonLd: breadcrumbJsonLd([
        { name: "OpenLib", url: `${siteUrl}/` },
        { name: "Page Not Found", url }
      ])
    },
    mainHtml: `
      <div class="container seo-page">
        <div class="empty-state">
          <h1>Page not found</h1>
          <p>This OpenLib page is not available. Explore the software library or browse open-source collections.</p>
          <div style="display:flex;gap:12px;flex-wrap:wrap;justify-content:center">
            <a href="/" class="btn btn-primary">Explore OpenLib</a>
            <a href="/open-source-alternatives" class="btn btn-secondary">Browse Alternatives</a>
          </div>
        </div>
      </div>`,
    entryScript: "/js/pages/collection-entry.js"
  };
}

// Phase 3 views delegated cleanly to ./phase3-pages.js (module.exports)


function renderTeamPage({ siteUrl = BASE_URL } = {}) {
  const title = "OpenLib Team | Open Source Software Curation";
  const description = "Meet the OpenLib team and learn how OpenLib curates open-source software alternatives, reviews submissions, and maintains the app library.";
  const url = `${siteUrl}/team`;
  return {
    statusCode: 200,
    activeViewId: "team-view",
    meta: {
      title,
      description,
      keywords: ["openlib team", "open source software curation", "openlib maintainers"],
      url,
      jsonLd: {
        "@graph": [
          breadcrumbJsonLd([
            { name: "OpenLib", url: `${siteUrl}/` },
            { name: "Team", url }
          ]),
          {
            "@type": "AboutPage",
            "@id": `${url}#webpage`,
            name: "OpenLib Team",
            url,
            description,
            isPartOf: { "@id": `${siteUrl}/#website` }
          }
        ]
      }
    },
    viewHtml: `
      <article class="team-page">
        <a href="/" class="back-link">← Back to library</a>
        <h1>OpenLib Team</h1>
        <p>${escHtml(description)}</p>
        <p><a href="${GITHUB_URL}" target="_blank" rel="noopener">Contribute on GitHub</a></p>
      </article>`
  };
}

function renderAppShellViewPage({ activeViewId, title, description, urlPath, noindex = false, siteUrl = BASE_URL } = {}) {
  const url = `${siteUrl}${urlPath}`;
  return {
    statusCode: 200,
    activeViewId,
    noindex,
    meta: {
      title,
      description,
      url,
      robots: noindex ? "noindex, nofollow" : "index, follow, max-snippet:-1, max-image-preview:large",
      jsonLd: breadcrumbJsonLd([
        { name: "OpenLib", url: `${siteUrl}/` },
        { name: title.replace(/\s*\|\s*OpenLib$/, ""), url }
      ])
    },
    viewHtml: `<div class="detail-loading">Loading…</div>`
  };
}

const {
  renderAppPage,
  renderComparePage,
  renderRankingsPage,
  renderTrendingPage,
  renderRolesPage
} = require("./phase3-pages");

module.exports = {
  renderHomePage,
  renderAppPage,
  renderCollectionPage,
  renderComparePage,
  renderRankingsPage,
  renderTrendingPage,
  renderRolesPage,
  renderTeamPage,
  renderPolicyPage,
  renderAppShellViewPage,
  renderNotFoundPage
};
