import { initTheme } from "/js/core/theme.js";
import { initNavigation } from "/js/core/nav.js";
import { initAuth, completeOAuthCallback, retryOAuthProvisioning, renderSignInButtonsHtml, bindSignInButtons } from "/js/core/auth.js";

const CALLBACK_FAILURE_KEY = "openlib_callback_failure";

function savedFailure() {
  try {
    const raw = sessionStorage.getItem(CALLBACK_FAILURE_KEY);
    if (!raw) return null;
    if (raw === "provision" || raw === "exchange") return { kind: raw, uid: null };
    const parsed = JSON.parse(raw);
    if (parsed && (parsed.kind === "provision" || parsed.kind === "exchange")) {
      return {
        kind: parsed.kind,
        uid: typeof parsed.uid === "string" && parsed.uid ? parsed.uid : null
      };
    }
    return null;
  } catch (_) { return null; }
}

function saveFailure(kind, uid = null) {
  try {
    const payload = kind === "provision" && typeof uid === "string" && uid
      ? { kind, uid }
      : { kind };
    sessionStorage.setItem(CALLBACK_FAILURE_KEY, JSON.stringify(payload));
  } catch (_) {}
}

function clearFailure() {
  try { sessionStorage.removeItem(CALLBACK_FAILURE_KEY); } catch (_) {}
}

function showFailure(statusBox, kind, expectedUid = null) {
  if (!statusBox) return;
  const canRetry = kind === "provision" || kind === "mismatch";
  const title = kind === "mismatch"
    ? "Different account active"
    : canRetry
      ? "Account setup needs another try"
      : "Sign-in could not be completed";
  const body = kind === "mismatch"
    ? "Another account is signed in on this browser. Switch back to the original account to finish setup, or cancel this setup and sign in again."
    : canRetry
      ? "Your identity connected, but OpenLib could not finish account setup. Retry using this session."
      : "The sign-in attempt did not create a valid session. Start a new sign-in to continue.";
  statusBox.innerHTML = `
    <h1>${title}</h1>
    <p class="muted-note">${body}</p>
    <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;align-items:center">
      ${canRetry ? '<button type="button" class="btn btn-primary" id="auth-callback-retry">Retry account setup</button>' : renderSignInButtonsHtml()}
      ${kind === "mismatch" ? '<button type="button" class="btn btn-secondary" id="auth-callback-cancel">Start a new sign-in</button>' : '<a href="/" class="btn btn-secondary">Return Home</a>'}
    </div>`;
  if (!canRetry) bindSignInButtons(statusBox);
  if (canRetry) statusBox.querySelector("#auth-callback-retry")?.addEventListener("click", () => retryProvisioning(statusBox, expectedUid));
  if (kind === "mismatch") {
    statusBox.querySelector("#auth-callback-cancel")?.addEventListener("click", () => {
      clearFailure();
      showFailure(statusBox, "exchange");
    });
  }
}

async function retryProvisioning(statusBox, expectedUid = null) {
  const effectiveUid = expectedUid ?? savedFailure()?.uid ?? null;
  statusBox.innerHTML = '<h1>Retrying account setup...</h1><p class="muted-note">Please wait.</p>';
  try {
    const nextPath = await retryOAuthProvisioning({ expectedUid: effectiveUid });
    clearFailure();
    window.location.replace(nextPath);
  } catch (err) {
    if (err?.code === "auth/account-mismatch") {
      saveFailure("provision", effectiveUid || err.expectedUid || null);
      showFailure(statusBox, "mismatch", effectiveUid || err.expectedUid || null);
      return;
    }
    const kind = err?.code === "auth/session-missing" ? "exchange" : "provision";
    const uid = kind === "provision" ? (effectiveUid || err?.uid || null) : null;
    saveFailure(kind, uid);
    showFailure(statusBox, kind, uid);
  }
}

async function runCallback(statusBox) {
  if (statusBox) statusBox.innerHTML = '<h1>Checking your account...</h1><p class="muted-note">Please wait.</p>';
  try {
    const nextPath = await completeOAuthCallback();
    clearFailure();
    window.location.replace(nextPath);
  } catch (err) {
    const kind = err?.code === "auth/provision-failed" ? "provision" : "exchange";
    const uid = kind === "provision" ? (err?.uid || null) : null;
    saveFailure(kind, uid);
    showFailure(statusBox, kind, uid);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  initNavigation();

  const statusBox = document.getElementById("auth-callback-status");
  initAuth({ handleRedirect: false });
  const url = new URL(window.location.href);
  const failure = savedFailure();
  if (!url.searchParams.has("code") && !url.searchParams.has("error") && failure) {
    if (failure.kind === "provision") retryProvisioning(statusBox, failure.uid);
    else showFailure(statusBox, "exchange");
  } else {
    runCallback(statusBox);
  }
});
