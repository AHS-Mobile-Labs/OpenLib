import { initPageShell } from "/js/core/bootstrap.js";
import { slugify } from "/js/core/utils.js";

initPageShell(() => {
  const form = document.getElementById("compare-switcher-form");
  if (!form) return;
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const appA = document.getElementById("compare-app-a")?.value.trim();
    const rawB = document.getElementById("compare-app-b")?.value.trim();
    if (!appA || !rawB) return;
    const slugA = slugify(appA);
    const slugB = slugify(rawB);
    if (!slugA || !slugB) return;
    window.location.href = `/compare/${encodeURIComponent(slugA)}-vs-${encodeURIComponent(slugB)}`;
  });
});
