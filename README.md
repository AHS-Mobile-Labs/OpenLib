# OpenLib

<p align="center">
  <img src="public/og-image.png" alt="OpenLib banner" width="100%" />
</p>

[![Validate main](https://github.com/AHS-Mobile-Labs/OpenLib/actions/workflows/code-coverage.yml/badge.svg?branch=main)](https://github.com/AHS-Mobile-Labs/OpenLib/actions/workflows/code-coverage.yml)
[![Live Site](https://img.shields.io/badge/Live-www.openlib.online-orange)](https://www.openlib.online/)
[![License: MPL-2.0](https://img.shields.io/badge/License-MPL--2.0-green)](LICENSE)

**OpenLib** is a community-driven directory for discovering, comparing, and reviewing free and open-source software. It helps users evaluate open-source alternatives with transparent metadata, verified install options, community reviews, and role-based moderation.

- **Production site:** [https://www.openlib.online/](https://www.openlib.online/)
- **User documentation:** [https://www.openlib.online/docs/](https://www.openlib.online/docs/)

---

## Table of Contents

- [Key Capabilities & Features](#key-capabilities--features)
- [Previews](#previews)
- [Technology Stack & Architecture](#technology-stack--architecture)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Environment Variable Configuration](#environment-variable-configuration)
- [Build & Test Instructions](#build--test-instructions)
- [Deployment Overview](#deployment-overview)
- [API Endpoint Reference](#api-endpoint-reference)
- [Security & Privacy](#security--privacy)
- [Contributing](#contributing)
- [License](#license)
- [Support & Contact](#support--contact)

---

## Key Capabilities & Features

- **Software Discovery & Comparison:** Browse open-source applications by category, tag, ranking, trending status, and curated alternatives.
- **Rich App Profiles:** Detailed app pages with screenshots, install methods, source repository links, license metadata, ratings, reviews, and related tools.
- **Community Participation:** User profiles, bookmarks, follows, organizations, reputation tracking, app submissions, edit requests, ownership claims, and abuse reporting.
- **Role-Based Moderation:** Maintainer and team workflows for reviewing submissions, edit requests, ownership claims, reports, app versions, and user permissions.
- **Server-Side Rendering & SEO:** Prerendered SSR routes for app, category, tag, alternative, policy, and documentation pages, paired with automated sitemap generation and SEO auditing.

---

## Previews

| Category, Tag & App Discovery | App Submission Flow |
| --- | --- |
| ![OpenLib categories, tags, and app listing preview](docs/assets/categories-tags-app-example.png) | ![OpenLib submit app workflow preview](docs/assets/submit-app-start-example.png) |

---

## Technology Stack & Architecture

| Layer | Technology |
| --- | --- |
| **Frontend** | Vanilla HTML, CSS, and modular ES JavaScript (SSR + framework-free SPA) |
| **Backend** | Node.js 22 HTTP/SSR server behind Nginx & PM2 |
| **Authentication** | Supabase Authentication (Google & GitHub OAuth PKCE) |
| **Database** | Supabase PostgreSQL with Row Level Security (RLS) |
| **Media Storage** | Cloudflare R2 (`@aws-sdk/client-s3`) with `sharp` image optimization |
| **Hosting & CDN** | AWS Lightsail + Cloudflare DNS/Proxy |
| **Analytics** | Google Analytics 4 |

### Legacy Firebase Compatibility

OpenLib migrated from Firebase to Supabase PostgreSQL, Supabase Auth, and Cloudflare R2. To preserve existing user accounts and historical media links without breaking compatibility, the repository intentionally retains:

- Database/backend alias mappings (`firebase_uid_aliases`, `legacy_firebase_uid`, `legacy_firebase_path`, `legacy_download_url`, and `extractFirebaseStoragePath`) in `server/` and `supabase/migrations/`.
- Client compatibility facades (`public/firebase-config.js`, `public/firebase-db.js`, and `public/script.js`) backed by Supabase and R2.
- Historical migration tooling and verification tests in `migration/`.

---

## Project Structure

```text
.
├── .github/          GitHub Actions workflows, Dependabot config, and issue templates
├── deploy/           AWS Lightsail Nginx, PM2, and atomic deployment/rollback scripts
├── docs/             Markdown documentation source (docs/content/) and docs media (docs/assets/)
├── migration/        Historical Firebase-to-Supabase/R2 migration tools and tests
├── public/           Static assets, modular client JS, CSS, generated docs, sitemap, and legal text
├── scripts/          Docs build, sitemap, SEO audit, syntax check, and Search Console scripts
├── server/           Node.js 22 SSR router, REST APIs, Supabase services, and R2 media pipeline
├── supabase/         PostgreSQL schema migrations (0001–0015) and rollback documentation
└── tests/            Node.js unit, integration, and security test suites
```

Key entry points:

- `server/index.js` & `server/app.js` — Node.js 22 HTTP/SSR application server
- `server/routes/api.js` & `server/routes/pages.js` — REST API and SSR page routers
- `server/auth-service.js` — Supabase session verification, provisioning, OAuth linking, and RBAC
- `server/media-service.js` — Cloudflare R2 object storage and `sharp` image processing
- `public/supabase-client.js`, `public/js/core/auth.js`, & `public/js/core/supabase-facade.js` — Browser Supabase bootstrap and PKCE auth state

For documentation authoring instructions, see [docs/README.md](docs/README.md).

---

## Getting Started

### Prerequisites

- **Node.js 22+** and **npm**
- **Python 3** (required only if running `deploy/lightsail/tests/` unit tests)
- A **Supabase** project (Auth + PostgreSQL) and **Cloudflare R2** bucket for full local integration

### Installation & Local Development

1. Clone the repository and install dependencies:

   ```bash
   git clone https://github.com/AHS-Mobile-Labs/OpenLib.git
   cd OpenLib
   npm ci
   ```

2. Create a local environment file from the example template:

   ```bash
   cp .env.example .env
   ```

   Fill in your local Supabase and Cloudflare R2 values in `.env`. Never commit `.env` or real credentials.

3. Start the local Node.js server:

   ```bash
   npm run dev:server
   ```

   By default, the server listens on port `3000` (`OPENLIB_BACKEND_PORT=3000`).

---

## Environment Variable Configuration

All supported variables are documented in [.env.example](.env.example):

| Variable | Scope | Description |
| --- | --- | --- |
| `SUPABASE_URL` | Public / Client | Supabase project URL |
| `SUPABASE_ANON_KEY` | Public / Client | Supabase anonymous public key |
| `NEXT_PUBLIC_SUPABASE_URL` | Public / Optional | Migration-readiness mirror of `SUPABASE_URL` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public / Optional | Migration-readiness mirror of `SUPABASE_ANON_KEY` |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server-only** | Privileged Supabase service-role key (never expose to browser) |
| `OPENLIB_BACKEND_PORT` | Server | Local HTTP port (default `3000`) |
| `OPENLIB_AUTH_BACKEND` | Server | Auth backend identifier (`supabase`) |
| `OPENLIB_SITE_URL` | Server | Canonical site URL (`https://www.openlib.online`) |
| `OPENLIB_ALLOWED_ORIGINS` | Server | Comma-separated CORS/origin allowlist |
| `OPENLIB_GITHUB_OAUTH_ENABLED` | Server | Feature flag for GitHub OAuth linking (`false` unless enabled) |
| `OPENLIB_ADS_ENABLED` | Server | Feature flag for ads (`false`) |
| `SUPABASE_AUTH_GITHUB_CLIENT_ID` | Auth Provider | GitHub OAuth client ID (configured in Supabase) |
| `SUPABASE_AUTH_GITHUB_SECRET` | **Secret** | GitHub OAuth client secret (never expose publicly) |
| `R2_ACCOUNT_ID` | Server | Cloudflare R2 account ID |
| `R2_ACCESS_KEY_ID` | Server | Cloudflare R2 access key ID |
| `R2_SECRET_ACCESS_KEY` | **Secret** | Cloudflare R2 secret access key |
| `R2_BUCKET` | Server | R2 bucket name (default `openlib-media`) |
| `R2_PUBLIC_BASE_URL` | Server | Public base URL for served R2 media objects |

---

## Build & Test Instructions

| Command | Purpose |
| --- | --- |
| `npm run check:syntax` | Validate JavaScript syntax across repository source files |
| `npm run test:phase16` | Run application, auth, moderation, R2, and security test suites (`tests/`) |
| `npm run test:migration` | Run historical migration and auth-migration tests (`migration/tests/`) |
| `python3 -m unittest discover -s deploy/lightsail/tests -v` | Run atomic deployment and rollback helper tests |
| `npm run build` (or `npm run docs:build`) | Build static user documentation from `docs/content/` into `public/docs/` |
| `npm run seo:sitemap` | Generate `public/sitemap.xml` and `public/robots.txt` |
| `npm run seo:audit` | Audit local SEO routes, links, and generated assets |
| `npm run seo:audit:live` | Verify live production SEO routes |
| `npm run seo:gsc` | Query Google Search Console metrics (when configured) |
| `npm audit --omit=dev --audit-level=high` | Check production runtime dependencies for high/critical vulnerabilities |

---

## Deployment Overview

OpenLib uses a two-branch release model:

- **`main`** — Integration and development branch. All pull requests target `main` and run CI validation via [`.github/workflows/code-coverage.yml`](.github/workflows/code-coverage.yml) (`Application, docs, and SEO validation`).
- **`release/lightsail-production`** — Production release branch. Validated changes from `main` are promoted to `release/lightsail-production` via pull request or [`.github/workflows/promote-to-production.yml`](.github/workflows/promote-to-production.yml).
- **Automated Production Deploy:** Merges to `release/lightsail-production` trigger [`.github/workflows/deploy-production-lightsail.yml`](.github/workflows/deploy-production-lightsail.yml), which executes the atomic release exchange and health-check pipeline in `deploy/lightsail/`.

See [deploy/lightsail/README.md](deploy/lightsail/README.md) for server architecture, Nginx/PM2 configuration, and rollback procedures.

---

## API Endpoint Reference

Backend routes are implemented in [`server/routes/api.js`](server/routes/api.js):

| Endpoint | Methods | Description |
| --- | --- | --- |
| `/health` | `GET` | Service health check |
| `/api/public-config` | `GET` | Public Supabase client configuration |
| `/api/auth/session`, `/api/auth/provision` | `GET`, `POST` | Session inspection and user provisioning |
| `/api/auth/identities/link-intent`, `/api/auth/identities/unlink` | `POST` | OAuth provider linking and unlinking |
| `/api/auth/resolve-uid`, `/api/auth/profile` | `GET`, `POST` | Legacy UID resolution and profile updates |
| `/api/apps`, `/api/apps/suggest` | `GET`, `POST` | App catalog queries, search suggestions, and submissions |
| `/api/bookmarks`, `/api/activity` | `GET`, `POST` | User bookmarks and activity logging |
| `/api/submissions`, `/api/edit-requests`, `/api/ownership-claims` | `GET`, `POST`, `PATCH` | App submission, metadata edit, and ownership workflows |
| `/api/reports`, `/api/reports/stats` | `GET`, `POST`, `PATCH` | Community moderation reports and statistics |
| `/api/team`, `/api/team/stats` | `GET` | Public team directory and curated catalog statistics |
| `/api/admin/team`, `/api/admin/team/stats`, `/api/admin/role-changes` | `GET` | Authenticated admin/team management endpoints |
| `/api/media`, `/api/media/upload`, `/api/media/resolve`, `/api/media/quarantine` | `GET`, `POST` | Cloudflare R2 upload, resolution, and moderation quarantine |
| `/api/taxonomy`, `/api/openlib-config`, `/api/role-applications` | `GET`, `POST`, `PATCH` | Categories/tags, site config, and contributor role applications |

---

## Security & Privacy

- **Vulnerability Disclosure:** Do **not** open public GitHub issues for security vulnerabilities. Follow the private reporting process in [SECURITY.md](SECURITY.md).
- **Privacy & Terms:** Public privacy disclosures and terms of service live in [public/privacy.txt](public/privacy.txt) and [public/terms.txt](public/terms.txt).

---

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md) before opening an issue or pull request.

> **Submitting an app without code?** Use the submit-app workflow directly on [https://www.openlib.online/](https://www.openlib.online/) rather than opening a pull request.

---

## License

OpenLib is distributed under the [Mozilla Public License 2.0 (MPL-2.0)](LICENSE).

The OpenLib name, branding, and logos remain the property of AHS Mobile Labs.

---

## Support & Contact

- **Bug Reports:** Open an issue using the [Bug Report template](.github/ISSUE_TEMPLATE/bug_report.md).
- **Feature Requests:** Open an issue using the [Feature Request template](.github/ISSUE_TEMPLATE/feature_request.md).
- **General Questions & Docs:** Visit [https://www.openlib.online/docs/](https://www.openlib.online/docs/) or [GitHub Issues](https://github.com/AHS-Mobile-Labs/OpenLib/issues).
