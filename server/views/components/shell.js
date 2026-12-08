const {
  BASE_URL,
  GITHUB_URL,
  OG_IMAGE,
  escHtml,
  escAttr,
  escUrl,
  safeJsonLdString,
  withSiteJsonLd
} = require("../../shared/seo");

function svgInline(paths, label = "") {
  return `<svg class="ui-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"${label ? ` aria-label="${escAttr(label)}"` : ' aria-hidden="true"'}>${paths}</svg>`;
}

const INLINE_ICONS = {
  menu: svgInline('<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>'),
  close: svgInline('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  chevronDown: svgInline('<path d="m6 9 6 6 6-6"/>'),
  book: svgInline('<path d="M3 19a9 9 0 0 1 9 0a9 9 0 0 1 9 0"/><path d="M3 6a9 9 0 0 1 9 0a9 9 0 0 1 9 0"/><path d="M3 6v13"/><path d="M12 6v13"/><path d="M21 6v13"/>')
};

function tablerIconImg(name, cls = "ui-icon") {
  return `<img class="${escAttr(cls)}" src="/assets/tabler-icons-3.44.0/icons/outline/${escAttr(name)}.svg" alt="" width="16" height="16" aria-hidden="true">`;
}

function renderSiteHeader({ activeNav = "explore", totalApps = null, config = {} } = {}) {
  const navItems = [
    { id: "explore", href: "/", label: "Explore", icon: tablerIconImg("home") },
    { id: "rankings", href: "/rankings", label: "Rankings", icon: tablerIconImg("trophy"), domId: "ranking-nav-link" },
    { id: "trending", href: "/trending", label: "Trending", icon: tablerIconImg("clock"), domId: "trending-nav-link" },
    { id: "roles", href: "/roles", label: "Roles", icon: tablerIconImg("shield-check"), domId: "roles-nav-link" },
    { id: "docs", href: "https://docs.openlib.online/", label: "Docs", icon: INLINE_ICONS.book }
  ];

  const desktopLinks = navItems.map((item) => {
    const current = item.id === activeNav ? ' aria-current="page"' : "";
    const idAttr = item.domId ? ` id="${item.domId}"` : "";
    return `<a href="${item.href}" class="nav-link"${idAttr}${current}>${item.icon}<span>${item.label}</span></a>`;
  }).join("");

  const drawerLinks = navItems.map((item) => {
    const current = item.id === activeNav ? ' aria-current="page"' : "";
    return `<a href="${item.href}" class="drawer-link"${current}>${item.icon}<span>${item.label}</span></a>`;
  }).join("");

  const countLabel = Number.isFinite(totalApps) && totalApps > 0 ? `${totalApps} apps` : "Catalog";

  return `
  <header class="site-header">
    <div class="header-inner">
      <div class="header-left">
        <a class="logo-group" href="/" aria-label="OpenLib Home">
          <span class="logo-icon" aria-hidden="true">OL</span>
          <span class="logo-title">Open<span>Lib</span></span>
        </a>
        <nav class="nav-desktop" aria-label="Primary navigation">
          ${desktopLinks}
        </nav>
      </div>

      <div class="header-actions">
        <span class="count-badge" id="total-count">${escHtml(countLabel)}</span>

        <div class="auth-menu header-desktop-only" id="auth-menu">
          <button type="button" class="auth-btn" id="auth-trigger" data-auth-state="signed-out" aria-haspopup="true" aria-expanded="false" aria-controls="auth-dropdown">
            <span id="auth-icon">${tablerIconImg("user")}</span>
            <span id="auth-label">Account</span>
            ${INLINE_ICONS.chevronDown}
          </button>
          <div class="auth-dropdown" id="auth-dropdown" role="menu">
            <div id="auth-content">
              <button type="button" class="auth-dropdown-item" id="google-signin-btn" role="menuitem">
                ${tablerIconImg("user")} Continue with Google
              </button>${config?.githubOAuthEnabled ? `
              <button type="button" class="auth-dropdown-item" id="github-signin-btn" role="menuitem">
                <svg class="ui-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 19c-4.3 1.4 -4.3 -2.5 -6 -3m12 5v-3.5c0 -1 .1 -1.4 -.5 -2c2.8 -.3 5.5 -1.4 5.5 -6a4.6 4.6 0 0 0 -1.3 -3.2a4.2 4.2 0 0 0 -.1 -3.2s-1.1 -.3 -3.5 1.3a12.3 12.3 0 0 0 -6.2 0c-2.4 -1.6 -3.5 -1.3 -3.5 -1.3a4.2 4.2 0 0 0 -.1 3.2a4.6 4.6 0 0 0 -1.3 3.2c0 4.6 2.7 5.7 5.5 6c-.6 .6 -.6 1.2 -.5 2v3.5"/></svg> Continue with GitHub
              </button>` : ""}
            </div>
          </div>
        </div>

        <button type="button" class="btn btn-primary btn-sm header-desktop-only" id="submit-app-btn" aria-label="Submit a new app (Alt+S)" title="Submit app (Alt+S)">
          ${tablerIconImg("plus")} <span>Submit App</span>
        </button>

        <button type="button" class="btn-icon header-desktop-only" id="theme-toggle" aria-label="Switch to light theme" title="Toggle theme">
          <span id="theme-icon">${tablerIconImg("sun", "ui-icon theme-mode-icon")}</span>
        </button>

        <button type="button" class="btn-icon mobile-menu-btn" id="mobile-menu-btn" aria-label="Open navigation menu" aria-haspopup="dialog" aria-controls="mobile-nav-drawer" aria-expanded="false">
          ${INLINE_ICONS.menu}
        </button>
      </div>
    </div>
  </header>

  <dialog id="mobile-nav-drawer" class="mobile-drawer" aria-labelledby="mobile-drawer-title">
    <div class="drawer-panel">
      <div class="drawer-header">
        <span id="mobile-drawer-title" class="logo-title">Open<span>Lib</span> Menu</span>
        <button type="button" class="btn-icon" id="mobile-drawer-close" aria-label="Close navigation menu">
          ${INLINE_ICONS.close}
        </button>
      </div>

      <nav class="drawer-nav" aria-label="Mobile navigation">
        ${drawerLinks}
        <a href="/profile" class="drawer-link" id="drawer-profile-link" hidden>${tablerIconImg("user")}<span>Profile</span></a>
        <a href="/admin" class="drawer-link" id="drawer-admin-link" hidden>${tablerIconImg("settings")}<span>Admin</span></a>
      </nav>

      <div class="drawer-section" id="drawer-auth-section">
        <button type="button" class="btn btn-secondary" id="drawer-google-signin-btn">${tablerIconImg("user")} Continue with Google</button>${config?.githubOAuthEnabled ? `
        <button type="button" class="btn btn-secondary" id="drawer-github-signin-btn"><svg class="ui-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 19c-4.3 1.4 -4.3 -2.5 -6 -3m12 5v-3.5c0 -1 .1 -1.4 -.5 -2c2.8 -.3 5.5 -1.4 5.5 -6a4.6 4.6 0 0 0 -1.3 -3.2a4.2 4.2 0 0 0 -.1 -3.2s-1.1 -.3 -3.5 1.3a12.3 12.3 0 0 0 -6.2 0c-2.4 -1.6 -3.5 -1.3 -3.5 -1.3a4.2 4.2 0 0 0 -.1 3.2a4.6 4.6 0 0 0 -1.3 3.2c0 4.6 2.7 5.7 5.5 6c-.6 .6 -.6 1.2 -.5 2v3.5"/></svg> Continue with GitHub</button>` : ""}
        <button type="button" class="btn btn-secondary" id="drawer-signout-btn" hidden>${tablerIconImg("logout")} Sign out</button>
      </div>

      <div class="drawer-section">
        <button type="button" class="btn btn-primary" id="drawer-submit-btn">${tablerIconImg("plus")} Submit App</button>
        <button type="button" class="btn btn-secondary" id="drawer-theme-btn">${tablerIconImg("sun")} <span id="drawer-theme-label">Switch to Light Theme</span></button>
      </div>
    </div>
  </dialog>`;
}

function renderSiteFooter() {
  return `
  <footer class="site-footer">
    <div class="footer-inner">
      <div class="footer-meta">
        <p><strong>OpenLib</strong> — A curated open-source software discovery index.</p>
        <p>Maintained by <a href="https://ahsmobilelabs.website" target="_blank" rel="noopener">AHS Mobile Labs</a>. All data is stored in Supabase PostgreSQL. Submissions and reports are reviewed by community maintainers.</p>
        <p>MPL-2.0 License · <a href="${GITHUB_URL}" target="_blank" rel="noopener">Contribute on GitHub</a> · <a href="${GITHUB_URL}/issues/new" target="_blank" rel="noopener">Report Bug</a></p>
      </div>
      <nav class="footer-links" aria-label="Footer navigation">
        <a href="/">Explore Apps</a>
        <a href="/rankings">Rankings</a>
        <a href="/trending">Trending</a>
        <a href="/roles">Roles</a>
        <a href="/team">Team</a>
        <a href="https://docs.openlib.online/">Documentation</a>
        <a href="/open-source-alternatives">Open Source Alternatives</a>
        <a href="/privacy-focused-software">Privacy Software</a>
        <a href="/linux-software">Linux Software</a>
        <a href="/privacy">Privacy Policy</a>
        <a href="/terms">Terms &amp; Conditions</a>
      </nav>
    </div>
  </footer>`;
}

function renderDocumentShell({
  meta = {},
  config = {},
  activeNav = "explore",
  totalApps = null,
  mainHtml = "",
  entryScript = "/js/pages/discovery-entry.js",
  extraHead = ""
} = {}) {
  const siteUrl = config?.siteUrl || BASE_URL;
  const title = meta.title || "OpenLib — Open Source App Library";
  const description = meta.description || "Discover free, open-source alternatives to popular apps.";
  const keywords = Array.isArray(meta.keywords)
    ? meta.keywords.filter(Boolean).join(", ")
    : (meta.keywords || "open source, free software, FOSS, app library, software alternatives");
  const url = meta.url || `${siteUrl}/`;
  const robots = meta.robots || "index, follow, max-snippet:-1, max-image-preview:large";
  const type = meta.type || "website";
  const image = meta.image || OG_IMAGE;
  const imageAlt = meta.imageAlt || title;
  const jsonLdObj = withSiteJsonLd(meta.jsonLd, siteUrl);

  const pubCfg = {
    supabaseUrl: config?.supabaseUrl || "",
    supabaseAnonKey: config?.supabaseAnonKey || "",
    authBackend: config?.authBackend || "supabase",
    githubOAuthEnabled: Boolean(config?.githubOAuthEnabled),
    siteUrl
  };
  const configScript = (config?.supabaseUrl && config?.supabaseAnonKey)
    ? `\n  <script>window.__OPENLIB_PUBLIC_CONFIG__=${safeJsonLdString(pubCfg)};</script>`
    : "";

  return `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="theme-color" content="#0f1115" id="meta-theme-color">
  <meta name="application-name" content="OpenLib">
  <meta name="author" content="OpenLib Team">
  <meta name="description" id="meta-description" content="${escAttr(description)}">
  <meta name="robots" id="meta-robots" content="${escAttr(robots)}">
  <meta name="keywords" id="meta-keywords" content="${escAttr(keywords)}">
  <title>${escHtml(title)}</title>
  <link rel="canonical" id="canonical-url" href="${escUrl(url)}">

  <meta property="og:locale" content="en_US">
  <meta property="og:url" content="${escUrl(url)}" id="og-url">
  <meta property="og:type" content="${escAttr(type)}" id="og-type">
  <meta property="og:title" content="${escAttr(title)}" id="og-title">
  <meta property="og:description" content="${escAttr(description)}" id="og-description">
  <meta property="og:image" content="${escUrl(image)}" id="og-image">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${escAttr(imageAlt)}" id="og-image-alt">
  <meta property="og:logo" content="${escUrl(`${siteUrl}/favicon.png`)}">
  <meta property="og:site_name" content="OpenLib" id="og-site-name">

  <meta name="twitter:card" content="summary_large_image" id="tw-card">
  <meta name="twitter:title" content="${escAttr(title)}" id="tw-title">
  <meta name="twitter:description" content="${escAttr(description)}" id="tw-description">
  <meta name="twitter:url" content="${escUrl(url)}" id="tw-url">
  <meta name="twitter:image" content="${escUrl(image)}" id="tw-image">

  <script id="jsonld" type="application/ld+json">${safeJsonLdString(jsonLdObj)}</script>${configScript}
  <script>try{var t=localStorage.getItem("openlib_theme")||localStorage.getItem("theme");if(t==="light"||t==="dark"){document.documentElement.dataset.theme=t;var m=document.getElementById("meta-theme-color");if(m)m.setAttribute("content",t==="light"?"#f5f3ee":"#0f1115");}}catch(_){}</script>

  <link rel="preload" as="font" type="font/woff2" href="/assets/fonts/rP2Hp2ywxg089UriCZOIHQ.woff2" crossorigin>
  <link rel="preload" as="font" type="font/woff2" href="/assets/fonts/8vIH7w4qzmVxm2BL9A.woff2" crossorigin>
  <link rel="stylesheet" href="/css/tokens.css">
  <link rel="stylesheet" href="/css/base.css">
  <link rel="stylesheet" href="/css/components.css">
  <link rel="stylesheet" href="/css/pages.css">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="alternate icon" type="image/x-icon" href="/favicon.ico">
  <link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">${extraHead}
</head>
<body>
  <a class="skip-link" href="#main-content">Skip to main content</a>
  ${renderSiteHeader({ activeNav, totalApps, config })}
  <main id="main-content">
    ${mainHtml}
  </main>
  ${renderSiteFooter()}
  <div id="toast" class="toast" role="status" aria-live="polite"></div>
  <dialog id="ol-modal-dialog" class="ol-dialog" aria-labelledby="ol-dialog-title">
    <div class="dialog-header">
      <h2 id="ol-dialog-title" class="dialog-title">Dialog</h2>
      <button type="button" class="btn-icon" id="ol-dialog-close" aria-label="Close dialog">${INLINE_ICONS.close}</button>
    </div>
    <div id="ol-dialog-body" class="dialog-body"></div>
  </dialog>
  ${entryScript ? `<script type="module" src="${escAttr(entryScript)}"></script>` : ""}
</body>
</html>`;
}

module.exports = {
  INLINE_ICONS,
  renderSiteHeader,
  renderSiteFooter,
  renderDocumentShell
};
