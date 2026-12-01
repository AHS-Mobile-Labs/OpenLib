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

// ── Legacy-Compatible SSR Renderers for Phase 3/4 Views ─────────────────────
function renderAppList(apps) {
  if (!apps.length) return `<p class="ssr-empty">No matching apps are available yet.</p>`;
  return `<ol class="ssr-app-list">
    ${apps.slice(0, 100).map((app) => {
      const altTargets = getAlternativeTargets(app);
      const altLinks = altTargets
        .map((target) => `<a href="/alternatives/${escAttr(slugify(target))}">Alternative to ${escHtml(target)}</a>`)
        .join(" · ");
      return `<li>
        <a href="/app/${escAttr(encodeURIComponent(app.id))}"><strong>${escHtml(app.name)}</strong></a>
        ${altLinks ? ` — ${altLinks}` : ""}
        ${app.category ? ` in <a href="/category/${escAttr(slugify(app.category))}">${escHtml(categoryDisplayText(app))}</a>` : ""}
        <p>${escHtml(truncate(app.description || app.uses || "", 145))}</p>
      </li>`;
    }).join("")}
  </ol>`;
}

function renderRelatedCollectionLinks(apps, currentPath = "") {
  const categories = [...new Set(apps.map((app) => app.category).filter(Boolean))]
    .sort()
    .slice(0, 12)
    .map((category) => ({ href: `/category/${slugify(category)}`, label: `${category} apps` }));
  const topics = SEO_TOPIC_PAGES.map((topic) => ({ href: `/${topic.slug}`, label: topic.h1 }));
  const links = [...topics, ...categories].filter((link) => link.href !== currentPath);
  return `<section class="ssr-related"><h2>Related Collections</h2><p>${links.slice(0, 18).map((link) => `<a href="${escAttr(link.href)}">${escHtml(link.label)}</a>`).join(" · ")}</p></section>`;
}

function renderAppPage({ app, appId, subView = "", siteUrl = BASE_URL } = {}) {
  if (!app) {
    return renderNotFoundPage({ urlPath: `/app/${encodeURIComponent(appId)}`, siteUrl, title: "App Not Found | OpenLib", description: "This OpenLib app listing could not be found." });
  }

  const alternativeTargets = getAlternativeTargets(app);
  const alt = formatAlternativeTargets(app, "");
  const suffix = subView === "reviews" ? "Reviews — " : subView === "edit-requests" ? "Edit Requests — " : subView === "versions" ? "Version History — " : "";
  let title;
  let description;
  if (alt) {
    title = `${suffix}${app.name} — Free Open Source Alternative to ${alt} | OpenLib`;
    description = truncate(`${app.name} is a free, open-source alternative to ${alt}. ${app.description || app.uses || ""}`);
  } else {
    const cat = categoryDisplayText(app) || "Software";
    title = `${suffix}${app.name} — Free & Open Source ${cat} | OpenLib`;
    description = truncate(`${app.name} is a free, open-source ${cat.toLowerCase()}. ${app.description || app.uses || ""}`);
  }

  const keywords = [
    app.name,
    `${app.name} open source`,
    `${app.name} download`,
    `${app.name} alternative`,
    ...alternativeTargets.map((target) => `alternative to ${target}`),
    ...(app.tags || []),
    app.category,
    app.subcategory,
    "free software",
    "FOSS"
  ].filter(Boolean);

  const canonicalAppUrl = `${siteUrl}/app/${encodeURIComponent(app.id)}`;
  const categoryUrl = `${siteUrl}/category/${slugify(app.category || "apps")}`;

  const jsonLd = {
    "@graph": [
      breadcrumbJsonLd([
        { name: "OpenLib", url: `${siteUrl}/` },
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

  const platforms = (app.platforms || []).join(", ");
  const features = (app.features || []).map((f) => `<li>${escHtml(f)}</li>`).join("");
  const tags = (app.tags || []).map((t) => `<a href="/tag/${escAttr(slugify(t))}">${escHtml(t)}</a>`).join(" · ");
  const installs = (app.installMethods || [])
    .map((m) => `<li><strong>${escHtml(m.label)}</strong>: <code>${escHtml(m.command)}</code></li>`)
    .join("");
  const alternativeList = alternativeTargets
    .map((target) => `<li><a href="/alternatives/${escAttr(slugify(target))}">${escHtml(target)}</a></li>`)
    .join("");

  const bodyHtml = `
    <article class="detail-page ssr-detail-article">
      <a href="/" class="back-link">← Back to library</a>
      <h1>${escHtml(app.name)}</h1>
      ${app.logo ? `<p><img src="${escUrl(app.logo)}" alt="${escAttr(app.name)} logo" width="96" height="96" loading="eager"></p>` : ""}
      ${alternativeList ? `<section><h2>Alternative To</h2><ul>${alternativeList}</ul></section>` : ""}
      <p>${escHtml(app.description || `${app.name} is a free and open-source software listing on OpenLib.`)}</p>
      ${app.fullDescription ? `<section><h2>About ${escHtml(app.name)}</h2><p>${escHtml(app.fullDescription)}</p></section>` : ""}
      ${features ? `<section><h2>Key Features</h2><ul>${features}</ul></section>` : ""}
      ${platforms ? `<section><h2>Available Platforms</h2><p>${escHtml(platforms)}</p></section>` : ""}
      ${installs ? `<section><h2>Installation</h2><ul>${installs}</ul></section>` : ""}
      ${app.systemRequirements ? `<section><h2>System Requirements</h2><pre>${escHtml(app.systemRequirements)}</pre></section>` : ""}
      ${tags ? `<section><h2>Tags</h2><p>${tags}</p></section>` : ""}
    </article>`;

  return {
    statusCode: 200,
    activeViewId: "detail-view",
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
    viewHtml: bodyHtml
  };
}

function renderComparePage({ compareSlug, apps = [], siteUrl = BASE_URL } = {}) {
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

  const nameA = appA ? appA.name : titleCaseFromSlug(slugA);
  const nameB = appB ? appB.name : titleCaseFromSlug(slugB);
  const title = `${nameA} vs ${nameB}: Open Source Alternative Comparison | OpenLib`;
  const description = `Compare ${nameA} vs ${nameB}. Detailed side-by-side breakdown of open source features, privacy, pricing, offline access, and software licensing.`;
  const url = `${siteUrl}/compare/${slugA}-vs-${slugB}`;

  const bodyHtml = `
    <article class="seo-page compare-prerender">
      <a href="/" class="back-link">← Back to library</a>
      <header class="seo-page-header">
        <h1>${escHtml(nameA)} vs ${escHtml(nameB)}</h1>
        <p>${escHtml(description)}</p>
      </header>
      <section class="compare-cards">
        <div class="compare-card">
          <h2>${escHtml(nameA)} (Open Source)</h2>
          <p><strong>License:</strong> ${escHtml(appA?.license || "Open Source")}</p>
          <p><strong>Platforms:</strong> ${escHtml((appA?.platforms || []).join(", ") || "Cross-platform")}</p>
          <p>${escHtml(appA?.description || appA?.uses || "")}</p>
          ${appA ? `<p><a href="/app/${escAttr(encodeURIComponent(appA.id))}">View ${escHtml(nameA)} Listing</a></p>` : ""}
        </div>
        <div class="compare-card">
          <h2>${escHtml(nameB)} ${appB ? "(Open Source)" : "(Proprietary)"}</h2>
          <p><strong>License:</strong> ${escHtml(appB?.license || "Proprietary / Closed Source")}</p>
          <p><strong>Platforms:</strong> ${escHtml((appB?.platforms || []).join(", ") || "Various")}</p>
          <p>${escHtml(appB?.description || `Proprietary software commonly replaced by ${nameA}.`)}</p>
          ${appB ? `<p><a href="/app/${escAttr(encodeURIComponent(appB.id))}">View ${escHtml(nameB)} Details</a></p>` : `<p><a href="/alternatives/${escAttr(slugB)}">Explore all alternatives to ${escHtml(nameB)}</a></p>`}
        </div>
      </section>
      ${renderRelatedCollectionLinks(apps, `/compare/${slugA}-vs-${slugB}`)}
    </article>`;

  return {
    statusCode: 200,
    activeViewId: "seo-view",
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
    viewHtml: bodyHtml
  };
}

function renderRankingsPage({ apps = [], siteUrl = BASE_URL } = {}) {
  const ranked = [...apps].sort((a, b) => {
    const scoreA = (a.likes || 0) - (a.dislikes || 0) + (a.views || 0) / 10;
    const scoreB = (b.likes || 0) - (b.dislikes || 0) + (b.views || 0) / 10;
    return scoreB - scoreA;
  });
  const title = "Top Ranked Open Source Apps | OpenLib";
  const description = "Discover the highest-rated free and open-source apps ranked by the OpenLib community. Find the best FOSS alternatives.";
  const url = `${siteUrl}/rankings`;

  return {
    statusCode: 200,
    activeViewId: "rankings-view",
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
    viewHtml: `
      <div class="rankings-page">
        <a href="/" class="back-link">← Back to library</a>
        <h1 class="rankings-title">Top Ranked Open Source Apps</h1>
        <p class="rankings-subtitle">${escHtml(description)}</p>
        ${renderAppList(ranked)}
      </div>`
  };
}

function renderTrendingPage({ apps = [], siteUrl = BASE_URL } = {}) {
  const trending = [...apps].sort((a, b) => (b.views || 0) - (a.views || 0));
  const title = "Trending Open Source Apps This Week | OpenLib";
  const description = "See which free and open-source apps are trending this week on OpenLib. Discover popular FOSS alternatives.";
  const url = `${siteUrl}/trending`;

  return {
    statusCode: 200,
    activeViewId: "trending-view",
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
            itemListElement: trending.slice(0, 50).map((app, i) => ({
              "@type": "ListItem",
              position: i + 1,
              name: app.name,
              url: `${siteUrl}/app/${encodeURIComponent(app.id)}`
            }))
          }
        ]
      }
    },
    viewHtml: `
      <div class="trending-page">
        <a href="/" class="back-link">← Back to library</a>
        <h1>Trending Open Source Apps</h1>
        <p>${escHtml(description)}</p>
        ${renderAppList(trending.slice(0, 50))}
      </div>`
  };
}

function renderRolesPage({ siteUrl = BASE_URL } = {}) {
  const title = "OpenLib Roles and Achievements | OpenLib";
  const description = "Learn how OpenLib user, contributor, maintainer, and OpenLib Team roles work, track achievement progress, and apply for trusted roles.";
  const url = `${siteUrl}/roles`;
  return {
    statusCode: 200,
    activeViewId: "roles-view",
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
    viewHtml: `
      <article class="roles-page">
        <a href="/" class="back-link">← Back to library</a>
        <h1>OpenLib Roles and Achievements</h1>
        <p>${escHtml(description)}</p>
        <ul>
          <li>User: browse, review, rate, and submit open-source software.</li>
          <li>Contributor: earned through verified account history, reputation, approved submissions, and a clean moderation record.</li>
          <li>Maintainer and OpenLib Team: reviewed by humans for trusted moderation and library stewardship.</li>
        </ul>
      </article>`
  };
}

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
