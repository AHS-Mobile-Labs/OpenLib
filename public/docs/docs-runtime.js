(() => {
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
        .replace(/("(?:\\.|[^"\\])*")(?=\s*:)/g, '<span class="tok-key">$1</span>')
        .replace(/("(?:\\.|[^"\\])*")/g, '<span class="tok-string">$1</span>')
        .replace(/\b(true|false|null|const|let|var|function|return|type|async|await|import|from|export)\b/g, '<span class="tok-keyword">$1</span>')
        .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="tok-number">$1</span>');
    } else if (/^(bash|sh|shell)$/.test(lang)) {
      html = html
        .replace(/(^|\n)(\s*#.*)/g, '$1<span class="tok-comment">$2</span>')
        .replace(/\b(npm|node|git|python3|curl|cd|cp|rm|mkdir|gh)\b/g, '<span class="tok-keyword">$1</span>');
    } else if (/^(md|markdown|yaml|yml)$/.test(lang)) {
      html = html
        .replace(/(^|\n)(#{1,6}\s.+)/g, '$1<span class="tok-keyword">$2</span>')
        .replace(/(^|\n)(---|[A-Za-z0-9_-]+:)/g, '$1<span class="tok-key">$2</span>');
    } else if (/^(sql)$/.test(lang)) {
      html = html
        .replace(/\b(SELECT|FROM|WHERE|CREATE|ALTER|REVOKE|GRANT|POLICY|TABLE|VIEW|ON|TO|FROM|USING|WITH)\b/gi, '<span class="tok-keyword">$1</span>');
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
    fetch(DOCS_BASE + "/search-index.json?v=1795721619", { cache: "no-store", credentials: "same-origin" })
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
})();