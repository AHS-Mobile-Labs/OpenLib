import { initTheme } from "/js/core/theme.js";
import { initNavigation } from "/js/core/nav.js";
import { initAuth } from "/js/core/auth.js";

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

export function initPageShell(onReady) {
  document.addEventListener("DOMContentLoaded", () => {
    initTheme();
    initNavigation();
    initAuth();
    bindSubmitTriggers();
    if (typeof onReady === "function") onReady();
  });
}
