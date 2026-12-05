const test = require("node:test");
const assert = require("node:assert/strict");
const lock = require("../package-lock.json");

test("patched WebSocket transitive dependencies resolve from the Functions lockfile", () => {
  assert.equal(lock.packages["node_modules/websocket-driver"].version, "0.8.3");
  assert.equal(lock.packages["node_modules/websocket-extensions"].version, "0.3.0");
  assert.equal(require("websocket-driver/package.json").version, "0.8.3");
  assert.equal(require("websocket-extensions/package.json").version, "0.3.0");
  assert.equal(typeof require("websocket-driver").client, "function");
});

test("Firebase Admin and Functions load with the patched dependency graph", () => {
  assert.equal(typeof require("firebase-admin").initializeApp, "function");
  assert.equal(typeof require("firebase-functions/v2/https").onRequest, "function");
  const handlers = require("../index.js");
  for (const name of [
    "prerender", "onSubmissionTrustChange", "onReportTrustChange",
    "onReviewVoteCreated", "onReviewVoteDeleted", "onReviewVoteUpdated",
    "onReviewModerationDelete"
  ]) assert.equal(typeof handlers[name], "function", `${name} must remain exported`);
});
