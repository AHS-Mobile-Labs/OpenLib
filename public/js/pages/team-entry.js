import { initPageShell } from "/js/core/bootstrap.js";
import { apiFetch, onAuthChange } from "/js/core/auth.js";
import { escHtml, escAttr, escUrl, iconImg, formatShortDate } from "/js/core/utils.js";

function renderMemberCard(m, role) {
  const isAdmin = role === "admin";
  return `
    <a href="/profile/${escAttr(encodeURIComponent(m.uid || m.id))}" class="team-member-card">
      ${m.photoURL
        ? `<img class="team-member-avatar" src="${escUrl(m.photoURL)}" alt="" referrerpolicy="no-referrer">`
        : `<div class="team-member-avatar-fallback" aria-hidden="true">${escHtml((m.displayName || "?").charAt(0).toUpperCase())}</div>`}
      <div class="team-member-info">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <strong>${escHtml(m.displayName || "Team Curator")}</strong>
          <span class="badge-pill">${isAdmin ? "Admin" : "Team"}</span>
          ${m.verified ? `<span class="badge-pill badge-verified">${iconImg("rosette-discount-check")} Verified</span>` : ""}
        </div>
        ${m.bio ? `<p class="muted-note">${escHtml(m.bio)}</p>` : ""}
        <span class="mono-caption">${m.createdAt ? `Joined ${escHtml(formatShortDate(m.createdAt))}` : ""}</span>
      </div>
    </a>`;
}

initPageShell(async () => {
  try {
    const [cfgRes, teamRes, statsRes] = await Promise.all([
      apiFetch("/api/openlib-config").catch(() => null),
      apiFetch("/api/admin/team").catch(() => null),
      apiFetch("/api/admin/team/stats").catch(() => null)
    ]);

    const cfg = cfgRes?.profile || cfgRes?.config || {};
    if (cfg.displayName) {
      const h1 = document.getElementById("team-display-name");
      if (h1) h1.textContent = cfg.displayName;
    }
    if (cfg.bio) {
      const bio = document.getElementById("team-bio");
      if (bio) bio.textContent = cfg.bio;
    }

    const linksEl = document.getElementById("team-links");
    if (linksEl) {
      const parts = [];
      if (cfg.website) parts.push(`<a href="${escUrl(cfg.website)}" target="_blank" rel="noopener noreferrer" class="chip-btn chip-compact">${iconImg("world")} Website</a>`);
      if (cfg.github) parts.push(`<a href="${escUrl(cfg.github)}" target="_blank" rel="noopener noreferrer" class="chip-btn chip-compact">${iconImg("code")} GitHub</a>`);
      if (cfg.established) parts.push(`<span class="mono-caption">Est. ${escHtml(cfg.established)}</span>`);
      if (parts.length) linksEl.innerHTML = parts.join("");
    }

    const members = Array.isArray(teamRes?.members) ? teamRes.members : [];
    const admins = members.filter((m) => m.role === "admin");
    const teamCurators = members.filter((m) => m.role === "openlib-team");

    const adminsStat = document.getElementById("team-stat-admins");
    const teamStat = document.getElementById("team-stat-members");
    const curatedStat = document.getElementById("team-stat-curated");
    const totalStat = document.getElementById("team-stat-total");
    if (adminsStat) adminsStat.textContent = String(admins.length);
    if (teamStat) teamStat.textContent = String(teamCurators.length);
    if (statsRes?.appsCurated !== undefined && curatedStat) curatedStat.textContent = String(statsRes.appsCurated);
    if (statsRes?.totalApps !== undefined && totalStat) totalStat.textContent = String(statsRes.totalApps);

    const adminsList = document.getElementById("team-admins-list");
    const membersList = document.getElementById("team-members-list");
    if (adminsList) {
      adminsList.innerHTML = admins.length ? admins.map((m) => renderMemberCard(m, "admin")).join("") : `<p class="muted-note">No administrators listed.</p>`;
    }
    if (membersList) {
      membersList.innerHTML = teamCurators.length ? teamCurators.map((m) => renderMemberCard(m, "openlib-team")).join("") : `<p class="muted-note">No additional team curators listed.</p>`;
    }
  } catch (_) {}

  onAuthChange((auth) => {
    const slot = document.getElementById("team-admin-cta");
    if (!slot) return;
    slot.innerHTML = auth.authFlags?.isSiteAdmin
      ? `<a href="/team/manage" class="btn btn-secondary btn-sm">${iconImg("settings")} Manage Team</a>`
      : "";
  });
});
