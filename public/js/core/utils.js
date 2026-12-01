export function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escAttr(str) {
  return escHtml(str).replace(/`/g, "&#96;");
}

export function escUrl(str) {
  return String(str ?? "")
    .replace(/"/g, "%22")
    .replace(/'/g, "%27")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E");
}

export function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

export function truncate(value, max = 150) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trim()}...`;
}

export function debounce(fn, waitMs = 180) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), waitMs);
  };
}

let toastTimer = null;
export function showToast(message) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = String(message || "");
  el.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove("visible");
  }, 3000);
}

let lastTriggerEl = null;

export function openDialog(title, bodyHtml, { wide = false } = {}) {
  const dialog = document.getElementById("ol-modal-dialog");
  const titleEl = document.getElementById("ol-dialog-title");
  const bodyEl = document.getElementById("ol-dialog-body");
  if (!dialog || !titleEl || !bodyEl) return null;

  lastTriggerEl = document.activeElement;
  dialog.classList.toggle("ol-dialog-wide", Boolean(wide));
  titleEl.textContent = title;
  bodyEl.innerHTML = bodyHtml;

  if (!dialog.dataset.bound) {
    dialog.dataset.bound = "1";
    document.getElementById("ol-dialog-close")?.addEventListener("click", () => closeDialog());
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) closeDialog();
    });
    dialog.addEventListener("close", () => {
      if (lastTriggerEl && typeof lastTriggerEl.focus === "function") {
        lastTriggerEl.focus();
      }
      lastTriggerEl = null;
    });
  }

  if (!dialog.open) {
    dialog.showModal();
  }
  return bodyEl;
}

export function closeDialog() {
  const dialog = document.getElementById("ol-modal-dialog");
  if (dialog?.open) dialog.close();
}
