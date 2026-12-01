import { escHtml, escAttr, openDialog, closeDialog, showToast } from "/js/core/utils.js";
import { apiFetch, getAuthState, handleGoogleSignIn } from "/js/core/auth.js";
import { uploadLogoToStorage, uploadScreenshotToStorage } from "/js/core/supabase-facade.js";

const PLATFORMS = ["Linux", "Windows", "macOS", "Android", "iOS", "Web"];

function renderComparisonEditor(container, initialData) {
  const data = initialData?.columns?.length
    ? structuredClone(initialData)
    : { columns: ["OpenLib Listing", "Alternative"], rows: [{ feature: "Open Source", values: ["Yes", "No"] }] };

  const draw = () => {
    container.innerHTML = `
      <div class="comp-editor">
        <div class="section-head-row" style="margin-bottom:4px">
          <span class="mono-caption">Comparison Table Editor</span>
          <button type="button" class="btn btn-secondary btn-sm" id="comp-add-row">+ Add Row</button>
        </div>
        ${data.rows.map((row, rIdx) => `
          <div class="comp-editor-row" data-row="${rIdx}">
            <input type="text" class="field-input comp-feature" value="${escAttr(row.feature || "")}" placeholder="Feature name">
            ${data.columns.map((_, cIdx) => {
              const rawVal = row.values?.[cIdx];
              const strVal = rawVal === true ? "Yes" : rawVal === false ? "No" : (rawVal ?? "");
              return `<input type="text" class="field-input comp-val" data-col="${cIdx}" value="${escAttr(strVal)}" placeholder="${escAttr(data.columns[cIdx])}">`;
            }).join("")}
            <button type="button" class="btn btn-ghost btn-sm comp-del-row" data-row="${rIdx}" aria-label="Remove row">×</button>
          </div>`).join("")}
      </div>`;
  };

  draw();
  container.addEventListener("click", (e) => {
    if (e.target.closest("#comp-add-row")) {
      data.rows.push({ feature: "", values: data.columns.map(() => "") });
      draw();
    } else if (e.target.closest(".comp-del-row")) {
      const idx = Number(e.target.closest(".comp-del-row").dataset.row);
      if (data.rows.length > 1) {
        data.rows.splice(idx, 1);
        draw();
      }
    }
  });
}

function readComparisonEditor(container) {
  if (!container.querySelector(".comp-editor")) return null;
  const rows = [...container.querySelectorAll(".comp-editor-row")].map((rowEl) => {
    const feature = rowEl.querySelector(".comp-feature")?.value.trim() || "";
    const values = [...rowEl.querySelectorAll(".comp-val")].map((inp) => {
      const v = inp.value.trim();
      if (v.toLowerCase() === "yes" || v.toLowerCase() === "true") return true;
      if (v.toLowerCase() === "no" || v.toLowerCase() === "false") return false;
      return v;
    });
    return { feature, values };
  }).filter((r) => r.feature);
  return rows.length ? { columns: ["This App", "Alternative"], rows } : null;
}

export async function openEditRequestModal(app, { onSubmitted } = {}) {
  const { user } = getAuthState();
  if (!user) {
    const body = openDialog("Sign in to suggest an edit", `
      <p class="muted-note" style="margin-bottom:14px">Sign in with Google to propose improvements, fix links, or update release details.</p>
      <button type="button" class="btn btn-primary" id="er-signin-cta">Sign in with Google</button>
    `);
    body?.querySelector("#er-signin-cta")?.addEventListener("click", handleGoogleSignIn);
    return;
  }

  let categories = [];
  try {
    const taxRes = await apiFetch("/api/taxonomy");
    categories = taxRes?.taxonomy?.categories || [];
  } catch (_) {}

  const body = openDialog(`Suggest Edit — ${app.name}`, `
    <form id="ol-er-form" style="display:flex;flex-direction:column;gap:14px" novalidate>
      <div class="field-group">
        <label class="field-label" for="er-reason">Reason for edit <span class="field-required">*</span></label>
        <input type="text" id="er-reason" class="field-input" required maxlength="300" placeholder="e.g. Updated release version and added Flatpak command">
      </div>
      <div class="field-row">
        <div class="field-group">
          <label class="field-label" for="er-name">App Name</label>
          <input type="text" id="er-name" class="field-input" placeholder="${escAttr(app.name || "")}">
        </div>
        <div class="field-group">
          <label class="field-label" for="er-version">Version</label>
          <input type="text" id="er-version" class="field-input" placeholder="${escAttr(app.version || "")}">
        </div>
      </div>
      <div class="field-row">
        <div class="field-group">
          <label class="field-label" for="er-category">Category</label>
          <select id="er-category" class="field-select">
            <option value="">— Keep current (${escHtml(app.category || "None")}) —</option>
            ${categories.map((c) => `<option value="${escAttr(c.name)}">${escHtml(c.name)}</option>`).join("")}
          </select>
        </div>
        <div class="field-group">
          <label class="field-label" for="er-license">License</label>
          <input type="text" id="er-license" class="field-input" placeholder="${escAttr(app.license || "")}">
        </div>
      </div>
      <div class="field-group">
        <label class="field-label" for="er-description">Short Description</label>
        <textarea id="er-description" class="field-textarea" rows="2" placeholder="${escAttr(app.description || "")}"></textarea>
      </div>
      <div class="field-group">
        <label class="field-label" for="er-full-description">Extended Description</label>
        <textarea id="er-full-description" class="field-textarea" rows="3" placeholder="${escAttr(app.fullDescription || "")}"></textarea>
      </div>
      <div class="field-row">
        <div class="field-group">
          <label class="field-label" for="er-download">Download URL</label>
          <input type="url" id="er-download" class="field-input" placeholder="${escAttr(app.download || "https://…")}">
        </div>
        <div class="field-group">
          <label class="field-label" for="er-source">Source URL</label>
          <input type="url" id="er-source" class="field-input" placeholder="${escAttr(app.source || "https://…")}">
        </div>
      </div>
      <div class="field-row">
        <div class="field-group">
          <label class="field-label" for="er-website">Website URL</label>
          <input type="url" id="er-website" class="field-input" placeholder="${escAttr(app.website || "https://…")}">
        </div>
        <div class="field-group">
          <label class="field-label" for="er-alternative">Alternative To</label>
          <input type="text" id="er-alternative" class="field-input" placeholder="${escAttr(app.alternative || "")}">
        </div>
      </div>
      <div class="field-group">
        <span class="field-label">Platforms</span>
        <div class="btn-group">
          ${PLATFORMS.map((p) => `
            <label class="verified-switch">
              <input type="checkbox" name="er-platforms" value="${escAttr(p)}"${(app.platforms || []).includes(p) ? " checked" : ""}>
              <span>${escHtml(p)}</span>
            </label>`).join("")}
        </div>
      </div>
      <div class="field-row">
        <div class="field-group">
          <label class="field-label" for="er-install-methods">Install Methods (Label | Command per line)</label>
          <textarea id="er-install-methods" class="field-textarea" rows="2" placeholder="Flatpak | flatpak install flathub …"></textarea>
        </div>
        <div class="field-group">
          <label class="field-label" for="er-tags">Tags (comma separated)</label>
          <input type="text" id="er-tags" class="field-input" placeholder="${escAttr((app.tags || []).join(", "))}">
        </div>
      </div>
      <div class="field-row">
        <div class="field-group">
          <label class="field-label" for="er-logo-file">Upload Replacement Logo</label>
          <input type="file" id="er-logo-file" class="field-input" accept="image/png,image/jpeg,image/webp,image/svg+xml">
        </div>
        <div class="field-group">
          <label class="field-label" for="er-screenshots-files">Add Screenshots</label>
          <input type="file" id="er-screenshots-files" class="field-input" accept="image/png,image/jpeg,image/webp" multiple>
        </div>
      </div>
      <div>
        <button type="button" class="btn btn-secondary btn-sm" id="er-comp-toggle">Edit Comparison Matrix</button>
        <div id="er-comp-box" style="margin-top:10px"></div>
      </div>
      <p id="er-form-msg" class="form-msg" hidden></p>
      <div style="display:flex;justify-content:flex-end;gap:10px">
        <button type="button" class="btn btn-secondary" id="er-cancel-btn">Cancel</button>
        <button type="submit" class="btn btn-primary" id="er-submit-btn">Submit Edit Request</button>
      </div>
    </form>
  `, { wide: true });

  if (!body) return;
  const form = body.querySelector("#ol-er-form");
  const compBox = body.querySelector("#er-comp-box");
  const compToggle = body.querySelector("#er-comp-toggle");
  const msgEl = body.querySelector("#er-form-msg");

  if (app.comparisonData?.columns?.length) {
    compToggle.hidden = true;
    renderComparisonEditor(compBox, app.comparisonData);
  } else {
    compToggle?.addEventListener("click", () => {
      compToggle.hidden = true;
      renderComparisonEditor(compBox, null);
    });
  }

  body.querySelector("#er-cancel-btn")?.addEventListener("click", closeDialog);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const reason = body.querySelector("#er-reason").value.trim();
    if (reason.length < 5) {
      msgEl.hidden = false;
      msgEl.className = "form-msg error";
      msgEl.textContent = "Please provide an explanation (at least 5 characters).";
      return;
    }

    const submitBtn = body.querySelector("#er-submit-btn");
    submitBtn.disabled = true;
    submitBtn.textContent = "Submitting…";
    msgEl.hidden = true;

    try {
      const changes = {};
      const mapFields = [
        ["er-name", "name"], ["er-version", "version"], ["er-category", "category"],
        ["er-license", "license"], ["er-description", "description"],
        ["er-full-description", "fullDescription"], ["er-download", "download"],
        ["er-source", "source"], ["er-website", "website"], ["er-alternative", "alternative"]
      ];
      mapFields.forEach(([id, key]) => {
        const val = body.querySelector(`#${id}`)?.value.trim();
        if (val) changes[key] = val;
      });

      const tagsVal = body.querySelector("#er-tags")?.value.trim();
      if (tagsVal) changes.tags = tagsVal.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);

      const installRaw = body.querySelector("#er-install-methods")?.value.trim();
      if (installRaw) {
        const parsed = installRaw.split("\n").map((line) => {
          const idx = line.indexOf("|");
          if (idx === -1) return null;
          return { label: line.slice(0, idx).trim(), command: line.slice(idx + 1).trim() };
        }).filter((m) => m && m.label && m.command);
        if (parsed.length) changes.installMethods = parsed;
      }

      const selectedPlatforms = [...body.querySelectorAll('input[name="er-platforms"]:checked')].map((cb) => cb.value);
      const currPlats = app.platforms || [];
      if (selectedPlatforms.length && (selectedPlatforms.length !== currPlats.length || selectedPlatforms.some((p) => !currPlats.includes(p)))) {
        changes.platforms = selectedPlatforms;
      }

      const logoFile = body.querySelector("#er-logo-file")?.files?.[0];
      if (logoFile) changes.logo = await uploadLogoToStorage(logoFile, app.id);

      const screenFiles = [...(body.querySelector("#er-screenshots-files")?.files || [])];
      if (screenFiles.length) {
        const uploaded = await Promise.all(screenFiles.map((f, idx) => uploadScreenshotToStorage(f, app.id, idx)));
        changes.screenshots = [...(app.screenshots || []), ...uploaded];
      }

      const nextComp = readComparisonEditor(compBox);
      if (nextComp && JSON.stringify(nextComp) !== JSON.stringify(app.comparisonData || null)) {
        changes.comparisonData = nextComp;
      }

      if (!Object.keys(changes).length) {
        throw new Error("No changes entered. Modify at least one field.");
      }

      await apiFetch("/api/edit-requests", {
        method: "POST",
        body: { appId: app.id, changes, reason },
        requireAuth: true
      });
      closeDialog();
      showToast("Edit request submitted for review");
      if (typeof onSubmitted === "function") await onSubmitted();
    } catch (err) {
      msgEl.hidden = false;
      msgEl.className = "form-msg error";
      msgEl.textContent = err.message || "Failed to submit edit request.";
      submitBtn.disabled = false;
      submitBtn.textContent = "Submit Edit Request";
    }
  });
}
