export function initNavigation() {
  const menuBtn = document.getElementById("mobile-menu-btn");
  const drawer = document.getElementById("mobile-nav-drawer");
  const closeBtn = document.getElementById("mobile-drawer-close");

  if (menuBtn && drawer) {
    const closeDrawer = () => {
      if (drawer.open) drawer.close();
      menuBtn.setAttribute("aria-expanded", "false");
    };

    menuBtn.addEventListener("click", () => {
      if (!drawer.open) {
        drawer.showModal();
        menuBtn.setAttribute("aria-expanded", "true");
        closeBtn?.focus();
      }
    });

    closeBtn?.addEventListener("click", closeDrawer);

    drawer.addEventListener("click", (e) => {
      if (e.target === drawer) closeDrawer();
    });

    drawer.addEventListener("close", () => {
      menuBtn.setAttribute("aria-expanded", "false");
      menuBtn.focus();
    });

    drawer.querySelectorAll("a.drawer-link").forEach((link) => {
      link.addEventListener("click", () => {
        if (drawer.open) drawer.close();
      });
    });
  }

  // Desktop auth dropdown
  const authTrigger = document.getElementById("auth-trigger");
  const authDropdown = document.getElementById("auth-dropdown");

  if (authTrigger && authDropdown) {
    const setOpen = (open) => {
      authDropdown.classList.toggle("open", open);
      authTrigger.setAttribute("aria-expanded", String(open));
    };

    authTrigger.addEventListener("click", (e) => {
      e.stopPropagation();
      setOpen(!authDropdown.classList.contains("open"));
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest("#auth-menu")) {
        setOpen(false);
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && authDropdown.classList.contains("open")) {
        setOpen(false);
        authTrigger.focus();
      }
    });
  }
}
