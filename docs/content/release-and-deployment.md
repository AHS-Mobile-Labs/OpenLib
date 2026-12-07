---
title: Release and Deployment
description: Learn the local release workflow for docs changes, generated pages, sitemap updates, and Node.js SSR SEO checks.
maintainedBy: OpenLib Team
contributors:
  - OpenLib Team
lastUpdated: 2026-06-14
version: "1.0"
tags:
  - deployment
  - docs
  - sitemap
status: Published
category: Docs
order: 80
---

# Release and Deployment

OpenLib docs are written in Markdown and generated into static files before deployment.

## Local release workflow

Use this workflow after docs changes:

```bash
npm run docs:build
npm run seo:sitemap
npm run seo:audit
```

The build should produce static pages under `public/docs/`, update the docs manifest, and keep search data in sync.

## What gets deployed

The Node.js 22 SSR server serves the generated files in `public/docs/`. Markdown files in `docs/content/` are source files for maintainers and contributors.

| Source | Purpose |
| --- | --- |
| `docs/content/` | Markdown source |
| `docs/assets/` | Source docs images and attachments |
| `public/docs/` | Generated deployable docs |
| `public/sitemap.xml` | Search engine sitemap |
| `server/routes/pages.js` | Node.js SSR routes and static doc serving |

## Clean docs URLs

Each page gets a clean route such as `/docs/roles-and-permissions`. The Node.js SSR router (`server/routes/pages.js`) serves the generated HTML file directly.

When adding a docs page:

1. Add the Markdown file.
2. Run the docs build (`npm run docs:build`).
3. Verify the route in `npm run seo:audit`.
4. Commit both `docs/content/` and generated `public/docs/`.

## Version and cache behavior

The deploy process updates versioned asset links so browsers receive the latest docs CSS and runtime script.

Generated docs should not depend on client-only routing. They should render as static pages when opened directly.

## Predeploy checks

Before deployment, confirm:

- Docs build without errors.
- New routes resolve via `server/routes/pages.js` and `public/docs/`.
- Sitemap includes published docs.
- SEO audit passes.
- Internal docs links work.
- Removed pages are not still linked.

## Related docs

- [Maintainer Guide](/docs/maintainer-guide)
- [Changelog](/docs/changelog)

