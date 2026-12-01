import { initTheme } from "/js/core/theme.js";
import { initNavigation } from "/js/core/nav.js";
import { initAuth, onAuthChange, renderSignInButtonsHtml, bindSignInButtons } from "/js/core/auth.js";
import { escHtml } from "/js/core/utils.js";

const POST_LOGIN_PATH_KEY = "openlib_post_login_path";

function peekSavedRedirect() {
  try {
    const next = sessionStorage.getItem(POST_LOGIN_PATH_KEY);
    if (next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/auth/callback")) {
      return next;
    }
  } catch (_) {}
  return "/";
}

document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  initNavigation();

  const statusBox = document.getElementById("auth-callback-status");
  const url = new URL(window.location.href);
  const errCode = url.searchParams.get("error") || "";
  const errDesc = url.searchParams.get("error_description") || errCode;
  const nextPath = peekSavedRedirect();

  if (errDesc && statusBox) {
    const isCancelled = errCode === "access_denied" || /cancel|denied/i.test(errDesc);
    statusBox.innerHTML = `
      <h1>${isCancelled ? "Sign-in was cancelled" : "Sign-in could not be completed"}</h1>
      <p class="muted-note">${escHtml(errDesc)}</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;align-items:center">
        ${renderSignInButtonsHtml()}
        <a href="/" class="btn btn-secondary">Return Home</a>
      </div>`;
    bindSignInButtons(statusBox);
    initAuth();
    return;
  }

  initAuth();
  const stop = onAuthChange((auth) => {
    if (!auth.authReady) return;
    stop();
    window.location.replace(nextPath);
  });
});
