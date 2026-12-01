import { initPageShell } from "/js/core/bootstrap.js";

initPageShell(() => {
  const searchInput = document.getElementById("rankings-search");
  const categorySelect = document.getElementById("rankings-category");
  const rows = [...document.querySelectorAll("#rankings-tbody .rankings-row")];
  const emptyEl = document.getElementById("rankings-empty");
  if (!rows.length) return;

  const applyFilter = () => {
    const q = (searchInput?.value || "").trim().toLowerCase();
    const cat = categorySelect?.value || "All";
    let visible = 0;
    for (const row of rows) {
      const rowCat = row.dataset.category || "";
      const name = row.dataset.name || "";
      const lic = row.dataset.license || "";
      const matchCat = cat === "All" || rowCat === cat;
      const matchQ = !q || name.includes(q) || lic.includes(q) || rowCat.toLowerCase().includes(q);
      const show = matchCat && matchQ;
      row.hidden = !show;
      if (show) visible += 1;
    }
    if (emptyEl) emptyEl.hidden = visible > 0;
  };

  searchInput?.addEventListener("input", applyFilter);
  categorySelect?.addEventListener("change", applyFilter);
});
