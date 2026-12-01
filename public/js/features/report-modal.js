import { escHtml, openDialog, closeDialog, showToast } from "/js/core/utils.js";
import { apiFetch, getAuthState, handleGoogleSignIn } from "/js/core/auth.js";

export function openReportModal(appId, appName) {
  const { user } = getAuthState();
  if (!user) {
    const body = openDialog("Sign in to report", `
      <p>Sign in with your OpenLib account to submit a report for <strong>${escHtml(appName || appId)}</strong>.</p>
      <button type="button" class="btn btn-primary" id="report-signin-cta">Sign in with Google</button>
    `);
    body?.querySelector("#report-signin-cta")?.addEventListener("click", handleGoogleSignIn);
    return;
  }

  const body = openDialog(`Report ${appName || "App"}`, `
    <form id="ol-report-form" novalidate style="display:flex;flex-direction:column;gap:16px">
      <div class="field-group">
        <label class="field-label" for="ol-report-reason">Reason <span class="field-required">*</span></label>
        <select id="ol-report-reason" class="field-select" required>
          <option value="">— Select a reason —</option>
          <option value="broken-link">Broken download or source link</option>
          <option value="wrong-info">Incorrect information</option>
          <option value="malware">Possible malware or security concern</option>
          <option value="duplicate">Duplicate entry</option>
          <option value="other">Other</option>
        </select>
      </div>
      <div class="field-group">
        <label class="field-label" for="ol-report-details">Additional details <span class="field-optional">(optional)</span></label>
        <textarea id="ol-report-details" class="field-textarea" rows="3" maxlength="500" placeholder="Describe the issue…"></textarea>
      </div>
      <div class="form-msg" id="ol-report-msg" role="alert"></div>
      <button type="submit" class="btn btn-primary" id="ol-report-submit">Submit Report</button>
    </form>
  `);

  const form = body?.querySelector("#ol-report-form");
  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const reason = body.querySelector("#ol-report-reason").value;
    const details = body.querySelector("#ol-report-details").value.trim();
    const msg = body.querySelector("#ol-report-msg");
    const btn = body.querySelector("#ol-report-submit");

    if (!reason) {
      msg.textContent = "Please select a reason.";
      msg.className = "form-msg error";
      return;
    }

    btn.disabled = true;
    btn.textContent = "Submitting…";
    try {
      await apiFetch("/api/reports", {
        method: "POST",
        requireAuth: true,
        body: { appId, appName, reason, details }
      });
      closeDialog();
      showToast("Report submitted. Thank you for helping keep OpenLib accurate.");
    } catch (err) {
      msg.textContent = err?.message || "Could not submit report.";
      msg.className = "form-msg error";
      btn.disabled = false;
      btn.textContent = "Submit Report";
    }
  });
}
