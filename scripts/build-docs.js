#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const CONTENT_DIR = path.join(ROOT, "docs", "content");
const DOCS_ASSETS_DIR = path.join(ROOT, "docs", "assets");
const PUBLIC_DOCS_DIR = path.join(ROOT, "public", "docs");
const MAIN_SITE_URL = "https://www.openlib.online";
const BASE_URL = "https://docs.openlib.online";
const OG_IMAGE = `${MAIN_SITE_URL}/og-image.png`;
const GITHUB_URL = "https://github.com/AHS-Mobile-Labs/OpenLib";
const VERSION_FILE = path.join(ROOT, "public", "version.json");

function assetVersion() {
  try {
    const version = JSON.parse(fs.readFileSync(VERSION_FILE, "utf-8"));
    return encodeURIComponent(String(version.deployTimestamp || version.appVersion || "1"));
  } catch {
    return "1";
  }
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, "&#96;");
}

function parseFrontMatter(raw) {
  if (!raw.startsWith("---\n")) return [{}, raw];
  const end = raw.indexOf("\n---", 4);
  if (end === -1) return [{}, raw];
  const block = raw.slice(4, end).trim();
  const body = raw.slice(end + 4).replace(/^\n/, "");
  const meta = {};
  let currentArray = null;

  for (const line of block.split("\n")) {
    if (/^\s*-\s+/.test(line) && currentArray) {
      meta[currentArray].push(line.replace(/^\s*-\s+/, "").trim().replace(/^"|"$/g, ""));
      continue;
    }
    const match = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (!value) {
      meta[key] = [];
      currentArray = key;
      continue;
    }
    currentArray = null;
    if (value.startsWith("[") && value.endsWith("]")) {
      meta[key] = value.slice(1, -1).split(",").map(item => item.trim().replace(/^"|"$/g, "")).filter(Boolean);
    } else {
      meta[key] = value.replace(/^"|"$/g, "");
    }
  }

  return [meta, body];
}

function normalizeDocHref(href) {
  if (href === "/docs" || href === "/docs/") return "/";
  if (href.startsWith("/docs/assets/")) return href.replace(/^\/docs\/assets\//, "/assets/");
  if (href.startsWith("/docs/")) return href.replace(/^\/docs\//, "/");
  return href;
}

function inlineMarkdown(text) {
  const tokens = [];
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, (_, code) => {
    const token = `@@CODE${tokens.length}@@`;
    tokens.push(`<code>${escapeHtml(code)}</code>`);
    return token;
  });
  out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, src) => `<img src="${normalizeDocHref(src)}" alt="${alt}" loading="lazy">`);
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => `<a href="${normalizeDocHref(href)}">${label}</a>`);
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  tokens.forEach((value, index) => {
    out = out.replace(`@@CODE${index}@@`, value);
  });
  return out;
}

function headingId(text, used) {
  const base = slugify(text) || "section";
  let id = base;
  let n = 2;
  while (used.has(id)) id = `${base}-${n++}`;
  used.add(id);
  return id;
}

function renderTable(rows) {
  if (rows.length < 2) return "";
  const headers = rows[0].split("|").slice(1, -1).map(cell => cell.trim());
  const bodyRows = rows.slice(2).map(row => row.split("|").slice(1, -1).map(cell => cell.trim()));
  return `<div class="docs-table-wrap"><table><thead><tr>${headers.map(h => `<th>${inlineMarkdown(h)}</th>`).join("")}</tr></thead><tbody>${bodyRows.map(row => `<tr>${row.map(cell => `<td>${inlineMarkdown(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function calloutClass(label) {
  return {
    NOTE: "note",
    TIP: "tip",
    IMPORTANT: "important",
    WARNING: "warning",
    CAUTION: "warning",
  }[String(label || "").toUpperCase()] || "note";
}

function markdownToHtml(markdown) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const usedHeadings = new Set();
  const toc = [];
  let html = "";
  let paragraph = [];
  let listType = null;
  let code = null;
  let quote = [];
  let table = [];
  let skippedPageTitle = false;

  function closeParagraph() {
    if (!paragraph.length) return;
    html += `<p>${inlineMarkdown(paragraph.join(" "))}</p>`;
    paragraph = [];
  }

  function closeList() {
    if (!listType) return;
    html += `</${listType}>`;
    listType = null;
  }

  function closeQuote() {
    if (!quote.length) return;
    const first = quote[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i);
    if (first) {
      const label = first[1].toUpperCase();
      html += `<aside class="docs-callout ${calloutClass(label)}"><strong>${escapeHtml(label)}</strong>${quote.slice(1).map(line => `<p>${inlineMarkdown(line)}</p>`).join("")}</aside>`;
    } else {
      html += `<blockquote>${quote.map(line => `<p>${inlineMarkdown(line)}</p>`).join("")}</blockquote>`;
    }
    quote = [];
  }

  function closeTable() {
    if (!table.length) return;
    html += renderTable(table);
    table = [];
  }

  function closeBlocks() {
    closeParagraph();
    closeList();
    closeQuote();
    closeTable();
  }

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, "");

    if (code) {
      if (line.startsWith("```")) {
        const langLabel = escapeHtml(code.lang || "text");
        html += `<div class="docs-code"><div class="docs-code-head"><span class="docs-code-lang">${langLabel}</span><button type="button" class="docs-copy" aria-label="Copy code">Copy</button></div><pre><code class="language-${escapeAttr(code.lang)}">${escapeHtml(code.lines.join("\n"))}</code></pre></div>`;
        code = null;
      } else {
        code.lines.push(rawLine);
      }
      continue;
    }

    const fence = line.match(/^```([A-Za-z0-9_-]*)/);
    if (fence) {
      closeBlocks();
      code = { lang: fence[1] || "text", lines: [] };
      continue;
    }

    if (!line.trim()) {
      closeBlocks();
      continue;
    }

    if (/^<\/?(iframe|video|source|img|figure|figcaption|details|summary|div|span|br|hr)\b/i.test(line)) {
      closeBlocks();
      html += line;
      continue;
    }

    if (/^\|.+\|$/.test(line)) {
      closeParagraph();
      closeList();
      closeQuote();
      table.push(line);
      continue;
    } else {
      closeTable();
    }

    if (line.startsWith(">")) {
      closeParagraph();
      closeList();
      quote.push(line.replace(/^>\s?/, ""));
      continue;
    } else {
      closeQuote();
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      closeBlocks();
      const level = heading[1].length;
      const text = heading[2].trim();
      if (level === 1 && !skippedPageTitle) {
        skippedPageTitle = true;
        continue;
      }
      const id = headingId(text, usedHeadings);
      if (level > 1) toc.push({ level, text, id });
      html += `<h${level} id="${id}">${inlineMarkdown(text)} <a class="docs-anchor" href="#${id}" aria-label="Link to ${escapeAttr(text)}">#</a></h${level}>`;
      continue;
    }

    const unordered = line.match(/^[-*]\s+(.+)$/);
    const ordered = line.match(/^\d+\.\s+(.+)$/);
    if (unordered || ordered) {
      closeParagraph();
      const nextType = unordered ? "ul" : "ol";
      if (listType && listType !== nextType) closeList();
      if (!listType) {
        listType = nextType;
        html += `<${listType}>`;
      }
      html += `<li>${inlineMarkdown((unordered || ordered)[1])}</li>`;
      continue;
    }

    paragraph.push(line.trim());
  }

  closeBlocks();
  return { html, toc };
}

function readingTime(markdown) {
  const words = markdown.replace(/```[\s\S]*?```/g, " ").replace(/<[^>]+>/g, " ").trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 220));
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || "";
  return date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

function plainText(markdown) {
  return markdown
    .replace(/---[\s\S]*?---/, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#>*_`|:-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function statusClass(status) {
  return slugify(status || "published") || "published";
}

const NAV_GROUPS = [
  {
    title: "Start Here",
    slugs: ["getting-started", "submit-app", "app-guidelines"]
  },
  {
    title: "Using OpenLib",
    slugs: ["categories-and-tags", "app-pages", "search-and-discovery", "reviews-and-ratings", "edit-requests", "reports-and-safety"]
  },
  {
    title: "Community & Governance",
    slugs: ["contributor-guide", "roles-and-permissions", "user-accounts-and-profiles", "organizations"]
  },
  {
    title: "Maintaining & Operations",
    slugs: ["maintainer-guide", "moderation-workflow", "ownership-claims", "verification-and-trust", "release-and-deployment"]
  },
  {
    title: "Reference",
    slugs: ["faq", "changelog"]
  }
];

function groupForSlug(slug) {
  return NAV_GROUPS.find(g => g.slugs.includes(slug))?.title || "Documentation";
}

function renderSidebarNav(pages, activeSlug) {
  const bySlug = new Map(pages.map(p => [p.slug, p]));
  const assigned = new Set();
  const sections = [];

  for (const group of NAV_GROUPS) {
    const items = group.slugs.map(slug => bySlug.get(slug)).filter(Boolean);
    if (!items.length) continue;
    items.forEach(item => assigned.add(item.slug));
    const hasActive = items.some(item => item.slug === activeSlug) || (activeSlug === "docs" && group.title === "Start Here");
    const links = items.map(item => {
      const active = item.slug === activeSlug ? ' class="active" aria-current="page"' : "";
      return `<a href="${item.path}"${active}>${escapeHtml(item.title)}</a>`;
    }).join("");
    sections.push(`<details class="docs-nav-group"${hasActive || group.title === "Start Here" ? " open" : ""}><summary>${escapeHtml(group.title)}<svg class="docs-nav-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></summary><div class="docs-nav-links">${links}</div></details>`);
  }

  const remaining = pages.filter(p => !assigned.has(p.slug));
  if (remaining.length) {
    const links = remaining.map(item => {
      const active = item.slug === activeSlug ? ' class="active" aria-current="page"' : "";
      return `<a href="${item.path}"${active}>${escapeHtml(item.title)}</a>`;
    }).join("");
    sections.push(`<details class="docs-nav-group" open><summary>More<svg class="docs-nav-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></summary><div class="docs-nav-links">${links}</div></details>`);
  }

  return sections.join("");
}

function pageShell(page, pages, body, toc, prev, next) {
  const url = `${BASE_URL}${page.path}`;
  const title = page.path === "/" ? "OpenLib Documentation" : `${page.title} | OpenLib Docs`;
  const groupName = groupForSlug(page.slug);
  const nav = renderSidebarNav(pages, page.slug);
  const tocHtml = toc.length
    ? toc.map(item => `<a class="level-${item.level}" href="#${item.id}">${escapeHtml(item.text)}</a>`).join("")
    : `<span>No sections on this page</span>`;
  const contributors = (page.contributors || []).map(name => `<li>${escapeHtml(name)}</li>`).join("");
  const tags = (page.tags || []).map(tag => `<span>${escapeHtml(tag)}</span>`).join("");
  const ver = assetVersion();
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "TechArticle",
        "@id": `${url}#article`,
        "headline": page.title,
        "description": page.description,
        "url": url,
        "dateModified": page.lastUpdated,
        "version": page.version,
        "author": { "@type": "Organization", "name": page.maintainedBy || "OpenLib Team" },
        "publisher": { "@type": "Organization", "name": "OpenLib", "url": MAIN_SITE_URL }
      },
      {
        "@type": "BreadcrumbList",
        "itemListElement": [
          { "@type": "ListItem", "position": 1, "name": "OpenLib", "item": `${MAIN_SITE_URL}/` },
          { "@type": "ListItem", "position": 2, "name": "Docs", "item": `${BASE_URL}/` },
          { "@type": "ListItem", "position": 3, "name": page.title, "item": url }
        ]
      }
    ]
  };

  return `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="description" content="${escapeAttr(page.description)}">
  <meta name="robots" content="${page.status === "Draft" ? "noindex, follow" : "index, follow, max-snippet:-1, max-image-preview:large"}">
  <meta name="theme-color" content="#0f1115">
  <title>${escapeHtml(title)}</title>
  <link rel="canonical" href="${url}">
  <meta property="og:locale" content="en_US">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="OpenLib Docs">
  <meta property="og:url" content="${url}">
  <meta property="og:title" content="${escapeAttr(title)}">
  <meta property="og:description" content="${escapeAttr(page.description)}">
  <meta property="og:image" content="${OG_IMAGE}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeAttr(title)}">
  <meta name="twitter:description" content="${escapeAttr(page.description)}">
  <meta name="twitter:url" content="${url}">
  <meta name="twitter:image" content="${OG_IMAGE}">
  <script>try{var t=localStorage.getItem("openlib_theme");if(t==="light"||t==="dark"){document.documentElement.setAttribute("data-theme",t);}}catch(e){}</script>
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
  <link rel="stylesheet" href="/css/tokens.css?v=${ver}">
  <link rel="stylesheet" href="/css/base.css?v=${ver}">
  <link rel="stylesheet" href="/css/components.css?v=${ver}">
  <link rel="stylesheet" href="/css/docs.css?v=${ver}">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="icon" type="image/x-icon" href="/favicon.ico">
</head>
<body class="docs-body">
  <a class="skip-link" href="#docs-main-content">Skip to documentation content</a>
  <header class="site-header">
    <div class="header-inner">
      <div class="header-left">
        <div class="docs-brand-wrap">
          <a class="logo-group" href="${MAIN_SITE_URL}/" aria-label="OpenLib Home">
            <span class="logo-icon" aria-hidden="true">OL</span>
            <span class="logo-title">Open<span>Lib</span></span>
          </a>
          <a class="docs-brand-pill" href="/" aria-label="OpenLib Documentation Home">Docs</a>
        </div>
        <nav class="nav-desktop" aria-label="Primary navigation">
          <a href="${MAIN_SITE_URL}/" class="nav-link">Explore</a>
          <a href="${MAIN_SITE_URL}/rankings" class="nav-link">Rankings</a>
          <a href="${MAIN_SITE_URL}/trending" class="nav-link">Trending</a>
          <a href="${MAIN_SITE_URL}/roles" class="nav-link">Roles</a>
          <a href="/" class="nav-link" aria-current="page">Docs</a>
        </nav>
      </div>
      <div class="header-actions">
        <button type="button" class="docs-search-trigger" id="docs-search-trigger" aria-label="Search documentation">
          <img class="ui-icon" src="/assets/tabler-icons-3.44.0/icons/outline/search.svg" alt="" width="15" height="15" aria-hidden="true">
          <span>Search docs</span>
          <kbd class="docs-kbd">/</kbd>
        </button>
        <a href="${GITHUB_URL}" target="_blank" rel="noopener" class="btn btn-ghost btn-sm header-desktop-only">GitHub</a>
        <button type="button" class="btn-icon" id="docs-theme-toggle" aria-label="Switch to light theme" title="Switch to light theme"><span id="docs-theme-icon"><img class="ui-icon theme-mode-icon" src="/assets/tabler-icons-3.44.0/icons/outline/sun.svg" alt="" width="16" height="16" aria-hidden="true"></span></button>
        <button type="button" class="btn-icon docs-mobile-menu-btn" id="docs-mobile-menu-btn" aria-label="Open documentation navigation" aria-controls="docs-sidebar" aria-expanded="false">
          <svg class="ui-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/></svg>
        </button>
      </div>
    </div>
  </header>

  <div class="docs-backdrop" id="docs-backdrop" hidden></div>

  <main class="docs-shell">
    <aside class="docs-sidebar" id="docs-sidebar" aria-label="Documentation sidebar">
      <div class="docs-sidebar-mobile-bar">
        <span class="logo-title">Open<span>Lib</span> Docs</span>
        <button type="button" class="btn-icon" id="docs-sidebar-close" aria-label="Close documentation navigation">
          <svg class="ui-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
        </button>
      </div>
      <div class="docs-search-box">
        <label class="docs-search-label" for="docs-search">Search docs</label>
        <div class="docs-search-input-wrap">
          <img class="docs-search-icon" src="/assets/tabler-icons-3.44.0/icons/outline/search.svg" alt="" aria-hidden="true">
          <input type="search" id="docs-search" class="docs-search" placeholder="Search documentation..." autocomplete="off" aria-controls="docs-search-results">
          <button type="button" class="docs-search-clear" id="docs-search-clear" aria-label="Clear search" hidden>&times;</button>
        </div>
      </div>
      <div class="docs-search-results" id="docs-search-results" role="listbox" aria-label="Search results" hidden></div>
      <nav class="docs-nav" aria-label="Documentation navigation">${nav}</nav>
    </aside>

    <article class="docs-article" id="docs-main-content">
      <nav class="docs-breadcrumb" aria-label="Breadcrumb">
        <a href="${MAIN_SITE_URL}/">OpenLib</a><span>/</span><a href="/">Docs</a><span>/</span><span>${escapeHtml(groupName)}</span><span>/</span><span aria-current="page">${escapeHtml(page.title)}</span>
      </nav>
      <header class="docs-page-header">
        <div class="docs-page-header-top">
          <span class="docs-status ${statusClass(page.status)}">${escapeHtml(page.status || "Published")}</span>
          <span class="docs-category-badge">${escapeHtml(groupName)}</span>
        </div>
        <h1>${escapeHtml(page.title)}</h1>
        <p class="docs-lead">${escapeHtml(page.description)}</p>
        <div class="docs-tags">${tags}</div>
        <dl class="docs-meta">
          <div><dt>Maintained By</dt><dd>${escapeHtml(page.maintainedBy || "OpenLib Team")}</dd></div>
          <div><dt>Last Updated</dt><dd>${escapeHtml(formatDate(page.lastUpdated))}</dd></div>
          <div><dt>Version</dt><dd>${escapeHtml(page.version || "1.0")}</dd></div>
          <div><dt>Reading Time</dt><dd>${page.readingTime} min</dd></div>
        </dl>
      </header>
      <div class="docs-content">${body}</div>
      <section class="docs-contributors">
        <h2>Contributors</h2>
        <ul>${contributors || "<li>OpenLib Team</li>"}</ul>
      </section>
      <nav class="docs-prev-next" aria-label="Previous and next pages">
        ${prev ? `<a href="${prev.path}"><span>Previous</span>${escapeHtml(prev.title)}</a>` : "<span></span>"}
        ${next ? `<a href="${next.path}"><span>Next</span>${escapeHtml(next.title)}</a>` : "<span></span>"}
      </nav>
    </article>

    <aside class="docs-toc" aria-label="Table of contents">
      <strong class="docs-toc-title">On This Page</strong>
      <nav>${tocHtml}</nav>
    </aside>
  </main>

  <footer class="site-footer">
    <div class="footer-inner">
      <div class="footer-meta">
        <p><strong>OpenLib Documentation</strong> — Maintained as Markdown in the OpenLib repository.</p>
        <p>MPL-2.0 License · <a href="${GITHUB_URL}" target="_blank" rel="noopener">GitHub</a> · <a href="${MAIN_SITE_URL}/">Back to OpenLib</a></p>
      </div>
      <nav class="footer-links" aria-label="Footer navigation">
        <a href="${MAIN_SITE_URL}/">Explore Apps</a>
        <a href="${MAIN_SITE_URL}/rankings">Rankings</a>
        <a href="${MAIN_SITE_URL}/trending">Trending</a>
        <a href="/">Docs Home</a>
        <a href="/changelog">Changelog</a>
        <a href="${MAIN_SITE_URL}/privacy">Privacy Policy</a>
        <a href="${MAIN_SITE_URL}/terms">Terms &amp; Conditions</a>
      </nav>
    </div>
  </footer>
  <script type="module">
    import { startUpdateChecks } from "/version-check.js?v=${ver}";
    startUpdateChecks();
  </script>
  <script src="/docs-runtime.js?v=${ver}" defer></script>
</body>
</html>`;
}

function readPages() {
  return fs.readdirSync(CONTENT_DIR)
    .filter(file => file.endsWith(".md"))
    .map(file => {
      const raw = fs.readFileSync(path.join(CONTENT_DIR, file), "utf-8");
      const [meta, markdown] = parseFrontMatter(raw);
      const slug = meta.slug || slugify(meta.title || file.replace(/\.md$/, ""));
      const rendered = markdownToHtml(markdown);
      return {
        ...meta,
        file,
        slug,
        path: slug === "docs" ? "/" : `/${slug}`,
        markdown,
        html: rendered.html,
        toc: rendered.toc,
        readingTime: readingTime(markdown),
        searchText: plainText(markdown),
        order: Number(meta.order || 999),
        title: meta.title || file.replace(/\.md$/, ""),
        description: meta.description || "",
        maintainedBy: meta.maintainedBy || "OpenLib Team",
        contributors: Array.isArray(meta.contributors) ? meta.contributors : [],
        tags: Array.isArray(meta.tags) ? meta.tags : [],
        status: meta.status || "Published",
      };
    })
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
}

function copyDocsAssets() {
  if (!fs.existsSync(DOCS_ASSETS_DIR)) return;
  const targetRoot = path.join(PUBLIC_DOCS_DIR, "assets");
  const stack = [DOCS_ASSETS_DIR];

  while (stack.length) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const source = path.join(dir, entry.name);
      const rel = path.relative(DOCS_ASSETS_DIR, source);
      const target = path.join(targetRoot, rel);
      if (entry.isDirectory()) {
        stack.push(source);
      } else {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(source, target);
      }
    }
  }
}

function writeRuntime() {
  const runtime = `(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const DOCS_BASE = (location.pathname === "/docs" || location.pathname.startsWith("/docs/")) ? "/docs" : "";
  const ICON_BASE = "/assets/tabler-icons-3.44.0/icons/outline/";

  function iconImg(name) {
    return '<img class="ui-icon theme-mode-icon" src="' + ICON_BASE + name + '.svg" alt="" width="16" height="16" aria-hidden="true">';
  }

  function updateThemeIcon(theme) {
    const icon = $("#docs-theme-icon");
    if (!icon) return;
    const nextMode = theme === "dark" ? "light" : "dark";
    const label = nextMode === "light" ? "Switch to light theme" : "Switch to dark theme";
    icon.innerHTML = iconImg(theme === "dark" ? "sun" : "moon");
    const toggle = $("#docs-theme-toggle");
    if (toggle) {
      toggle.setAttribute("aria-label", label);
      toggle.setAttribute("title", label);
    }
  }

  function initTheme() {
    let saved = "dark";
    try { saved = localStorage.getItem("openlib_theme") || "dark"; } catch {}
    document.documentElement.setAttribute("data-theme", saved);
    updateThemeIcon(saved);
  }

  $("#docs-theme-toggle")?.addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("openlib_theme", next); } catch {}
    updateThemeIcon(next);
  });
  initTheme();

  // Mobile sidebar drawer
  const sidebar = $("#docs-sidebar");
  const backdrop = $("#docs-backdrop");
  const menuBtn = $("#docs-mobile-menu-btn");
  const closeBtn = $("#docs-sidebar-close");

  function setSidebarOpen(open) {
    if (!sidebar || !backdrop) return;
    sidebar.classList.toggle("is-open", open);
    backdrop.hidden = !open;
    backdrop.classList.toggle("is-open", open);
    menuBtn?.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) $("#docs-search")?.focus();
  }

  menuBtn?.addEventListener("click", () => setSidebarOpen(true));
  closeBtn?.addEventListener("click", () => setSidebarOpen(false));
  backdrop?.addEventListener("click", () => setSidebarOpen(false));

  // Code copy buttons
  $$(".docs-copy").forEach(button => {
    button.addEventListener("click", async () => {
      const code = button.closest(".docs-code")?.querySelector("code")?.textContent || "";
      try {
        await navigator.clipboard.writeText(code);
        button.textContent = "Copied!";
        setTimeout(() => { button.textContent = "Copy"; }, 1400);
      } catch {
        button.textContent = "Select";
      }
    });
  });

  // Lightweight syntax highlighting
  function highlight(code) {
    const lang = [...code.classList].find(cls => cls.startsWith("language-"))?.replace("language-", "") || "";
    let html = code.textContent
      .replace(/[&<>]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch]));
    if (/^(js|ts|javascript|typescript|json)$/.test(lang)) {
      html = html
        .replace(/("(?:\\\\.|[^"\\\\])*")(?=\\s*:)/g, '<span class="tok-key">$1</span>')
        .replace(/("(?:\\\\.|[^"\\\\])*")/g, '<span class="tok-string">$1</span>')
        .replace(/\\b(true|false|null|const|let|var|function|return|type|async|await|import|from|export)\\b/g, '<span class="tok-keyword">$1</span>')
        .replace(/\\b(\\d+(?:\\.\\d+)?)\\b/g, '<span class="tok-number">$1</span>');
    } else if (/^(bash|sh|shell)$/.test(lang)) {
      html = html
        .replace(/(^|\\n)(\\s*#.*)/g, '$1<span class="tok-comment">$2</span>')
        .replace(/\\b(npm|node|git|python3|curl|cd|cp|rm|mkdir|gh)\\b/g, '<span class="tok-keyword">$1</span>');
    } else if (/^(md|markdown|yaml|yml)$/.test(lang)) {
      html = html
        .replace(/(^|\\n)(#{1,6}\\s.+)/g, '$1<span class="tok-keyword">$2</span>')
        .replace(/(^|\\n)(---|[A-Za-z0-9_-]+:)/g, '$1<span class="tok-key">$2</span>');
    } else if (/^(sql)$/.test(lang)) {
      html = html
        .replace(/\\b(SELECT|FROM|WHERE|CREATE|ALTER|REVOKE|GRANT|POLICY|TABLE|VIEW|ON|TO|FROM|USING|WITH)\\b/gi, '<span class="tok-keyword">$1</span>');
    }
    code.innerHTML = html;
  }
  $$("pre code").forEach(highlight);

  // Docs search with keyboard navigation
  const search = $("#docs-search");
  const clearBtn = $("#docs-search-clear");
  const results = $("#docs-search-results");
  let selectedIdx = -1;

  function esc(str) {
    return String(str || "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }

  function docHref(itemPath) {
    if (!DOCS_BASE) return itemPath;
    return itemPath === "/" ? "/docs/" : DOCS_BASE + itemPath;
  }

  if (search && results) {
    fetch(DOCS_BASE + "/search-index.json?v=${assetVersion()}", { cache: "no-store", credentials: "same-origin" })
      .then(r => r.json())
      .then(index => {
        function renderResults(q) {
          if (clearBtn) clearBtn.hidden = !q;
          selectedIdx = -1;
          if (!q) {
            results.hidden = true;
            results.innerHTML = "";
            return;
          }
          const matches = index.filter(item => [item.title, item.description, item.text, ...(item.tags || [])].join(" ").toLowerCase().includes(q)).slice(0, 8);
          results.innerHTML = matches.length
            ? matches.map(item => '<a role="option" href="' + esc(docHref(item.path)) + '"><strong>' + esc(item.title) + '</strong><span>' + esc(item.description) + '</span></a>').join("")
            : '<p>No matching documentation pages found.</p>';
          results.hidden = false;
        }

        search.addEventListener("input", () => renderResults(search.value.trim().toLowerCase()));
        clearBtn?.addEventListener("click", () => {
          search.value = "";
          renderResults("");
          search.focus();
        });
        search.addEventListener("keydown", e => {
          const items = $$("a", results);
          if (!items.length) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            selectedIdx = (selectedIdx + 1) % items.length;
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            selectedIdx = selectedIdx <= 0 ? items.length - 1 : selectedIdx - 1;
          } else if (e.key === "Enter" && selectedIdx >= 0) {
            e.preventDefault();
            items[selectedIdx].click();
            return;
          } else {
            return;
          }
          items.forEach((el, idx) => el.classList.toggle("is-selected", idx === selectedIdx));
        });
      })
      .catch(() => {});
  }

  $("#docs-search-trigger")?.addEventListener("click", () => {
    if (window.innerWidth <= 960) setSidebarOpen(true);
    else search?.focus();
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      setSidebarOpen(false);
      if (results && !results.hidden) {
        results.hidden = true;
      }
      return;
    }
    if ((e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
      e.preventDefault();
      if (window.innerWidth <= 960) setSidebarOpen(true);
      else search?.focus();
    }
  });

  // Table of Contents scroll-spy
  const tocLinks = $$(".docs-toc nav a");
  if (tocLinks.length && "IntersectionObserver" in window) {
    const headings = tocLinks.map(a => document.getElementById(a.getAttribute("href")?.slice(1) || "")).filter(Boolean);
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          tocLinks.forEach(a => a.classList.toggle("is-active", a.getAttribute("href") === "#" + entry.target.id));
        }
      }
    }, { rootMargin: "-80px 0px -70% 0px", threshold: 0 });
    headings.forEach(h => observer.observe(h));
  }
})();`;
  fs.writeFileSync(path.join(PUBLIC_DOCS_DIR, "docs-runtime.js"), runtime, "utf-8");
}

function main() {
  fs.rmSync(PUBLIC_DOCS_DIR, { recursive: true, force: true });
  fs.mkdirSync(PUBLIC_DOCS_DIR, { recursive: true });
  copyDocsAssets();
  const pages = readPages();
  pages.forEach((page, index) => {
    const prev = pages[index - 1];
    const next = pages[index + 1];
    const html = pageShell(page, pages, page.html, page.toc, prev, next);
    const file = page.slug === "docs" ? "index.html" : `${page.slug}.html`;
    fs.writeFileSync(path.join(PUBLIC_DOCS_DIR, file), html, "utf-8");
    if (page.slug !== "docs") {
      const pageDir = path.join(PUBLIC_DOCS_DIR, page.slug);
      fs.mkdirSync(pageDir, { recursive: true });
      fs.writeFileSync(path.join(pageDir, "index.html"), html, "utf-8");
    }
  });

  const landingSource = pages.find(page => page.slug === "getting-started") || pages[0];
  fs.writeFileSync(path.join(PUBLIC_DOCS_DIR, "index.html"), pageShell(
    { ...landingSource, title: "OpenLib Documentation", path: "/" },
    pages,
    landingSource.html,
    landingSource.toc,
    null,
    pages[1] || null
  ), "utf-8");

  fs.writeFileSync(path.join(PUBLIC_DOCS_DIR, "manifest.json"), JSON.stringify(pages.map(({ markdown, html, searchText, ...page }) => page), null, 2), "utf-8");
  fs.writeFileSync(path.join(PUBLIC_DOCS_DIR, "search-index.json"), JSON.stringify(pages.map(page => ({
    title: page.title,
    description: page.description,
    path: page.path,
    url: `${BASE_URL}${page.path}`,
    tags: page.tags,
    text: page.searchText
  })), null, 2), "utf-8");

  const publishedPages = pages.filter(p => p.status !== "Draft");
  const sitemapEntries = [
    { loc: `${BASE_URL}/`, lastmod: publishedPages[0]?.lastUpdated || "", priority: "1.0" },
    ...publishedPages.map(p => ({
      loc: `${BASE_URL}${p.path}`,
      lastmod: p.lastUpdated || "",
      priority: p.slug === "getting-started" ? "0.9" : "0.7"
    }))
  ];
  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapEntries.map(entry => {
    const lastmodTag = entry.lastmod ? `<lastmod>${escapeHtml(String(entry.lastmod).slice(0, 10))}</lastmod>` : "";
    return `  <url><loc>${escapeHtml(entry.loc)}</loc>${lastmodTag}<changefreq>weekly</changefreq><priority>${entry.priority}</priority></url>`;
  }).join("\n")}\n</urlset>\n`;
  fs.writeFileSync(path.join(PUBLIC_DOCS_DIR, "sitemap.xml"), sitemapXml, "utf-8");
  fs.writeFileSync(path.join(PUBLIC_DOCS_DIR, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${BASE_URL}/sitemap.xml\n`, "utf-8");

  writeRuntime();
  console.log(`docs -> ${pages.length} pages`);
}

main();
