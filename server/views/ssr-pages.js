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

function renderHomePage({ apps = [], siteUrl = BASE_URL } = {}) {
  const topApps = [...apps].sort((a, b) => (b.likes || 0) - (a.likes || 0)).slice(0, 16);
  const categories = [...new Set(apps.map((a) => a.category).filter(Boolean))].sort();
  const title = "OpenLib — Open Source App Library";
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

  const ssrGridHtml = topApps.length
    ? topApps.map((app) => `
      <article class="app-card ssr-card" data-id="${escAttr(app.id)}" role="listitem">
        <div class="card-top">
          <div class="app-header-text">
            <a class="app-name app-link" href="/app/${escAttr(encodeURIComponent(app.id))}">${escHtml(app.name)}</a>
            ${app.category ? `<a class="app-category" href="/category/${escAttr(slugify(app.category))}">${escHtml(categoryDisplayText(app))}</a>` : ""}
          </div>
        </div>
        <p class="app-description">${escHtml(truncate(app.description || app.uses || "", 140))}</p>
      </article>`).join("")
    : "";

  const categoryNavHtml = categories.length
    ? `<nav class="ssr-category-index" aria-label="Software categories">${categories.map((c) => `<a href="/category/${escAttr(slugify(c))}">${escHtml(c)}</a>`).join(" · ")}</nav>`
    : "";

  return {
    statusCode: 200,
    activeViewId: "home-view",
    meta: { title, description, keywords, url, type: "website", jsonLd },
    homeGridHtml: ssrGridHtml,
    homeCategoryHtml: categoryNavHtml
  };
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
  const useCases = [
    app.uses,
    alternativeTargets.length ? `${app.name} is useful when you want an open-source alternative to ${alt}.` : "",
    app.category ? `It belongs to the ${categoryDisplayText(app)} category on OpenLib.` : "",
    platforms ? `It supports ${platforms}.` : ""
  ].filter(Boolean);
  const alternativeList = alternativeTargets
    .map((target) => `<li><a href="/alternatives/${escAttr(slugify(target))}">${escHtml(target)}</a></li>`)
    .join("");
  const relatedTopics = SEO_TOPIC_PAGES
    .filter((topic) => topic.match(app))
    .slice(0, 4)
    .map((topic) => `<a href="/${escAttr(topic.slug)}">${escHtml(topic.h1)}</a>`)
    .join(" · ");

  const bodyHtml = `
    <article class="detail-page ssr-detail-article">
      <a href="/" class="back-link">← Back to library</a>
      <h1>${escHtml(app.name)}</h1>
      ${app.logo ? `<p><img src="${escUrl(app.logo)}" alt="${escAttr(app.name)} logo" width="96" height="96" loading="eager"></p>` : ""}
      ${alternativeList ? `<section><h2>Alternative To</h2><ul>${alternativeList}</ul></section>` : ""}
      <p>${escHtml(app.description || `${app.name} is a free and open-source software listing on OpenLib.`)}</p>
      ${app.fullDescription ? `<section><h2>About ${escHtml(app.name)}</h2><p>${escHtml(app.fullDescription)}</p></section>` : ""}
      ${useCases.length ? `<section><h2>Use Cases</h2><ul>${useCases.map((item) => `<li>${escHtml(item)}</li>`).join("")}</ul></section>` : ""}
      ${features ? `<section><h2>Key Features</h2><ul>${features}</ul></section>` : ""}
      ${platforms ? `<section><h2>Available Platforms</h2><p>${escHtml(platforms)}</p></section>` : ""}
      ${installs ? `<section><h2>Installation</h2><ul>${installs}</ul></section>` : ""}
      ${app.systemRequirements ? `<section><h2>System Requirements</h2><pre>${escHtml(app.systemRequirements)}</pre></section>` : ""}
      <section>
        <h2>Details</h2>
        <ul>
          ${app.version ? `<li>Version: ${escHtml(app.version)}</li>` : ""}
          ${app.license ? `<li>License: ${escHtml(app.license)}</li>` : ""}
          ${app.category ? `<li>Category: <a href="/category/${escAttr(slugify(app.category))}">${escHtml(categoryDisplayText(app))}</a></li>` : ""}
          ${app.fileSize ? `<li>File Size: ${escHtml(app.fileSize)}</li>` : ""}
          ${app.developer ? `<li>Developer: ${escHtml(app.developer)}</li>` : ""}
          ${app.maintainer ? `<li>Maintained by: ${escHtml(app.maintainer)}</li>` : ""}
        </ul>
      </section>
      ${tags ? `<section><h2>Tags</h2><p>${tags}</p></section>` : ""}
      ${relatedTopics ? `<section><h2>Related Open Source Collections</h2><p>${relatedTopics}</p></section>` : ""}
      <section>
        <h2>Links</h2>
        <ul>
          ${app.download ? `<li><a href="${escUrl(app.download)}" target="_blank" rel="noopener">Download ${escHtml(app.name)}</a></li>` : ""}
          ${app.source ? `<li><a href="${escUrl(app.source)}" target="_blank" rel="noopener">Source Code</a></li>` : ""}
          ${app.website ? `<li><a href="${escUrl(app.website)}" target="_blank" rel="noopener">Official Website</a></li>` : ""}
          ${app.docs ? `<li><a href="${escUrl(app.docs)}" target="_blank" rel="noopener">Documentation</a></li>` : ""}
        </ul>
      </section>
      <p><a href="/category/${escAttr(slugify(app.category || "apps"))}">Browse more ${escHtml(app.category || "open-source")} apps</a></p>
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

function renderCollectionPage({ kind, slug, apps = [], siteUrl = BASE_URL } = {}) {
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

  const url = `${siteUrl}${page.path}`;
  const bodyHtml = `
    <article class="seo-page">
      <a href="/" class="back-link">← Back to library</a>
      <header class="seo-page-header">
        <h1>${escHtml(page.h1)}</h1>
        <p>${escHtml(page.description)}</p>
      </header>
      <section>
        <h2>Recommended Apps</h2>
        ${renderAppList(pageApps)}
      </section>
      ${renderRelatedCollectionLinks(apps, page.path)}
    </article>`;

  return {
    statusCode: 200,
    activeViewId: "seo-view",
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

  return {
    statusCode: 200,
    activeViewId: "seo-view",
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
    viewHtml: `
      <article class="seo-page policy-page">
        <a href="/" class="back-link">← Back to library</a>
        <header class="seo-page-header">
          <h1>${h1}</h1>
          <p>${escHtml(description)}</p>
        </header>
        <div class="policy-text">
          ${policyText ? renderPolicyText(policyText) : "<p>Policy text is currently unavailable.</p>"}
        </div>
        <p class="policy-raw-link">Plain text: <a href="${policyFile}">${isPrivacy ? "privacy.txt" : "terms.txt"}</a></p>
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

function renderNotFoundPage({
  urlPath = "/404",
  siteUrl = BASE_URL,
  title = "Page Not Found | OpenLib",
  description = "This OpenLib page could not be found."
} = {}) {
  const url = `${siteUrl}${urlPath}`;
  return {
    statusCode: 404,
    activeViewId: "seo-view",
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
    viewHtml: `<article class="seo-page"><a href="/" class="back-link">← Back to library</a><h1>Page not found</h1><p>This page is not available. Explore <a href="/">OpenLib</a> or browse <a href="/open-source-alternatives">open-source alternatives</a>.</p></article>`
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
