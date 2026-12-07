# OpenLib

<p align="center">
  <img src="https://raw.githubusercontent.com/AHS-Mobile-Labs/OpenLib/refs/heads/main/public/og-image.png" alt="OpenLib banner" width="100%" />
</p>

OpenLib is a community-driven library for discovering free and open-source software. It helps people compare alternatives, inspect app metadata, read community reviews, and find tools that match open-source and privacy-friendly values.

[![Live](https://img.shields.io/badge/Live-AWS%20Lightsail-orange)](https://www.openlib.online/)
[![License](https://img.shields.io/badge/license-MPL--2.0-green)](LICENSE)

Live site: [https://www.openlib.online/](https://www.openlib.online/)

User docs: [https://www.openlib.online/docs/](https://www.openlib.online/docs/)

## What OpenLib Does

- Helps users browse open-source apps by category, tag, ranking, trend, and alternatives.
- Shows app detail pages with screenshots, install methods, source links, metadata, ratings, reviews, and related tools.
- Supports app submissions, edit requests, ownership claims, reports, and review feedback.
- Provides community profiles, bookmarks, follows, organizations, reputation, and contributor roles.
- Gives maintainers moderation workflows for submissions, reports, app versions, users, and team permissions.
- Serves SEO-friendly prerendered pages for app, category, tag, alternative, policy, docs, and landing routes.

## Stack

| Area | Technology |
| --- | --- |
| Frontend | Vanilla HTML, CSS, and JavaScript (SSR + modular ES modules) |
| Backend | Node.js 22 HTTP/SSR server behind Nginx & PM2 |
| Auth | Supabase Authentication (Google & GitHub OAuth PKCE) |
| Data | Supabase PostgreSQL |
| Storage | Cloudflare R2 (via Sharp optimization pipeline) |
| Hosting | AWS Lightsail + Cloudflare DNS/Proxy |
| Analytics | Google Analytics 4 |

## Codebase Size

OpenLib has about 31.6k maintained lines across tracked source, rules, scripts, config, and docs. This excludes generated `public/docs/` files, binary assets, and lockfiles.

## Repository Map

```text
server/       Node.js 22 SSR router, REST APIs, Supabase auth/data services, and R2 media service
public/       Static assets, modular client JS, CSS, generated docs, sitemap, robots, legal text
docs/         Markdown documentation source and docs media
deploy/       AWS Lightsail Nginx, PM2, and atomic deployment/rollback scripts
scripts/      Docs, SEO, sitemap, syntax-check, and Search Console maintenance scripts
supabase/     SQL migrations and database schema configuration
migration/    Historical Firebase-to-Supabase/R2 migration tools and tests
tests/        Node.js unit and integration test suites
```

Important entry files:

- `server/index.js` / `server/app.js` - Node.js 22 SSR and API server
- `server/auth-service.js` - Supabase session, provisioning, OAuth linking, and RBAC
- `server/media-service.js` - Cloudflare R2 object storage and Sharp image pipeline
- `public/js/core/auth.js` & `public/js/core/supabase-facade.js` - PKCE auth and session state
- `public/supabase-client.js` - Browser Supabase client bootstrap

Documentation source lives in `docs/content/` and is generated into `public/docs/`.
Read [docs/README.md](docs/README.md) before adding, editing, or fixing docs pages.

## Getting Started

### Prerequisites

- Node.js 22+ and npm
- A Supabase project (Auth + PostgreSQL) and Cloudflare R2 bucket (or `.env` configured for local testing)

### Local Setup

```bash
git clone https://github.com/AHS-Mobile-Labs/OpenLib.git
cd OpenLib
npm ci
cp .env.example .env
```

Edit `.env` with your local Supabase and Cloudflare R2 credentials (`.env` is gitignored and must never be committed).

Start the local Node.js server:

```bash
npm run dev:server
```

Run tests:

```bash
npm run check:syntax
npm run test:phase16
npm run test:migration
```

## Common Commands

```bash
npm run docs:build       # Generate public/docs from docs/content Markdown
npm run seo:sitemap      # Generate public/sitemap.xml and public/robots.txt
npm run seo:audit        # Validate local SEO-critical files and SSR routes
npm run seo:audit:live   # Check live production URLs
npm run seo:gsc          # Read Search Console data when Google credentials are configured
```

## Development Notes

- Public routes, SSR templates, metadata, sitemap entries, and service worker behavior should stay in sync.
- Docs are edited in `docs/content/`; generated files in `public/docs/` should come from `npm run docs:build`.
- Authorization and validation must be enforced in `server/` APIs and Supabase RLS, not only in client UI.
- App listing changes should use verifiable upstream sources for licenses, install links, platforms, and ownership claims.

## Deployment

Development and pull requests target `main` (which runs CI validation only). Production deploys exclusively from `release/lightsail-production` via GitHub Actions (`.github/workflows/deploy-production-lightsail.yml`) using the atomic exchange pipeline in `deploy/lightsail/`. Promote verified `main` commits to `release/lightsail-production` via pull request or the controlled promotion workflow (`.github/workflows/promote-to-production.yml`). See [deploy/lightsail/README.md](deploy/lightsail/README.md) for server setup and rollback details.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request, especially if your change touches routes, Supabase migrations, roles, user content, docs generation, or moderation workflows.

You can also submit apps directly through the live OpenLib site with the submit app flow. A pull request is not required for ordinary app suggestions.

## Security

Please do not open public issues for vulnerabilities. Read [SECURITY.md](SECURITY.md) for the responsible disclosure policy and supported testing scope.

## License

OpenLib is distributed under the [Mozilla Public License 2.0](LICENSE).

The OpenLib name, branding, and logos remain the property of AHS Mobile Labs.

© 2026 AHS Mobile Labs
