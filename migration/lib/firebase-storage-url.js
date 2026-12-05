const FIREBASE_HOSTS = new Set([
  "firebasestorage.googleapis.com",
  "openlib-f7bf1.firebasestorage.app"
]);
const FIREBASE_BUCKETS = new Set([
  "openlib-f7bf1.appspot.com",
  "openlib-f7bf1.firebasestorage.app"
]);

function extractFirebaseObjectPath(input) {
  if (typeof input !== "string" || !input || input.trim() !== input) return null;
  let url;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port || !FIREBASE_HOSTS.has(url.hostname) ||
      url.username || url.password || url.hash) return null;

  const parts = url.pathname.split("/");
  if (parts[0] !== "" || parts[1] !== "v0" || parts[2] !== "b" ||
      !FIREBASE_BUCKETS.has(parts[3]) || parts[4] !== "o") return null;
  const encoded = parts.slice(5).join("/");
  if (!encoded) return null;

  try {
    const objectPath = decodeURIComponent(encoded);
    if (!objectPath || objectPath.startsWith("/") || /[\\\u0000-\u001f\u007f]/.test(objectPath) ||
        objectPath.split("/").some(part => part === "." || part === "..")) return null;
    return objectPath;
  } catch {
    return null;
  }
}

module.exports = { extractFirebaseObjectPath };
