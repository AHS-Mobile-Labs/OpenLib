import { escHtml, escAttr, openDialog, closeDialog, showToast } from "/js/core/utils.js";
import { apiFetch, getAuthState, handleGoogleSignIn } from "/js/core/auth.js";
import { uploadLogoToStorage, uploadScreenshotToStorage } from "/js/core/supabase-facade.js";

const FALLBACK_CATEGORIES = [
  "Communication", "Development", "Education", "Entertainment", "Finance",
  "Games", "Graphics & Design", "Media", "Network", "Office", "Privacy",
  "Productivity", "Security", "System", "Utility", "Web & Internet", "Other"
];

export async function openSubmitModal() {
  const { user } = getAuthState();
  if (!user) {
    const body = openDialog("Sign in to submit an app", `
      <p>Sign in with Google to submit a free, open-source software listing for community review.</p>
      <button type="button" class="btn btn-primary" id="submit-signin-cta">Sign in with Google</button>
    `);
    body?.querySelector("#submit-signin-cta")?.addEventListener("click", handleGoogleSignIn);
    return;
  }

  let categories = FALLBACK_CATEGORIES.map((name) => ({ name, subcategories: [] }));
  let orgs = [];
  try {
    const [taxRes, orgRes] = await Promise.all([
      apiFetch("/api/taxonomy").catch(() => null),
      apiFetch(`/api/organizations?userId=${encodeURIComponent(user.uid)}`).catch(() => null)
    ]);
    if (Array.isArray(taxRes?.taxonomy?.categories) && taxRes.taxonomy.categories.length) {
      categories = taxRes.taxonomy.categories;
    }
    if (Array.isArray(orgRes?.organizations)) {
      orgs = orgRes.organizations;
    }
  } catch (_) {}

  const body = openDialog("Submit an Open-Source App", `
    <form id="ol-submit-form" novalidate style="display:flex;flex-direction:column;gap:16px">
      ${orgs.length ? `
        <div class="field-group">
          <label class="field-label" for="ol-sub-owner">Submit as</label>
          <select id="ol-sub-owner" class="field-select">
            <option value="user">Personal account</option>
            ${orgs.map((o) => `<option value="${escAttr(o.id)}">Organization: ${escHtml(o.name)}</option>`).join("")}
          </select>
        </div>` : ""}
      <div class="field-row">
        <div class="field-group">
          <label class="field-label" for="ol-sub-name">App Name <span class="field-required">*</span></label>
          <input type="text" id="ol-sub-name" class="field-input" required maxlength="100" placeholder="e.g. Inkscape">
        </div>
        <div class="field-group">
          <label class="field-label" for="ol-sub-alt">Alternative to <span class="field-required">*</span></label>
          <input type="text" id="ol-sub-alt" class="field-input" required maxlength="200" placeholder="e.g. Adobe Illustrator">
        </div>
      </div>
      <div class="field-row">
        <div class="field-group">
          <label class="field-label" for="ol-sub-category">Category <span class="field-required">*</span></label>
          <select id="ol-sub-category" class="field-select" required>
            <option value="">— Select category —</option>
            ${categories.map((c) => `<option value="${escAttr(c.name)}">${escHtml(c.name)}</option>`).join("")}
          </select>
        </div>
        <div class="field-group">
          <label class="field-label" for="ol-sub-subcategory">Subcategory</label>
          <select id="ol-sub-subcategory" class="field-select" disabled>
            <option value="General">General</option>
          </select>
        </div>
      </div>
      <div class="field-row">
        <div class="field-group">
          <label class="field-label" for="ol-sub-license">License <span class="field-required">*</span></label>
          <select id="ol-sub-license" class="field-select" required>
            <option value="">— Select license —</option>
            <option value="MIT">MIT</option>
            <option value="GPL-3.0">GPL-3.0</option>
            <option value="GPL-2.0">GPL-2.0</option>
            <option value="Apache-2.0">Apache-2.0</option>
            <option value="BSD-3-Clause">BSD-3-Clause</option>
            <option value="MPL-2.0">MPL-2.0</option>
            <option value="AGPL-3.0">AGPL-3.0</option>
            <option value="LGPL-3.0">LGPL-3.0</option>
            <option value="Unlicense">Unlicense</option>
            <option value="Other">Other</option>
          </select>
        </div>
        <div class="field-group">
          <label class="field-label" for="ol-sub-maintainer">Maintainer <span class="field-required">*</span></label>
          <select id="ol-sub-maintainer" class="field-select" required>
            <option value="individual">Individual</option>
            <option value="organization">Organization</option>
          </select>
        </div>
      </div>
      <div class="field-group">
        <label class="field-label" for="ol-sub-desc">Short Description <span class="field-required">*</span></label>
        <textarea id="ol-sub-desc" class="field-textarea" rows="2" required maxlength="300" placeholder="One-sentence summary of what this app does."></textarea>
      </div>
      <div class="field-group">
        <label class="field-label" for="ol-sub-uses">Uses / Problem it solves <span class="field-required">*</span></label>
        <textarea id="ol-sub-uses" class="field-textarea" rows="2" required maxlength="300" placeholder="What problem does this app solve?"></textarea>
      </div>
      <div class="field-row">
        <div class="field-group">
          <label class="field-label" for="ol-sub-download">Download URL <span id="ol-sub-dl-req" class="field-required">*</span></label>
          <input type="url" id="ol-sub-download" class="field-input" required placeholder="https://example.org/download">
        </div>
        <div class="field-group">
          <label class="field-label" for="ol-sub-source">Source Code URL <span class="field-required">*</span></label>
          <input type="url" id="ol-sub-source" class="field-input" required placeholder="https://github.com/...">
        </div>
      </div>
      <div class="field-row">
        <div class="field-group">
          <label class="field-label" for="ol-sub-website">Official Website <span id="ol-sub-web-req" class="field-required" hidden>*</span></label>
          <input type="url" id="ol-sub-website" class="field-input" placeholder="https://example.org">
        </div>
        <div class="field-group">
          <label class="field-label" for="ol-sub-version">Version <span class="field-optional">(optional)</span></label>
          <input type="text" id="ol-sub-version" class="field-input" maxlength="30" placeholder="e.g. 1.4.0">
        </div>
      </div>
      <div class="field-row">
        <div class="field-group">
          <label class="field-label" for="ol-sub-logo-file">Upload Logo <span class="field-optional">(optional)</span></label>
          <input type="file" id="ol-sub-logo-file" class="field-input" accept=".jpg,.jpeg,.png,.webp,.svg">
        </div>
        <div class="field-group">
          <label class="field-label" for="ol-sub-logo-url">Or Logo URL</label>
          <input type="url" id="ol-sub-logo-url" class="field-input" placeholder="https://.../logo.png">
        </div>
      </div>
      <div class="field-group">
        <label class="field-label" for="ol-sub-screenshots">Screenshots <span class="field-optional">(optional, up to 8)</span></label>
        <input type="file" id="ol-sub-screenshots" class="field-input" accept=".jpg,.jpeg,.png,.webp" multiple>
      </div>
      <div class="field-group">
        <span class="field-label">Supported Platforms <span class="field-required">*</span></span>
        <div class="filter-chips">
          ${["Linux", "Windows", "macOS", "Android", "iOS", "Web"].map((p) => `
            <label class="verified-switch"><input type="checkbox" name="ol-sub-platforms" value="${p}"> <span>${p}</span></label>
          `).join("")}
        </div>
      </div>
      <div class="form-msg" id="ol-sub-msg" role="alert"></div>
      <button type="submit" class="btn btn-primary" id="ol-sub-btn">Submit App for Review</button>
    </form>
  `, { wide: true });

  if (!body) return;

  const catSelect = body.querySelector("#ol-sub-category");
  const subSelect = body.querySelector("#ol-sub-subcategory");
  catSelect?.addEventListener("change", () => {
    const group = categories.find((c) => c.name === catSelect.value);
    const subs = ["General", ...((group?.subcategories || []).filter((s) => s !== "General"))];
    subSelect.innerHTML = subs.map((s) => `<option value="${escAttr(s)}">${escHtml(s)}</option>`).join("");
    subSelect.disabled = !catSelect.value;
  });

  const dlInput = body.querySelector("#ol-sub-download");
  const webInput = body.querySelector("#ol-sub-website");
  const dlReq = body.querySelector("#ol-sub-dl-req");
  const webReq = body.querySelector("#ol-sub-web-req");
  body.querySelectorAll("input[name='ol-sub-platforms']").forEach((cb) => {
    cb.addEventListener("change", () => {
      const checked = [...body.querySelectorAll("input[name='ol-sub-platforms']:checked")].map((el) => el.value);
      const webOnly = checked.length === 1 && checked[0] === "Web";
      dlInput.required = !webOnly;
      webInput.required = webOnly;
      if (dlReq) dlReq.hidden = webOnly;
      if (webReq) webReq.hidden = !webOnly;
    });
  });

  const form = body.querySelector("#ol-submit-form");
  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = body.querySelector("#ol-sub-msg");
    const btn = body.querySelector("#ol-sub-btn");
    const name = body.querySelector("#ol-sub-name").value.trim();
    const alternative = body.querySelector("#ol-sub-alt").value.trim();
    const category = catSelect.value;
    const subcategory = subSelect.value || "General";
    const license = body.querySelector("#ol-sub-license").value;
    const maintainer = body.querySelector("#ol-sub-maintainer").value;
    const description = body.querySelector("#ol-sub-desc").value.trim();
    const uses = body.querySelector("#ol-sub-uses").value.trim();
    const download = dlInput.value.trim();
    const source = body.querySelector("#ol-sub-source").value.trim();
    const website = webInput.value.trim();
    const version = body.querySelector("#ol-sub-version").value.trim();
    const platforms = [...body.querySelectorAll("input[name='ol-sub-platforms']:checked")].map((el) => el.value);

    const webOnly = platforms.length === 1 && platforms[0] === "Web";
    if (!name || !alternative || !category || !license || !description || !uses || !source || !platforms.length) {
      msg.textContent = "Please complete all required fields and pick at least one platform.";
      msg.className = "form-msg error";
      return;
    }
    if (webOnly && !website) {
      msg.textContent = "Website URL is required for Web-only apps.";
      msg.className = "form-msg error";
      return;
    }
    if (!webOnly && !download) {
      msg.textContent = "Download URL is required.";
      msg.className = "form-msg error";
      return;
    }

    btn.disabled = true;
    btn.textContent = "Submitting…";
    try {
      let logo = body.querySelector("#ol-sub-logo-url").value.trim();
      const logoFile = body.querySelector("#ol-sub-logo-file")?.files?.[0];
      if (logoFile) {
        logo = await uploadLogoToStorage(logoFile, name);
      }

      const screenshots = [];
      const shotFiles = [...(body.querySelector("#ol-sub-screenshots")?.files || [])].slice(0, 8);
      for (let i = 0; i < shotFiles.length; i += 1) {
        const uploadedUrl = await uploadScreenshotToStorage(shotFiles[i], name, i);
        if (uploadedUrl) screenshots.push(uploadedUrl);
      }

      const ownerVal = body.querySelector("#ol-sub-owner")?.value || "user";
      const ownerPayload = ownerVal !== "user" ? { ownerType: "organization", ownerId: ownerVal } : {};

      await apiFetch("/api/submissions", {
        method: "POST",
        requireAuth: true,
        body: {
          name,
          alternative,
          category,
          subcategory,
          license,
          maintainer,
          description,
          uses,
          download,
          source,
          website,
          version,
          logo,
          screenshots,
          platforms,
          ...ownerPayload
        }
      });

      closeDialog();
      showToast("App submitted! A maintainer will review it shortly.");
    } catch (err) {
      msg.textContent = err?.message || "Submission failed.";
      msg.className = "form-msg error";
      btn.disabled = false;
      btn.textContent = "Submit App for Review";
    }
  });
}
