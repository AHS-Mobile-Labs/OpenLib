import { initPageShell } from "/js/core/bootstrap.js";
import { onAuthChange } from "/js/core/auth.js";
import { showToast } from "/js/core/utils.js";
import { renderAppCard, bindCardLogoFallbacks, bindGridInteractions, syncBookmarkButtons } from "/js/features/card-renderer.js";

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

initPageShell(() => {
  const grid = document.getElementById("trending-grid");
  const periodBtns = [...document.querySelectorAll(".trending-period-btn[data-period]")];
  if (!grid) return;

  bindGridInteractions(grid);
  onAuthChange(() => syncBookmarkButtons(document, { forceRefresh: true }));

  let cachedApps = null;
  const switchPeriod = async (period, push = true) => {
    periodBtns.forEach((btn) => {
      const active = btn.dataset.period === period;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    if (push) {
      window.history.pushState(null, "", `/trending?period=${encodeURIComponent(period)}`);
    }

    try {
      if (!cachedApps) {
        const res = await fetch("/api/apps?limit=500&status=active", { credentials: "same-origin" });
        const data = await res.json();
        cachedApps = Array.isArray(data?.apps) ? data.apps : [];
      }
      const list = [...cachedApps]
        .sort((a, b) => computeTrendingScore(b, period) - computeTrendingScore(a, period))
        .slice(0, 50);

      grid.innerHTML = list.map((app, idx) => renderAppCard(app, { rank: idx + 1 })).join("");
      bindCardLogoFallbacks(grid);
      syncBookmarkButtons(grid);
    } catch (_) {
      showToast("Could not refresh trending apps");
    }
  };

  periodBtns.forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      switchPeriod(btn.dataset.period || "week", true);
    });
  });

  window.addEventListener("popstate", () => {
    const p = new URLSearchParams(window.location.search).get("period") || "week";
    switchPeriod(["today", "week", "month"].includes(p) ? p : "week", false);
  });
});
