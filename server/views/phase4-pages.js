const {
  BASE_URL,
  GITHUB_URL,
  escHtml,
  escAttr,
  escUrl,
  breadcrumbJsonLd,
  safeJsonLdString
} = require("../shared/seo");
function isOfficialApp(app) {
  return Boolean(app && (app.ownerType === "openlib-team" || app.addedBy?.type === "openlib-team"));
}

const ICON_MAP = {
  back: "arrow-left",
  verified: "rosette-discount-check",
  protect: "shield-check",
  account: "user",
  alert: "alert-triangle",
  roles: "trophy",
  globe: "world",
  time: "clock"
};

function tabIcon(name, cls = "ui-icon", size = 16) {
  const file = ICON_MAP[name] || name;
  return `<img class="${escAttr(cls)}" src="/assets/tabler-icons-3.44.0/icons/outline/${escAttr(file)}.svg" alt="" width="${size}" height="${size}" aria-hidden="true">`;
}

function renderProfilePage({ uid = "", urlPath = "/profile", apps = [], siteUrl = BASE_URL } = {}) {
  const cleanUid = String(uid || "").trim();
  const title = cleanUid ? `Contributor Profile | OpenLib` : `Account Profile | OpenLib`;
  const description = cleanUid
    ? "Inspect contributor profile, submitted open-source apps, reputation, and edit requests on OpenLib."
    : "Manage your OpenLib profile, bookmarked open-source apps, submissions, organizations, and preferences.";
  const url = `${siteUrl}${cleanUid ? `/profile/${encodeURIComponent(cleanUid)}` : "/profile"}`;

  const mainHtml = `
    <article class="container seo-page profile-page" id="profile-view">
      <a href="/" class="back-link">${tabIcon("back")} Back to library</a>
      <div id="profile-root" class="stack-list" aria-live="polite">
        <header class="surface-panel profile-header-skeleton">
          <h1>${escHtml(cleanUid ? "Contributor Profile" : "My OpenLib Profile")}</h1>
          <p class="muted-note">Loading profile details…</p>
        </header>
      </div>
      <script id="ol-profile-bootstrap" type="application/json">${safeJsonLdString({ uid: cleanUid, urlPath })}</script>
    </article>`;

  return {
    statusCode: 200,
    usePhase2Shell: true,
    noindex: !cleanUid,
    activeNav: "explore",
    totalApps: apps.length || undefined,
    entryScript: "/js/pages/profile-entry.js",
    meta: {
      title,
      description,
      url,
      robots: cleanUid ? "index, follow" : "noindex, nofollow",
      jsonLd: breadcrumbJsonLd([
        { name: "OpenLib", url: `${siteUrl}/` },
        { name: cleanUid ? "Contributor Profile" : "Profile", url }
      ])
    },
    mainHtml
  };
}

function renderOrgPage({ orgId = "", org = null, urlPath = "/org", apps = [], siteUrl = BASE_URL } = {}) {
  const cleanId = String(orgId || "").trim();
  const orgName = org?.name || (cleanId ? "Organization" : "Organizations Directory");
  const title = cleanId
    ? `${orgName} — Open Source Organization | OpenLib`
    : "Open Source Organizations | OpenLib";
  const description = org?.description
    ? org.description
    : "Explore verified open-source organizations, maintainers, and community-curated apps on OpenLib.";
  const url = `${siteUrl}${cleanId ? `/org/${encodeURIComponent(cleanId)}` : "/org"}`;

  const mainHtml = `
    <article class="container seo-page org-page" id="org-view">
      <a href="/" class="back-link">${tabIcon("back")} Back to library</a>
      <div id="org-root" class="stack-list" aria-live="polite">
        <header class="surface-panel">
          <h1>${escHtml(orgName)}</h1>
          <p class="muted-note">${escHtml(description)}</p>
        </header>
      </div>
      <script id="ol-org-bootstrap" type="application/json">${safeJsonLdString({ orgId: cleanId, initialOrg: org || null, urlPath })}</script>
    </article>`;

  return {
    statusCode: 200,
    usePhase2Shell: true,
    activeNav: "explore",
    totalApps: apps.length || undefined,
    entryScript: "/js/pages/org-entry.js",
    meta: {
      title,
      description,
      url,
      jsonLd: breadcrumbJsonLd([
        { name: "OpenLib", url: `${siteUrl}/` },
        { name: orgName, url }
      ])
    },
    mainHtml
  };
}

function renderTeamPage({ apps = [], siteUrl = BASE_URL } = {}) {
  const title = "OpenLib Team | Open Source Software Curation";
  const description = "Meet the OpenLib team and learn how OpenLib curates open-source software alternatives, reviews submissions, and maintains the app library.";
  const url = `${siteUrl}/team`;
  const curated = apps.filter((a) => isOfficialApp(a));

  const mainHtml = `
    <article class="container seo-page team-page" id="team-view">
      <a href="/" class="back-link">${tabIcon("back")} Back to library</a>

      <header class="surface-panel team-profile-header" id="team-header-panel">
        <div class="team-header-identity">
          <div class="detail-logo-fallback team-avatar-lg" aria-hidden="true">OL</div>
          <div class="team-profile-info">
            <div class="detail-title-row">
              <h1 id="team-display-name">OpenLib Team</h1>
              <span class="badge-pill badge-verified">${tabIcon("protect", "ui-icon", 14)} Official Curation</span>
            </div>
            <p class="muted-note" id="team-bio">${escHtml(description)}</p>
            <div class="team-profile-links" id="team-links">
              <a href="${escUrl(GITHUB_URL)}" target="_blank" rel="noopener noreferrer" class="chip-btn chip-compact">${tabIcon("code", "ui-icon", 14)} GitHub</a>
            </div>
          </div>
        </div>
        <div class="team-header-actions" id="team-admin-cta"></div>
      </header>

      <section class="stats-strip" id="team-stats-grid" aria-label="Team curation summary">
        <div class="surface-panel stat-tile">
          <span class="stat-label">Apps Curated</span>
          <strong class="stat-value tabular-nums" id="team-stat-curated">${curated.length}</strong>
        </div>
        <div class="surface-panel stat-tile">
          <span class="stat-label">Total Catalog</span>
          <strong class="stat-value tabular-nums" id="team-stat-total">${apps.length}</strong>
        </div>
        <div class="surface-panel stat-tile">
          <span class="stat-label">Admins</span>
          <strong class="stat-value tabular-nums" id="team-stat-admins">—</strong>
        </div>
        <div class="surface-panel stat-tile">
          <span class="stat-label">Team Members</span>
          <strong class="stat-value tabular-nums" id="team-stat-members">—</strong>
        </div>
      </section>

      <section class="surface-panel" aria-labelledby="team-admins-heading">
        <div class="section-head-row">
          <div>
            <h2 id="team-admins-heading" class="section-heading">Platform Admins</h2>
            <p class="muted-note">Full stewardship across catalog governance, user roles, and verification policy.</p>
          </div>
        </div>
        <div id="team-admins-list" class="team-members-grid">
          <p class="muted-note">Loading admins…</p>
        </div>
      </section>

      <section class="surface-panel" aria-labelledby="team-members-heading">
        <div class="section-head-row">
          <div>
            <h2 id="team-members-heading" class="section-heading">OpenLib Team Curators</h2>
            <p class="muted-note">Trusted moderators reviewing submissions, edit requests, and security reports.</p>
          </div>
        </div>
        <div id="team-members-list" class="team-members-grid">
          <p class="muted-note">Loading team members…</p>
        </div>
      </section>

      ${curated.length ? `
        <section class="surface-panel" aria-labelledby="team-curated-heading">
          <div class="section-head-row">
            <h2 id="team-curated-heading" class="section-heading">Recently Curated Listings</h2>
            <a href="/" class="btn btn-ghost btn-sm">Explore full library →</a>
          </div>
          <div class="team-curated-grid">
            ${curated.slice(0, 8).map((a) => `
              <a href="/app/${escAttr(encodeURIComponent(a.id))}" class="collection-card">
                <span class="collection-card-title">${escHtml(a.name)}</span>
                <span class="collection-card-desc">${escHtml(a.category || "Open Source")} · ${escHtml(a.license || "FOSS")}</span>
              </a>`).join("")}
          </div>
        </section>` : ""}
    </article>`;

  return {
    statusCode: 200,
    usePhase2Shell: true,
    activeNav: "explore",
    totalApps: apps.length || undefined,
    entryScript: "/js/pages/team-entry.js",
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
    mainHtml
  };
}

function renderAdminPage({ apps = [], siteUrl = BASE_URL } = {}) {
  const url = `${siteUrl}/admin`;
  const title = "Admin Dashboard | OpenLib";
  const description = "OpenLib moderation and administrative workspace.";

  const mainHtml = `
    <article class="container seo-page admin-page" id="admin-view">
      <a href="/" class="back-link">${tabIcon("back")} Back to library</a>
      <div id="admin-root" class="stack-list" aria-live="polite">
        <header class="surface-panel">
          <h1>Moderation &amp; Admin Workspace</h1>
          <p class="muted-note">Verifying server-side permissions…</p>
        </header>
      </div>
      <script id="ol-admin-bootstrap" type="application/json">${safeJsonLdString({ catalogCount: apps.length })}</script>
    </article>`;

  return {
    statusCode: 200,
    usePhase2Shell: true,
    noindex: true,
    activeNav: "explore",
    totalApps: apps.length || undefined,
    entryScript: "/js/pages/admin-entry.js",
    meta: {
      title,
      description,
      url,
      robots: "noindex, nofollow",
      jsonLd: breadcrumbJsonLd([
        { name: "OpenLib", url: `${siteUrl}/` },
        { name: "Admin Dashboard", url }
      ])
    },
    mainHtml
  };
}

function renderVerifyPage({ siteUrl = BASE_URL } = {}) {
  const url = `${siteUrl}/verify`;
  const title = "Verify Submissions | OpenLib";
  const description = "Review submitted open-source applications.";

  const mainHtml = `
    <article class="container seo-page verify-page" id="verify-view">
      <a href="/profile" class="back-link">${tabIcon("back")} Back to profile</a>
      <div id="verify-root" class="stack-list" aria-live="polite">
        <header class="surface-panel">
          <h1>Verify App Submissions</h1>
          <p class="muted-note">Checking maintainer authorization…</p>
        </header>
      </div>
    </article>`;

  return {
    statusCode: 200,
    usePhase2Shell: true,
    noindex: true,
    activeNav: "explore",
    entryScript: "/js/pages/verify-entry.js",
    meta: {
      title,
      description,
      url,
      robots: "noindex, nofollow",
      jsonLd: breadcrumbJsonLd([
        { name: "OpenLib", url: `${siteUrl}/` },
        { name: "Verify Submissions", url }
      ])
    },
    mainHtml
  };
}

function renderTeamManagePage({ siteUrl = BASE_URL } = {}) {
  const url = `${siteUrl}/team/manage`;
  const title = "Manage Team | OpenLib";
  const description = "OpenLib team permissions and administration.";

  const mainHtml = `
    <article class="container seo-page team-manage-page" id="team-manage-view">
      <a href="/team" class="back-link">${tabIcon("back")} Back to team page</a>
      <div id="team-manage-root" class="stack-list" aria-live="polite">
        <header class="surface-panel">
          <h1>Team Management</h1>
          <p class="muted-note">Verifying administrator credentials…</p>
        </header>
      </div>
    </article>`;

  return {
    statusCode: 200,
    usePhase2Shell: true,
    noindex: true,
    activeNav: "explore",
    entryScript: "/js/pages/team-manage-entry.js",
    meta: {
      title,
      description,
      url,
      robots: "noindex, nofollow",
      jsonLd: breadcrumbJsonLd([
        { name: "OpenLib", url: `${siteUrl}/` },
        { name: "Team Management", url }
      ])
    },
    mainHtml
  };
}

function renderAuthCallbackPage({ siteUrl = BASE_URL } = {}) {
  const url = `${siteUrl}/auth/callback`;
  const mainHtml = `
    <section class="container seo-page" id="auth-callback-view">
      <div class="surface-panel empty-state" id="auth-callback-status" aria-live="polite">
        <h1>Completing sign-in…</h1>
        <p class="muted-note">Finalizing your OpenLib authentication session cleanly. You will be redirected shortly.</p>
      </div>
    </section>`;

  return {
    statusCode: 200,
    usePhase2Shell: true,
    noindex: true,
    activeNav: "explore",
    entryScript: "/js/pages/auth-callback-entry.js",
    meta: {
      title: "Signing in… | OpenLib",
      description: "Completing OpenLib authentication.",
      url,
      robots: "noindex, nofollow",
      jsonLd: breadcrumbJsonLd([
        { name: "OpenLib", url: `${siteUrl}/` },
        { name: "Authentication", url }
      ])
    },
    mainHtml
  };
}

module.exports = {
  renderProfilePage,
  renderOrgPage,
  renderTeamPage,
  renderAdminPage,
  renderVerifyPage,
  renderTeamManagePage,
  renderAuthCallbackPage
};
