import { initTheme } from "/js/core/theme.js";
import { initNavigation } from "/js/core/nav.js";
import { initAuth, completeOAuthCallback, renderSignInButtonsHtml, bindSignInButtons } from "/js/core/auth.js";

const CALLBACK_FAILURE_KEY = "openlib_callback_failure";

function savedFailure() {
  try {
    const kind = sessionStorage.getItem(CALLBACK_FAILURE_KEY);
    return kind === "provision" || kind === "exchange" ? kind : null;
  } catch (_) { return null; }
}

function showFailure(statusBox, kind) {
  if (!statusBox) return;
  const canRetry = kind === "provision";
  statusBox.innerHTML = `
    <h1>${canRetry ? "Account setup needs another try" : "Sign-in could not be completed"}</h1>
    <p class="muted-note">${canRetry
      ? "Your identity connected, but OpenLib could not finish account setup. Retry using this session."
      : "The sign-in attempt did not create a valid session. Start a new sign-in to continue."}</p>
    <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;align-items:center">
      ${canRetry ? '<button type="button" class="btn btn-primary" id="auth-callback-retry">Retry account setup</button>' : renderSignInButtonsHtml()}
      <a href="/" class="btn btn-secondary">Return Home</a>
    </div>`;
  if (!canRetry) bindSignInButtons(statusBox);
  if (canRetry) statusBox.querySelector("#auth-callback-retry")?.addEventListener("click", () => runCallback(statusBox));
}

async function runCallback(statusBox) {
  if (statusBox) statusBox.innerHTML = '<h1>Checking your account...</h1><p class="muted-note">Please wait.</p>';
  try {
    const nextPath = await completeOAuthCallback();
    try { sessionStorage.removeItem(CALLBACK_FAILURE_KEY); } catch (_) {}
    window.location.replace(nextPath);
  } catch (err) {
    const kind = err?.code === "auth/provision-failed" ? "provision" : "exchange";
    try { sessionStorage.setItem(CALLBACK_FAILURE_KEY, kind); } catch (_) {}
    showFailure(statusBox, kind);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  initNavigation();

  const statusBox = document.getElementById("auth-callback-status");
  initAuth({ handleRedirect: false });
  const url = new URL(window.location.href);
  if (!url.searchParams.has("code") && !url.searchParams.has("error") && savedFailure()) {
    showFailure(statusBox, savedFailure());
  } else {
    runCallback(statusBox);
  }
});
