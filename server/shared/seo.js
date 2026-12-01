const BASE_URL = "https://www.openlib.online";
const GITHUB_URL = "https://github.com/AHS-Mobile-Labs/OpenLib";
const OG_IMAGE = `${BASE_URL}/og-image.png`;
const GENERAL_SUBCATEGORY = "General";

function escHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escAttr(s) {
  return escHtml(s).replace(/`/g, "&#96;");
}

function escUrl(s) {
  return String(s ?? "")
    .replace(/"/g, "%22")
    .replace(/'/g, "%27")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E");
}

function safeJsonLdString(data) {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

function truncate(value, max = 155) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trim()}...`;
}

function titleCaseFromSlug(slug) {
  return String(slug || "")
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function categoryDisplayText(app) {
  return [app?.category, app?.category ? (app.subcategory || GENERAL_SUBCATEGORY) : ""].filter(Boolean).join(" / ");
}

function splitAlternativeTargets(value) {
  const rawTargets = Array.isArray(value)
    ? value
    : String(value || "").split(/[,，\n;]/);
  const seen = new Set();
  return rawTargets
    .map((target) => {
      if (target && typeof target === "object") return target.name || target.label || "";
      return String(target || "");
    })
    .map((target) => target.trim())
    .filter(Boolean)
    .filter((target) => {
      const key = target.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function getAlternativeTargets(app) {
  return splitAlternativeTargets(app?.alternative);
}

function formatReadableList(items) {
  if (!items.length) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function formatAlternativeTargets(app, fallback = "") {
  const targets = getAlternativeTargets(app);
  return targets.length ? formatReadableList(targets) : fallback;
}

function matchesAlternativeSlug(app, slug) {
  return getAlternativeTargets(app).some((target) => slugify(target) === slug);
}

function getAlternativeLabelForSlug(apps, slug) {
  for (const app of apps) {
    const target = getAlternativeTargets(app).find((item) => slugify(item) === slug);
    if (target) return target;
  }
  const combinedMatch = apps.find((app) => slugify(app.alternative) === slug);
  return combinedMatch ? formatAlternativeTargets(combinedMatch, titleCaseFromSlug(slug)) : titleCaseFromSlug(slug);
}

function getAlternativeTargetsForSlug(apps, slug) {
  const matchedTargets = [];
  const seen = new Set();
  for (const app of apps) {
    for (const target of getAlternativeTargets(app)) {
      if (slugify(target) !== slug && slugify(app.alternative) !== slug) continue;
      const key = target.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      matchedTargets.push(target);
    }
  }
  return matchedTargets;
}

function wordsForApp(app) {
  return [
    app.name,
    app.category,
    app.subcategory,
    app.alternative,
    app.description,
    app.fullDescription,
    app.uses,
    app.license,
    ...(app.tags || []),
    ...(app.features || []),
    ...(app.platforms || [])
  ].join(" ").toLowerCase();
}

const SEO_TOPIC_PAGES = [
  {
    slug: "open-source-alternatives",
    title: "Open Source Alternatives to Popular Apps | OpenLib",
    h1: "Open source alternatives",
    description: "Discover free and open-source alternatives to popular proprietary apps, with community ratings, features, platforms, licenses, and source links.",
    keywords: ["open source alternatives", "free software alternatives", "FOSS apps"],
    match: (app) => !!(app.alternative || app.description)
  },
  {
    slug: "privacy-focused-software",
    title: "Privacy-Focused Open Source Software | OpenLib",
    h1: "Privacy-focused software",
    description: "Find privacy-friendly open-source apps for security, encryption, communication, DNS, storage, and everyday workflows.",
    keywords: ["privacy-focused software", "secure open source apps", "private alternatives"],
    match: (app) => /privacy|private|secure|security|encrypt|encrypted|dns|password|firewall|tracker|permission/.test(wordsForApp(app))
  },
  {
    slug: "self-hosted-applications",
    title: "Self-Hosted Open Source Applications | OpenLib",
    h1: "Self-hosted applications",
    description: "Explore open-source software that can be self-hosted or run on your own infrastructure for more control and portability.",
    keywords: ["self-hosted applications", "self hosted software", "open source server apps"],
    match: (app) => /self-host|self hosted|server|docker|hosted|cloud|sync|web/.test(wordsForApp(app))
  },
  {
    slug: "linux-software",
    title: "Open Source Linux Software | OpenLib",
    h1: "Linux software",
    description: "Browse free and open-source Linux apps, utilities, productivity tools, creative software, security tools, and cross-platform alternatives.",
    keywords: ["Linux software", "open source Linux apps", "free Linux applications"],
    match: (app) => (app.platforms || []).some((p) => String(p).toLowerCase() === "linux") || /linux|flatpak|appimage|snap|deb|rpm/.test(wordsForApp(app))
  },
  {
    slug: "open-source-productivity-tools",
    title: "Open Source Productivity Tools | OpenLib",
    h1: "Open source productivity tools",
    description: "Compare open-source productivity software for notes, documents, office work, planning, knowledge management, and collaboration.",
    keywords: ["open source productivity tools", "free productivity software", "open source office apps"],
    match: (app) => app.category === "Productivity" || /productivity|office|note|notes|docs|document|task|project|knowledge|writing|calendar/.test(wordsForApp(app))
  },
  {
    slug: "open-source-password-managers",
    title: "Open Source Password Managers | OpenLib",
    h1: "Open source password managers",
    description: "Find open-source password managers and credential security tools with source links, licenses, platform support, and alternatives.",
    keywords: ["open source password managers", "free password manager", "privacy password manager"],
    match: (app) => /password|credential|keepass|vault|2fa|authenticator/.test(wordsForApp(app))
  },
  {
    slug: "open-source-cloud-storage",
    title: "Open Source Cloud Storage Alternatives | OpenLib",
    h1: "Open source cloud storage",
    description: "Discover open-source cloud storage, file sync, encrypted vault, and backup alternatives for safer control of your files.",
    keywords: ["open source cloud storage", "cloud storage alternatives", "encrypted file storage"],
    match: (app) => /cloud|storage|sync|backup|file|drive|vault|cryptomator|encrypt/.test(wordsForApp(app))
  }
];

const SEO_TOPIC_BY_SLUG = new Map(SEO_TOPIC_PAGES.map((page) => [page.slug, page]));

function siteJsonLdGraph(siteUrl = BASE_URL) {
  return [
    {
      "@type": "Organization",
      "@id": `${siteUrl}/#organization`,
      name: "OpenLib",
      url: `${siteUrl}/`,
      logo: `${siteUrl}/favicon.png`,
      sameAs: [GITHUB_URL]
    },
    {
      "@type": "WebSite",
      "@id": `${siteUrl}/#website`,
      url: `${siteUrl}/`,
      name: "OpenLib",
      description: "A curated open-source app library for discovering free and privacy-friendly software alternatives.",
      publisher: { "@id": `${siteUrl}/#organization` },
      potentialAction: {
        "@type": "SearchAction",
        target: `${siteUrl}/?q={search_term_string}`,
        "query-input": "required name=search_term_string"
      }
    }
  ];
}

function breadcrumbJsonLd(items) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url
    }))
  };
}

function withSiteJsonLd(jsonLd, siteUrl = BASE_URL) {
  const graph = siteJsonLdGraph(siteUrl);
  if (!jsonLd) return { "@context": "https://schema.org", "@graph": graph };
  if (jsonLd["@graph"]) return { "@context": "https://schema.org", "@graph": [...graph, ...jsonLd["@graph"]] };
  const normalized = { ...jsonLd };
  delete normalized["@context"];
  return { "@context": "https://schema.org", "@graph": [...graph, normalized] };
}

function alternativeTargetsJsonLd(targets) {
  return targets.map((target) => ({
    "@type": "SoftwareApplication",
    name: target
  }));
}

function collectionJsonLd({ url, name, description, apps, about, siteUrl = BASE_URL }) {
  return {
    "@graph": [
      breadcrumbJsonLd([
        { name: "OpenLib", url: `${siteUrl}/` },
        { name, url }
      ]),
      {
        "@type": "CollectionPage",
        "@id": `${url}#collection`,
        name,
        url,
        description,
        isPartOf: { "@id": `${siteUrl}/#website` },
        ...(about?.length ? { about } : {})
      },
      {
        "@type": "ItemList",
        name,
        numberOfItems: apps.length,
        itemListElement: apps.slice(0, 50).map((app, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name: app.name,
          url: `${siteUrl}/app/${encodeURIComponent(app.id)}`
        }))
      }
    ]
  };
}

function canonicalRedirectPath(rawUrlPath) {
  let urlPath = String(rawUrlPath || "");
  try {
    urlPath = decodeURIComponent(urlPath);
  } catch (_) {}
  if (urlPath.length > 1 && urlPath.endsWith("/")) {
    if (urlPath === "/docs/") return "";
    return urlPath.replace(/\/+$/, "");
  }
  if (urlPath.startsWith("/alternative-to/")) {
    const slug = slugify(urlPath.slice("/alternative-to/".length));
    return `/alternatives/${slug}`;
  }
  if (urlPath.startsWith("/compare/")) {
    const compareSlug = urlPath.slice("/compare/".length);
    const parts = compareSlug.split("-vs-");
    if (parts.length === 2) {
      const canonical = `/compare/${slugify(parts[0])}-vs-${slugify(parts[1])}`;
      if (canonical !== urlPath) return canonical;
    }
  }
  for (const prefix of ["/category/", "/tag/", "/alternatives/"]) {
    if (!urlPath.startsWith(prefix)) continue;
    const slug = slugify(urlPath.slice(prefix.length));
    const canonical = `${prefix}${slug}`;
    if (slug && canonical !== urlPath) return canonical;
  }
  return "";
}

function robotsTxt(siteUrl = BASE_URL) {
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /admin",
    "Disallow: /verify",
    "Disallow: /team/manage",
    "",
    `Sitemap: ${siteUrl}/sitemap.xml`,
    ""
  ].join("\n");
}

function toW3CDate(value) {
  if (!value) return new Date().toISOString().split("T")[0];
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return new Date().toISOString().split("T")[0];
  return date.toISOString().split("T")[0];
}

function maxDate(a, b) {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildSitemapXmlFromApps(apps = [], siteUrl = BASE_URL) {
  const today = new Date().toISOString().split("T")[0];
  const pages = [];
  const seen = new Set();
  const addPage = (page) => {
    if (!page.loc || seen.has(page.loc)) return;
    seen.add(page.loc);
    pages.push(page);
  };

  [
    { loc: "/", changefreq: "daily", priority: "1.0" },
    { loc: "/rankings", changefreq: "daily", priority: "0.8" },
    { loc: "/trending", changefreq: "daily", priority: "0.8" },
    { loc: "/roles", changefreq: "weekly", priority: "0.7" },
    { loc: "/team", changefreq: "monthly", priority: "0.5" },
    { loc: "/privacy", changefreq: "yearly", priority: "0.3" },
    { loc: "/terms", changefreq: "yearly", priority: "0.3" },
    ...SEO_TOPIC_PAGES.map((page) => ({ loc: `/${page.slug}`, changefreq: "weekly", priority: "0.85" }))
  ].forEach((page) => addPage({ ...page, lastmod: today }));

  const categories = new Map();
  const alternatives = new Map();
  const tags = new Map();

  for (const app of apps) {
    const lastmod = toW3CDate(app.updatedAt || app.createdAt);
    addPage({
      loc: `/app/${encodeURIComponent(app.id)}`,
      lastmod,
      changefreq: "weekly",
      priority: "0.9"
    });
    if (app.category) {
      const slug = slugify(app.category);
      if (slug) categories.set(slug, maxDate(categories.get(slug), lastmod));
    }
    for (const target of getAlternativeTargets(app)) {
      const slug = slugify(target);
      if (!slug) continue;
      alternatives.set(slug, maxDate(alternatives.get(slug), lastmod));
      const appSlug = slugify(app.name || app.id);
      if (appSlug && appSlug !== slug) {
        addPage({
          loc: `/compare/${appSlug}-vs-${slug}`,
          lastmod,
          changefreq: "weekly",
          priority: "0.85"
        });
      }
    }
    for (const tag of app.tags || []) {
      const slug = slugify(tag);
      if (!slug) continue;
      const existing = tags.get(slug) || { count: 0, lastmod };
      tags.set(slug, { count: existing.count + 1, lastmod: maxDate(existing.lastmod, lastmod) });
    }
  }

  for (const [slug, lastmod] of categories) {
    addPage({ loc: `/category/${slug}`, lastmod, changefreq: "weekly", priority: "0.8" });
  }
  for (const [slug, lastmod] of alternatives) {
    addPage({ loc: `/alternatives/${slug}`, lastmod, changefreq: "weekly", priority: "0.75" });
  }
  for (const [slug, data] of tags) {
    if (data.count >= 2) {
      addPage({ loc: `/tag/${slug}`, lastmod: data.lastmod, changefreq: "weekly", priority: "0.65" });
    }
  }

  const urlsXml = pages.map((page) => `  <url>
    <loc>${escapeXml(`${siteUrl}${page.loc}`)}</loc>
    <lastmod>${escapeXml(page.lastmod)}</lastmod>
    <changefreq>${escapeXml(page.changefreq)}</changefreq>
    <priority>${escapeXml(page.priority)}</priority>
  </url>`).join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlsXml}
</urlset>
`;
}

function generateBadgeSvg({ rank, rating, verified, metric = "rank" }) {
  const leftLabel = "openlib";
  let rightLabel = "listed";
  let rightColor = "#f0a500";
  const textColor = "#0c0c0f";

  if (metric === "verified") {
    rightLabel = "verified foss";
    rightColor = "#3ecf8e";
  } else if (metric === "rating") {
    rightLabel = (rating && rating > 0) ? `${Number(rating).toFixed(1)} ★` : "★ rated";
    rightColor = "#3ecf8e";
  } else if (metric === "rank") {
    rightLabel = (rank && rank > 0) ? `#${rank}` : (verified ? "verified foss" : "listed");
    rightColor = (rank && rank > 0) ? "#f0a500" : (verified ? "#3ecf8e" : "#f0a500");
  } else if (rank && rank > 0) {
    rightLabel = `#${rank}`;
    rightColor = "#f0a500";
  } else if (verified) {
    rightLabel = "verified foss";
    rightColor = "#3ecf8e";
  } else if (rating && rating > 0) {
    rightLabel = `${Number(rating).toFixed(1)} ★`;
    rightColor = "#3ecf8e";
  }

  const rightTextWidth = Math.max(32, rightLabel.length * 8 + 14);
  const leftWidth = 66;
  const rightWidth = Math.round(rightTextWidth);
  const totalWidth = leftWidth + rightWidth;
  const leftCenter = 44;
  const rightCenter = leftWidth + rightWidth / 2;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${escAttr(leftLabel)}: ${escAttr(rightLabel)}">
  <title>${escHtml(leftLabel)}: ${escHtml(rightLabel)}</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#bbb" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".1"/>
  </linearGradient>
  <clipPath id="r">
    <rect width="${totalWidth}" height="20" rx="4" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#r)">
    <rect width="${leftWidth}" height="20" fill="#181822"/>
    <rect x="${leftWidth}" width="${rightWidth}" height="20" fill="${rightColor}"/>
    <rect width="${totalWidth}" height="20" fill="url(#s)"/>
  </g>
  <g transform="translate(6, 3.5)">
    <rect width="13" height="13" rx="3" fill="#f0a500"/>
    <text x="6.5" y="9.5" font-family="-apple-system,BlinkMacSystemFont,sans-serif" font-size="8" font-weight="900" fill="#0c0c0f" text-anchor="middle">OL</text>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,sans-serif" text-rendering="geometricPrecision" font-size="110">
    <text x="${leftCenter * 10}" y="140" transform="scale(.1)" fill="#eee" font-weight="600">openlib</text>
    <text x="${rightCenter * 10}" y="140" transform="scale(.1)" fill="${textColor}" font-weight="700">${escHtml(rightLabel)}</text>
  </g>
</svg>`;
}

function renderPolicyInline(text) {
  return String(text || "").split(/(https?:\/\/[^\s]+)/g).map((part) => {
    if (!part) return "";
    if (/^https?:\/\//.test(part)) {
      return `<a href="${escUrl(part)}" target="_blank" rel="noopener">${escHtml(part)}</a>`;
    }
    return escHtml(part);
  }).join("");
}

function renderPolicyText(text) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  let html = "";
  let paragraph = [];
  let inList = false;
  let hasTitle = false;

  const closeList = () => {
    if (!inList) return;
    html += "</ul>";
    inList = false;
  };
  const flushParagraph = () => {
    if (!paragraph.length) return;
    html += `<p>${renderPolicyInline(paragraph.join(" "))}</p>`;
    paragraph = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      closeList();
      continue;
    }
    if (!hasTitle) {
      html += `<p class="policy-doc-title"><strong>${renderPolicyInline(line)}</strong></p>`;
      hasTitle = true;
      continue;
    }
    if (/^Last Updated:/i.test(line)) {
      flushParagraph();
      closeList();
      html += `<p class="policy-updated"><em>${renderPolicyInline(line)}</em></p>`;
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      flushParagraph();
      closeList();
      html += `<h2>${renderPolicyInline(line)}</h2>`;
      continue;
    }
    if (/^[a-z]\)\s+/i.test(line)) {
      flushParagraph();
      closeList();
      html += `<h3>${renderPolicyInline(line)}</h3>`;
      continue;
    }
    if (/^-\s+/.test(line)) {
      flushParagraph();
      if (!inList) {
        html += "<ul>";
        inList = true;
      }
      html += `<li>${renderPolicyInline(line.replace(/^-\s+/, ""))}</li>`;
      continue;
    }
    paragraph.push(line);
  }

  flushParagraph();
  closeList();
  return html || "<p>Policy text is currently unavailable.</p>";
}

module.exports = {
  BASE_URL,
  GITHUB_URL,
  OG_IMAGE,
  GENERAL_SUBCATEGORY,
  SEO_TOPIC_PAGES,
  SEO_TOPIC_BY_SLUG,
  escHtml,
  escAttr,
  escUrl,
  safeJsonLdString,
  slugify,
  truncate,
  titleCaseFromSlug,
  categoryDisplayText,
  splitAlternativeTargets,
  getAlternativeTargets,
  formatReadableList,
  formatAlternativeTargets,
  matchesAlternativeSlug,
  getAlternativeLabelForSlug,
  getAlternativeTargetsForSlug,
  siteJsonLdGraph,
  breadcrumbJsonLd,
  withSiteJsonLd,
  alternativeTargetsJsonLd,
  collectionJsonLd,
  canonicalRedirectPath,
  robotsTxt,
  buildSitemapXmlFromApps,
  generateBadgeSvg,
  renderPolicyText
};
