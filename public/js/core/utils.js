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

export function iconImg(file, cls = "ui-icon", size = 16) {
  return `<img class="${escAttr(cls)}" src="/assets/tabler-icons-3.44.0/icons/outline/${escAttr(file)}.svg" alt="" width="${size}" height="${size}" aria-hidden="true">`;
}

export async function copyToClipboard(text) {
  const value = String(text ?? "");
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch (_) {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      return document.execCommand("copy");
    } catch (_) {
      return false;
    } finally {
      document.body.removeChild(ta);
    }
  }
}

export function formatShortDate(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function openPromptDialog(title, label, { placeholder = "", initialValue = "", confirmLabel = "Confirm" } = {}) {
  return new Promise((resolve) => {
    const body = openDialog(title, `
      <form id="ol-prompt-form" style="display:flex;flex-direction:column;gap:14px">
        <div class="field-group">
          <label class="field-label" for="ol-prompt-input">${escHtml(label)}</label>
          <input type="text" id="ol-prompt-input" class="field-input" value="${escAttr(initialValue)}" placeholder="${escAttr(placeholder)}" required maxlength="500">
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px">
          <button type="button" class="btn btn-secondary" id="ol-prompt-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">${escHtml(confirmLabel)}</button>
        </div>
      </form>
    `);
    if (!body) { resolve(null); return; }
    const dialog = document.getElementById("ol-modal-dialog");
    const input = body.querySelector("#ol-prompt-input");
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    body.querySelector("#ol-prompt-cancel")?.addEventListener("click", () => {
      closeDialog();
      finish(null);
    });
    body.querySelector("#ol-prompt-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const val = input.value.trim();
      if (!val) return;
      closeDialog();
      finish(val);
    });
    dialog?.addEventListener("close", () => finish(null), { once: true });
    input?.focus();
  });
}

export function openConfirmDialog(title, message, { confirmLabel = "Confirm", danger = false } = {}) {
  return new Promise((resolve) => {
    const body = openDialog(title, `
      <div style="display:flex;flex-direction:column;gap:16px">
        <p class="muted-note">${escHtml(message)}</p>
        <div style="display:flex;justify-content:flex-end;gap:10px">
          <button type="button" class="btn btn-secondary" id="ol-confirm-cancel">Cancel</button>
          <button type="button" class="btn ${danger ? "btn-danger" : "btn-primary"}" id="ol-confirm-ok">${escHtml(confirmLabel)}</button>
        </div>
      </div>
    `);
    if (!body) { resolve(false); return; }
    const dialog = document.getElementById("ol-modal-dialog");
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    body.querySelector("#ol-confirm-cancel")?.addEventListener("click", () => {
      closeDialog();
      finish(false);
    });
    body.querySelector("#ol-confirm-ok")?.addEventListener("click", () => {
      closeDialog();
      finish(true);
    });
    dialog?.addEventListener("close", () => finish(false), { once: true });
  });
}
