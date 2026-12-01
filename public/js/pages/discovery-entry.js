import { initTheme } from "/js/core/theme.js";
import { initNavigation } from "/js/core/nav.js";
import { initAuth, onAuthChange } from "/js/core/auth.js";
import { initDiscovery } from "/js/features/discovery.js";
import { syncBookmarkButtons } from "/js/features/card-renderer.js";

function bindSubmitTriggers() {
  const onSubmitClick = async () => {
    const drawer = document.getElementById("mobile-nav-drawer");
    if (drawer?.open) drawer.close();
    const { openSubmitModal } = await import("/js/features/submit-modal.js");
    openSubmitModal();
  };

  document.getElementById("submit-app-btn")?.addEventListener("click", onSubmitClick);
  document.getElementById("drawer-submit-btn")?.addEventListener("click", onSubmitClick);

  document.addEventListener("keydown", (e) => {
    if (e.altKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      onSubmitClick();
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  initNavigation();
  initAuth();
  initDiscovery();
  bindSubmitTriggers();
  onAuthChange(() => syncBookmarkButtons(document, { forceRefresh: true }));
});
