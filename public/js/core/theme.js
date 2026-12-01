const THEME_KEY = "openlib_theme";

export function getActiveTheme() {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

export function applyTheme(theme) {
  const next = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch (_) {}

  const metaTheme = document.getElementById("meta-theme-color");
  if (metaTheme) {
    metaTheme.setAttribute("content", next === "light" ? "#f5f3ee" : "#0f1115");
  }

  const toggleBtn = document.getElementById("theme-toggle");
  const iconWrap = document.getElementById("theme-icon");
  const nextLabel = next === "light" ? "Switch to dark theme" : "Switch to light theme";
  if (toggleBtn) {
    toggleBtn.setAttribute("aria-label", nextLabel);
    toggleBtn.setAttribute("title", nextLabel);
  }
  if (iconWrap) {
    const iconName = next === "light" ? "moon" : "sun";
    iconWrap.innerHTML = `<img class="ui-icon theme-mode-icon" src="/assets/tabler-icons-3.44.0/icons/outline/${iconName}.svg" alt="" width="16" height="16" aria-hidden="true">`;
  }

  const drawerLabel = document.getElementById("drawer-theme-label");
  if (drawerLabel) {
    drawerLabel.textContent = next === "light" ? "Switch to Dark Theme" : "Switch to Light Theme";
  }
}

export function toggleTheme() {
  applyTheme(getActiveTheme() === "light" ? "dark" : "light");
}

export function initTheme() {
  let saved = "dark";
  try {
    saved = localStorage.getItem(THEME_KEY) || localStorage.getItem("theme") || "dark";
  } catch (_) {}
  applyTheme(saved);

  document.getElementById("theme-toggle")?.addEventListener("click", toggleTheme);
  document.getElementById("drawer-theme-btn")?.addEventListener("click", toggleTheme);
}
