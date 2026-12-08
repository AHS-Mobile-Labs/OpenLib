const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { createApp } = require("../server/app");
const { loadConfig } = require("../server/config");

const ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "public");

function httpGet(baseUrl, urlPath, headers = {}) {
  const target = new URL(urlPath, baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method: "GET",
        headers
      },
      res => {
        const chunks = [];
        res.on("data", chunk => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: async () => text,
            json: async () => JSON.parse(text)
          });
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

async function withServer(configOverrides, fn) {
  const config = {
    ...loadConfig({}),
    port: 0,
    supabaseUrl: "https://example.supabase.co",
    supabaseAnonKey: "anon-test-key",
    serviceRoleKey: "service-role-test-key",
    ...configOverrides
  };
  const app = createApp({ config, publicDir: PUBLIC_DIR });
  await new Promise(resolve => app.listen(0, "127.0.0.1", resolve));
  const { port } = app.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn({ baseUrl, config });
  } finally {
    await new Promise(resolve => app.close(resolve));
  }
}

test("docs.openlib.online serves all docs pages, SEO feeds, and isolates app/API routes", async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, "docs", "manifest.json"), "utf8"));
  assert.ok(manifest.length >= 20, "Expected at least 20 documentation pages in manifest.json");

  await withServer({ docsRedirectEnabled: false }, async ({ baseUrl }) => {
    const homeRes = await httpGet(baseUrl, "/", { Host: "docs.openlib.online" });
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.match(homeHtml, /<link rel="canonical" href="https:\/\/docs\.openlib\.online\/">/);
    assert.match(homeHtml, /\/css\/docs\.css/);
    assert.match(homeHtml, /id="docs-sidebar"/);
    assert.match(homeHtml, /id="docs-search"/);
    assert.match(homeHtml, /id="docs-theme-toggle"/);
    assert.match(homeHtml, /class="docs-nav-group"/);
    assert.match(homeHtml, /class="docs-toc"/);

    for (const page of manifest) {
      const res = await httpGet(baseUrl, page.path, { Host: "docs.openlib.online" });
      assert.equal(res.status, 200, `Expected 200 for ${page.path} on docs.openlib.online`);
      const html = await res.text();
      assert.match(html, new RegExp(`<link rel="canonical" href="https://docs\\.openlib\\.online${page.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}">`));
    }

    const sitemapRes = await httpGet(baseUrl, "/sitemap.xml", { Host: "docs.openlib.online" });
    assert.equal(sitemapRes.status, 200);
    const sitemap = await sitemapRes.text();
    assert.match(sitemap, /https:\/\/docs\.openlib\.online\/getting-started/);

    const robotsRes = await httpGet(baseUrl, "/robots.txt", { Host: "docs.openlib.online" });
    assert.equal(robotsRes.status, 200);
    assert.match(await robotsRes.text(), /Sitemap: https:\/\/docs\.openlib\.online\/sitemap\.xml/);

    const searchRes = await httpGet(baseUrl, "/search-index.json", { Host: "docs.openlib.online" });
    assert.equal(searchRes.status, 200);
    const searchIndex = await searchRes.json();
    assert.ok(searchIndex.every(entry => entry.url.startsWith("https://docs.openlib.online/")));

    // Legacy /docs/* path on docs subdomain redirects 301 to /
    const dupPrefixRes = await httpGet(baseUrl, "/docs/getting-started?tab=1", { Host: "docs.openlib.online" });
    assert.equal(dupPrefixRes.status, 301);
    assert.equal(dupPrefixRes.headers.location, "/getting-started?tab=1");

    // App/API routes are isolated on docs subdomain
    for (const blocked of ["/api/apps", "/admin", "/profile"]) {
      const r = await httpGet(baseUrl, blocked, { Host: "docs.openlib.online" });
      assert.equal(r.status, 404, `Expected 404 for ${blocked} on docs.openlib.online`);
    }

    // /health remains available
    const healthRes = await httpGet(baseUrl, "/health", { Host: "docs.openlib.online" });
    assert.equal(healthRes.status, 200);
  });
});

test("www.openlib.online serves /docs/ before cutover and 301-redirects after cutover", async () => {
  await withServer({ docsRedirectEnabled: false }, async ({ baseUrl }) => {
    for (const p of ["/docs/", "/docs/getting-started"]) {
      const res = await httpGet(baseUrl, p, { Host: "www.openlib.online" });
      assert.equal(res.status, 200, `Expected 200 when docsRedirectEnabled is false for ${p}`);
    }
    const bareDocs = await httpGet(baseUrl, "/docs", { Host: "www.openlib.online" });
    assert.notEqual(bareDocs.status, 301);
  });

  await withServer({ docsRedirectEnabled: true }, async ({ baseUrl }) => {
    const redirectCases = [
      ["/docs", "https://docs.openlib.online/"],
      ["/docs/", "https://docs.openlib.online/"],
      ["/docs/getting-started", "https://docs.openlib.online/getting-started"],
      ["/docs/guides/nested/path", "https://docs.openlib.online/guides/nested/path"],
      ["/docs/getting-started?utm_source=test&tab=setup", "https://docs.openlib.online/getting-started?utm_source=test&tab=setup"],
      ["/docs/non-existent-page?ref=legacy", "https://docs.openlib.online/non-existent-page?ref=legacy"]
    ];

    for (const [oldPath, expectedLocation] of redirectCases) {
      const res = await httpGet(baseUrl, oldPath, { Host: "www.openlib.online" });
      assert.equal(res.status, 301, `Expected 301 for ${oldPath}`);
      assert.equal(res.headers.location, expectedLocation);
    }

    // Loop prevention: following Location on docs.openlib.online resolves in 1 hop with HTTP 200
    const hop1 = await httpGet(baseUrl, "/docs/getting-started?ref=loopcheck", { Host: "www.openlib.online" });
    assert.equal(hop1.status, 301);
    const targetUrl = new URL(hop1.headers.location);
    const hop2 = await httpGet(baseUrl, `${targetUrl.pathname}${targetUrl.search}`, { Host: targetUrl.hostname });
    assert.equal(hop2.status, 200);

    // No redirect on docs.openlib.online itself
    for (const docsPath of ["/", "/getting-started"]) {
      const res = await httpGet(baseUrl, docsPath, { Host: "docs.openlib.online" });
      assert.equal(res.status, 200);
    }

    // No redirect for unrelated main-site routes
    for (const mainPath of ["/", "/rankings", "/privacy", "/health"]) {
      const res = await httpGet(baseUrl, mainPath, { Host: "www.openlib.online" });
      assert.notEqual(res.status, 301);
      assert.equal(res.headers.location, undefined);
    }
  });
});

test("generated docs contain zero broken root-relative links and link main-site collections to www.openlib.online", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, "docs", "manifest.json"), "utf8"));
  const validDocPaths = new Set(["/", ...manifest.map(p => p.path)]);

  for (const page of manifest) {
    const htmlFile = page.path === "/"
      ? path.join(PUBLIC_DIR, "docs", "index.html")
      : path.join(PUBLIC_DIR, "docs", `${page.slug}.html`);
    const html = fs.readFileSync(htmlFile, "utf8");
    for (const match of html.matchAll(/\shref="(\/(?!\/)[^"#?]*)(?:[?#][^"]*)?"/g)) {
      const target = match[1] || "/";
      if (/\.(css|js|png|svg|ico|json|woff2)$/i.test(target)) continue;
      assert.ok(validDocPaths.has(target), `Broken root-relative link "${target}" in ${page.slug}.html (main-site links must use https://www.openlib.online)`);
    }
  }

  for (const rel of ["categories-and-tags.html", "categories-and-tags/index.html"]) {
    const html = fs.readFileSync(path.join(PUBLIC_DIR, "docs", rel), "utf8");
    assert.match(html, /href="https:\/\/www\.openlib\.online\/linux-software"/);
    assert.match(html, /href="https:\/\/www\.openlib\.online\/privacy-focused-software"/);
    assert.doesNotMatch(html, /href="\/linux-software"/);
    assert.doesNotMatch(html, /href="\/privacy-focused-software"/);
  }
});

test("main-site header and footer link directly to https://docs.openlib.online/", async () => {
  await withServer({ docsRedirectEnabled: false }, async ({ baseUrl }) => {
    const res = await httpGet(baseUrl, "/", { Host: "www.openlib.online" });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /href="https:\/\/docs\.openlib\.online\/"[^>]*class="nav-link"/);
    assert.match(html, /href="https:\/\/docs\.openlib\.online\/"[^>]*class="drawer-link"/);
    assert.match(html, /<a href="https:\/\/docs\.openlib\.online\/">Documentation<\/a>/);
    assert.doesNotMatch(html, /href="\/docs\/"/);
  });

  const indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8");
  assert.match(indexHtml, /href="https:\/\/docs\.openlib\.online\/" class="footer-link">Docs<\/a>/);
  assert.doesNotMatch(indexHtml, /href="\/docs\/"/);
});
