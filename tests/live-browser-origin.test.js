const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.resolve(__dirname, "../.github/skills/impeccable/scripts/live-browser.js"), "utf8");

function attempt(sourceUrl, port) {
  const errors = [];
  const window = { __IMPECCABLE_TOKEN__: "fixture", __IMPECCABLE_PORT__: port, localStorage: {} };
  vm.runInNewContext(source, {
    window,
    document: { currentScript: { src: sourceUrl } },
    URL,
    Date,
    sessionStorage: { getItem: () => null },
    console: { error: message => errors.push(message) }
  });
  return { window, errors };
}

test("live helper accepts only the exact loopback script origin and port", () => {
  for (const [url, port] of [
    ["http://localhost.evil.test:31337/live.js", 31337],
    ["https://localhost:31337/live.js", 31337],
    ["http://localhost:9999/live.js", 31337],
    ["http://localhost:31337/other.js", 31337],
    ["http://localhost:31337/live.js", "31337;alert(1)"]
  ]) {
    const result = attempt(url, port);
    assert.equal(result.window.__IMPECCABLE_LIVE_INIT__, false);
    assert.deepEqual(result.errors, []);
  }
  const valid = attempt("http://localhost:31337/live.js", 31337);
  assert.equal(valid.window.__IMPECCABLE_LIVE_INIT__, false);
  assert.equal(valid.errors.length, 1);
  assert.match(valid.errors[0], /session\.js was not loaded/);
  const defaultHttpPort = attempt("http://localhost/live.js", 80);
  assert.equal(defaultHttpPort.errors.length, 1);
  assert.match(defaultHttpPort.errors[0], /session\.js was not loaded/);
  const mismatchedDefaultPort = attempt("http://localhost/live.js", 8080);
  assert.deepEqual(mismatchedDefaultPort.errors, []);
});
