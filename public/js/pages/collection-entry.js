import { initTheme } from "/js/core/theme.js";
import { initNavigation } from "/js/core/nav.js";
import { initAuth, onAuthChange } from "/js/core/auth.js";
import { bindGridInteractions, syncBookmarkButtons } from "/js/features/card-renderer.js";

function bindSubmitTriggers() {
  const onSubmitClick = async () => {
    const drawer = document.getElementById("mobile-nav-drawer");
    if (drawer?.open) drawer.close();
    const { openSubmitModal } = await import("/js/features/submit-modal.js");
    openSubmitModal();
  };

  document.getElementById("submit-app-btn")?.addEventListener("click", onSubmitClick);
  document.getElementById("drawer-submit-btn")?.addEventListener("click", onSubmitClick);
}

document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  initNavigation();
  initAuth();
  bindSubmitTriggers();

  document.querySelectorAll(".app-grid").forEach((grid) => {
    bindGridInteractions(grid);
  });
  onAuthChange(() => syncBookmarkButtons(document, { forceRefresh: true }));
});
