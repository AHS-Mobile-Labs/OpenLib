import { escHtml, escAttr, escUrl, slugify, debounce } from "/js/core/utils.js";
import { renderAppCard, bindCardLogoFallbacks, bindGridInteractions, syncBookmarkButtons } from "/js/features/card-renderer.js";

const PAGE_SIZE = 24;
const PLATFORMS = ["Linux", "Windows", "macOS", "Android", "iOS", "Web"];

function readStateFromUrl() {
  const qs = new URLSearchParams(window.location.search);
  return {
    q: String(qs.get("q") || "").trim(),
    category: String(qs.get("category") || "All").trim() || "All",
    subcategory: String(qs.get("subcategory") || "All").trim() || "All",
    platform: String(qs.get("platform") || "All").trim() || "All",
    verified: qs.get("verified") === "true" || qs.get("featured") === "true",
    sort: String(qs.get("sort") || "popular").trim() || "popular",
    page: Math.max(1, parseInt(qs.get("page") || "1", 10) || 1)
  };
}

function buildSearchParams(state, { includeFacets = false } = {}) {
  const qs = new URLSearchParams();
  if (state.q) qs.set("q", state.q);
  if (state.category && state.category !== "All") qs.set("category", state.category);
  if (state.subcategory && state.subcategory !== "All") qs.set("subcategory", state.subcategory);
  if (state.platform && state.platform !== "All") qs.set("platform", state.platform);
  if (state.verified) qs.set("verified", "true");
  if (state.sort && state.sort !== "popular") qs.set("sort", state.sort);
  if (state.page > 1) qs.set("page", String(state.page));
  if (includeFacets) {
    qs.set("limit", String(PAGE_SIZE));
    qs.set("includeFacets", "true");
  }
  return qs;
}

function buildUrlPath(state) {
  const qs = buildSearchParams(state, { includeFacets: false });
  const s = qs.toString();
  return s ? `/?${s}` : "/";
}

export function initDiscovery() {
  const form = document.getElementById("discovery-form");
  const searchInput = document.getElementById("search-input");
  const clearBtn = document.getElementById("search-clear-btn");
  const suggestBox = document.getElementById("search-suggestions");
  const sortSelect = document.getElementById("sort-select");
  const verifiedToggle = document.getElementById("verified-toggle");
  const categoryBar = document.getElementById("category-filters");
  const subcategoryRow = document.getElementById("subcategory-facet-row");
  const platformBar = document.getElementById("platform-filters");
  const grid = document.getElementById("app-grid");
  const resultsCount = document.getElementById("results-count");
  const activeBar = document.getElementById("active-filters-bar");
  const paginationContainer = document.getElementById("pagination-container");

  if (!form || !searchInput || !grid) return;

  bindGridInteractions(grid);

  let state = readStateFromUrl();
  let queryAbort = null;
  let suggestAbort = null;
  let activeSuggestIndex = -1;
  let suggestOptions = [];

  function syncInputsFromState() {
    if (searchInput.value !== state.q) searchInput.value = state.q;
    if (clearBtn) clearBtn.hidden = !state.q;
    if (sortSelect) sortSelect.value = state.sort;
    if (verifiedToggle) verifiedToggle.checked = state.verified;
  }

  function showLoadingSkeletons() {
    grid.setAttribute("aria-busy", "true");
    grid.innerHTML = Array.from({ length: 6 }, () => `<div class="skeleton-card" aria-hidden="true"></div>`).join("");
  }

  function renderFacets(facets) {
    if (!facets) return;
    if (categoryBar) {
      const chips = [
        `<a href="${escAttr(buildUrlPath({ ...state, category: "All", subcategory: "All", page: 1 }))}" class="chip-btn category-chip${state.category === "All" ? " active" : ""}" data-category="All">All <span class="chip-count">${facets.totalQueryPool}</span></a>`,
        ...(facets.categories || []).map((cat) => {
          const active = state.category === cat.name;
          return `<a href="${escAttr(buildUrlPath({ ...state, category: cat.name, subcategory: "All", page: 1 }))}" class="chip-btn category-chip${active ? " active" : ""}" data-category="${escAttr(cat.name)}">${escHtml(cat.name)} <span class="chip-count">${cat.count}</span></a>`;
        })
      ];
      categoryBar.innerHTML = chips.join("");
    }

    if (subcategoryRow) {
      const subs = facets.subcategories || [];
      if (state.category !== "All" && subs.length) {
        subcategoryRow.hidden = false;
        subcategoryRow.innerHTML = `
          <span class="facet-label">Subcategory</span>
          <div class="facet-scroll" role="group" aria-label="Subcategory filters">
            <a href="${escAttr(buildUrlPath({ ...state, subcategory: "All", page: 1 }))}" class="chip-btn subcategory-chip${state.subcategory === "All" ? " active" : ""}" data-subcategory="All">All</a>
            ${subs.map((sub) => {
              const active = state.subcategory === sub.name;
              return `<a href="${escAttr(buildUrlPath({ ...state, subcategory: sub.name, page: 1 }))}" class="chip-btn subcategory-chip${active ? " active" : ""}" data-subcategory="${escAttr(sub.name)}">${escHtml(sub.name)} <span class="chip-count">${sub.count}</span></a>`;
            }).join("")}
          </div>`;
      } else {
        subcategoryRow.hidden = true;
        subcategoryRow.innerHTML = "";
      }
    }

    if (platformBar) {
      const platChips = [
        `<a href="${escAttr(buildUrlPath({ ...state, platform: "All", page: 1 }))}" class="chip-btn platform-chip${state.platform === "All" ? " active" : ""}" data-platform="All">All platforms</a>`,
        ...PLATFORMS.map((plat) => {
          const active = state.platform === plat;
          const count = facets.platforms?.find((p) => p.name === plat)?.count || 0;
          return `<a href="${escAttr(buildUrlPath({ ...state, platform: plat, page: 1 }))}" class="chip-btn platform-chip${active ? " active" : ""}" data-platform="${escAttr(plat)}">${escHtml(plat)} <span class="chip-count">${count}</span></a>`;
        }),
        `<label class="verified-switch">
          <input type="checkbox" id="verified-toggle" name="verified" value="true"${state.verified ? " checked" : ""}>
          <span>Verified FOSS</span>
        </label>`
      ];
      platformBar.innerHTML = platChips.join("");
      document.getElementById("verified-toggle")?.addEventListener("change", (e) => {
        updateState({ verified: e.target.checked, page: 1 });
      });
    }
  }

  function renderActiveSummary(shownCount, total, totalAll) {
    if (resultsCount) {
      const totalSuffix = totalAll && total !== totalAll ? ` (${totalAll} total)` : "";
      resultsCount.innerHTML = `Showing <strong>${shownCount}</strong> of <strong>${total}</strong> apps${totalSuffix}`;
    }
    const headerBadge = document.getElementById("total-count");
    if (headerBadge && totalAll) {
      headerBadge.textContent = `${totalAll} apps`;
    }

    if (activeBar) {
      const pills = [];
      if (state.q) pills.push(`Query: "${escHtml(state.q)}"`);
      if (state.category !== "All") pills.push(`Category: ${escHtml(state.category)}`);
      if (state.subcategory !== "All") pills.push(`Subcategory: ${escHtml(state.subcategory)}`);
      if (state.platform !== "All") pills.push(`Platform: ${escHtml(state.platform)}`);
      if (state.verified) pills.push("Verified FOSS only");
      const hasAny = pills.length > 0 || state.sort !== "popular" || state.page > 1;
      activeBar.innerHTML = `${pills.map((p) => `<span class="badge-pill">${p}</span>`).join("")}${hasAny ? `<a href="/" class="btn btn-ghost btn-sm" id="reset-filters-link">Clear filters</a>` : ""}`;
    }
  }

  function renderPagination(total) {
    if (!paginationContainer) return;
    if (total <= PAGE_SIZE) {
      paginationContainer.innerHTML = "";
      return;
    }
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const shownEnd = Math.min(state.page * PAGE_SIZE, total);
    const hasMore = shownEnd < total;
    const startPage = Math.max(1, state.page - 2);
    const endPage = Math.min(totalPages, state.page + 2);
    const pages = [];
    for (let p = startPage; p <= endPage; p += 1) {
      const active = p === state.page;
      pages.push(`<a href="${escAttr(buildUrlPath({ ...state, page: p }))}" class="btn btn-sm ${active ? "btn-primary" : "btn-secondary"}" data-page="${p}"${active ? ' aria-current="page"' : ""}>${p}</a>`);
    }
    paginationContainer.innerHTML = `
      <div class="pagination-bar" id="pagination-bar" aria-label="Catalog pagination">
        <div class="pagination-pages">
          ${state.page > 1 ? `<a href="${escAttr(buildUrlPath({ ...state, page: state.page - 1 }))}" class="btn btn-secondary btn-sm" data-page="${state.page - 1}">← Previous</a>` : ""}
          ${pages.join("")}
          ${state.page < totalPages ? `<a href="${escAttr(buildUrlPath({ ...state, page: state.page + 1 }))}" class="btn btn-secondary btn-sm" data-page="${state.page + 1}">Next →</a>` : ""}
        </div>
        ${hasMore ? `<button type="button" class="btn btn-secondary" id="load-more-btn" data-next-page="${state.page + 1}">Load ${Math.min(PAGE_SIZE, total - shownEnd)} more</button>` : ""}
      </div>`;
  }

  async function fetchAndRender({ append = false, pushHistory = false } = {}) {
    if (queryAbort) queryAbort.abort();
    queryAbort = new AbortController();

    if (pushHistory) {
      const targetUrl = buildUrlPath(state);
      if (targetUrl !== window.location.pathname + window.location.search) {
        window.history.pushState(null, "", targetUrl);
      }
    }

    if (!append) showLoadingSkeletons();

    try {
      const qs = buildSearchParams(state, { includeFacets: true });
      const res = await fetch(`/api/apps?${qs.toString()}`, {
        signal: queryAbort.signal,
        credentials: "same-origin",
        cache: "no-store"
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Search failed (${res.status})`);

      const list = Array.isArray(data.apps) ? data.apps : [];
      const total = Number(data.total || 0);
      const totalAll = Number(data.facets?.totalAll || total);

      if (append) {
        grid.insertAdjacentHTML("beforeend", list.map((app) => renderAppCard(app)).join(""));
        bindCardLogoFallbacks(grid);
        syncBookmarkButtons(grid);
        const visibleNow = grid.querySelectorAll(".app-card").length;
        renderActiveSummary(visibleNow, total, totalAll);
      } else if (list.length === 0) {
        grid.innerHTML = `
          <div class="empty-state">
            <img class="ui-icon" src="/assets/tabler-icons-3.44.0/icons/outline/search.svg" alt="" width="24" height="24" aria-hidden="true">
            <h2>No matching open-source apps found</h2>
            <p>Try a different keyword, switch platforms, or reset your active filters.</p>
            <a href="/" class="btn btn-primary" id="clear-filters-btn">Reset all filters</a>
          </div>`;
        renderActiveSummary(0, 0, totalAll);
      } else {
        grid.innerHTML = list.map((app, idx) => renderAppCard(app, { priority: idx < 4 })).join("");
        bindCardLogoFallbacks(grid);
        syncBookmarkButtons(grid);
        renderActiveSummary(list.length, total, totalAll);
      }

      renderFacets(data.facets);
      renderPagination(total);
    } catch (err) {
      if (err?.name === "AbortError") return;
      if (!append) {
        grid.innerHTML = `
          <div class="error-banner" role="alert">
            <h2>Could not load apps</h2>
            <p>${escHtml(err?.message || "Network error while querying OpenLib.")}</p>
            <button type="button" class="btn btn-primary" id="retry-discovery-btn">Retry</button>
          </div>`;
        document.getElementById("retry-discovery-btn")?.addEventListener("click", () => fetchAndRender());
      }
    } finally {
      grid.removeAttribute("aria-busy");
    }
  }

  function updateState(patch, { pushHistory = true, append = false } = {}) {
    state = { ...state, ...patch };
    syncInputsFromState();
    fetchAndRender({ append, pushHistory });
  }

  // ── Autocomplete Suggestions Combobox ──────────────────────────────────────
  function closeSuggestions() {
    if (!suggestBox) return;
    suggestBox.hidden = true;
    suggestBox.innerHTML = "";
    searchInput.setAttribute("aria-expanded", "false");
    searchInput.setAttribute("aria-activedescendant", "");
    activeSuggestIndex = -1;
    suggestOptions = [];
  }

  function highlightSuggestion(nextIdx) {
    const items = suggestBox?.querySelectorAll(".suggest-option") || [];
    if (!items.length) return;
    activeSuggestIndex = (nextIdx + items.length) % items.length;
    items.forEach((el, i) => {
      const selected = i === activeSuggestIndex;
      el.setAttribute("aria-selected", String(selected));
      if (selected) {
        searchInput.setAttribute("aria-activedescendant", el.id);
        el.scrollIntoView({ block: "nearest" });
      }
    });
  }

  async function fetchSuggestions(query) {
    const q = String(query || "").trim();
    if (q.length < 2) {
      closeSuggestions();
      return;
    }
    if (suggestAbort) suggestAbort.abort();
    suggestAbort = new AbortController();

    try {
      const res = await fetch(`/api/apps/suggest?q=${encodeURIComponent(q)}`, {
        signal: suggestAbort.signal,
        credentials: "same-origin"
      });
      if (!res.ok) return;
      const data = await res.json();
      const apps = data.apps || [];
      const categories = data.categories || [];
      const alternatives = data.alternatives || [];

      if (!apps.length && !categories.length && !alternatives.length) {
        closeSuggestions();
        return;
      }

      let html = "";
      let idx = 0;
      suggestOptions = [];

      if (apps.length) {
        html += `<div class="suggest-group-label">Applications</div>`;
        for (const a of apps) {
          const href = `/app/${encodeURIComponent(a.id)}`;
          suggestOptions.push(href);
          html += `<a href="${escAttr(href)}" id="suggest-opt-${idx}" class="suggest-option" role="option" aria-selected="false">
            <span class="suggest-main"><span class="suggest-title">${escHtml(a.name)}</span></span>
            <span class="suggest-meta">${escHtml(a.category || "")}</span>
          </a>`;
          idx += 1;
        }
      }
      if (alternatives.length) {
        html += `<div class="suggest-group-label">Alternatives to</div>`;
        for (const alt of alternatives) {
          const href = `/alternatives/${encodeURIComponent(alt.slug)}`;
          suggestOptions.push(href);
          html += `<a href="${escAttr(href)}" id="suggest-opt-${idx}" class="suggest-option" role="option" aria-selected="false">
            <span class="suggest-main"><span class="suggest-title">Alternative to ${escHtml(alt.name)}</span></span>
            <span class="suggest-meta">${alt.count} apps</span>
          </a>`;
          idx += 1;
        }
      }
      if (categories.length) {
        html += `<div class="suggest-group-label">Categories</div>`;
        for (const cat of categories) {
          const href = `/category/${encodeURIComponent(cat.slug)}`;
          suggestOptions.push(href);
          html += `<a href="${escAttr(href)}" id="suggest-opt-${idx}" class="suggest-option" role="option" aria-selected="false">
            <span class="suggest-main"><span class="suggest-title">${escHtml(cat.name)}</span></span>
            <span class="suggest-meta">${cat.count} apps</span>
          </a>`;
          idx += 1;
        }
      }

      suggestBox.innerHTML = html;
      suggestBox.hidden = false;
      searchInput.setAttribute("aria-expanded", "true");
      activeSuggestIndex = -1;
    } catch (err) {
      if (err?.name !== "AbortError") closeSuggestions();
    }
  }

  const debouncedQuery = debounce((val) => {
    updateState({ q: val, page: 1 });
  }, 180);

  const debouncedSuggest = debounce((val) => {
    fetchSuggestions(val);
  }, 140);

  searchInput.addEventListener("input", () => {
    const val = searchInput.value.trim();
    if (clearBtn) clearBtn.hidden = !val;
    debouncedSuggest(val);
    debouncedQuery(val);
  });

  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && !suggestBox.hidden) {
      e.preventDefault();
      highlightSuggestion(activeSuggestIndex + 1);
    } else if (e.key === "ArrowUp" && !suggestBox.hidden) {
      e.preventDefault();
      highlightSuggestion(activeSuggestIndex - 1);
    } else if (e.key === "Enter" && activeSuggestIndex >= 0 && suggestOptions[activeSuggestIndex]) {
      e.preventDefault();
      window.location.href = suggestOptions[activeSuggestIndex];
    } else if (e.key === "Escape") {
      if (!suggestBox.hidden) e.preventDefault();
      closeSuggestions();
    }
  });

  clearBtn?.addEventListener("click", () => {
    searchInput.value = "";
    clearBtn.hidden = true;
    closeSuggestions();
    updateState({ q: "", page: 1 });
    searchInput.focus();
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    closeSuggestions();
    updateState({ q: searchInput.value.trim(), page: 1 });
  });

  sortSelect?.addEventListener("change", () => {
    updateState({ sort: sortSelect.value, page: 1 });
  });

  verifiedToggle?.addEventListener("change", () => {
    updateState({ verified: verifiedToggle.checked, page: 1 });
  });

  // Delegated facet chip & pagination clicks
  document.getElementById("facets-bar")?.addEventListener("click", (e) => {
    const catChip = e.target.closest(".category-chip[data-category]");
    if (catChip) {
      e.preventDefault();
      updateState({ category: catChip.dataset.category || "All", subcategory: "All", page: 1 });
      return;
    }
    const subChip = e.target.closest(".subcategory-chip[data-subcategory]");
    if (subChip) {
      e.preventDefault();
      updateState({ subcategory: subChip.dataset.subcategory || "All", page: 1 });
      return;
    }
    const platChip = e.target.closest(".platform-chip[data-platform]");
    if (platChip) {
      e.preventDefault();
      updateState({ platform: platChip.dataset.platform || "All", page: 1 });
    }
  });

  paginationContainer?.addEventListener("click", (e) => {
    const loadMoreBtn = e.target.closest("#load-more-btn");
    if (loadMoreBtn) {
      const nextPage = parseInt(loadMoreBtn.dataset.nextPage || "2", 10);
      loadMoreBtn.disabled = true;
      loadMoreBtn.textContent = "Loading…";
      updateState({ page: nextPage }, { append: true, pushHistory: true });
      return;
    }
    const pageLink = e.target.closest("a[data-page]");
    if (pageLink) {
      e.preventDefault();
      const targetPage = parseInt(pageLink.dataset.page || "1", 10);
      updateState({ page: targetPage }, { append: false, pushHistory: true });
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });

  // Reset filters links
  document.addEventListener("click", (e) => {
    const resetLink = e.target.closest("#reset-filters-link, #clear-filters-btn");
    if (resetLink) {
      e.preventDefault();
      closeSuggestions();
      updateState({ q: "", category: "All", subcategory: "All", platform: "All", verified: false, sort: "popular", page: 1 });
    }
    if (!e.target.closest("#search-combobox")) {
      closeSuggestions();
    }
  });

  // Keyboard shortcuts: `/` and `Alt+F`
  document.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || document.activeElement?.isContentEditable;
    if ((e.key === "/" && !isTyping && !e.ctrlKey && !e.metaKey && !e.altKey) || (e.altKey && e.key.toLowerCase() === "f")) {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  });

  window.addEventListener("popstate", () => {
    state = readStateFromUrl();
    syncInputsFromState();
    fetchAndRender({ append: false, pushHistory: false });
  });
}
