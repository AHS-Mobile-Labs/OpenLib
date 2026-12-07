# Contributing to OpenLib

Thank you for your interest in contributing to **OpenLib**. OpenLib is a Node.js 22, Supabase, and Cloudflare R2 web application with a framework-free HTML/CSS/JavaScript frontend. Focused, well-tested pull requests are the easiest to review and ship safely.

---

## Code of Conduct

All contributors and maintainers are expected to follow the [OpenLib Code of Conduct](CODE_OF_CONDUCT.md). Please read it before participating in issues, pull requests, or community reviews.

---

## Ways to Contribute

- **Submit open-source apps:** Suggest new applications directly through the live site ([https://www.openlib.online/](https://www.openlib.online/)) — no pull request is required.
- **Report bugs & suggest features:** Use our issue templates after checking existing issues.
- **Fix bugs or add features:** Improve `server/` APIs, SSR routes, `public/` UI, SEO tooling, or tests.
- **Improve user documentation:** Edit Markdown guides in `docs/content/` (see [docs/README.md](docs/README.md)).
- **Security improvements:** Follow [SECURITY.md](SECURITY.md) for any security-sensitive changes or private vulnerability reports.

---

## Before Opening an Issue

1. Search existing [GitHub Issues](https://github.com/AHS-Mobile-Labs/OpenLib/issues) and pull requests to avoid duplicates.
2. **Reporting a bug:** Use the [Bug Report template](.github/ISSUE_TEMPLATE/bug_report.md) and include clear reproduction steps and environment details. Never include passwords, tokens, cookies, or personal data.
3. **Suggesting a feature:** Use the [Feature Request template](.github/ISSUE_TEMPLATE/feature_request.md) to explain the problem, proposed solution, and user benefit.
4. **Reporting a vulnerability:** Do **not** open a public issue. Follow [SECURITY.md](SECURITY.md).

---

## Two-Branch Release Workflow

OpenLib uses a strict two-branch workflow:

- **`main`** — Integration and development branch. **All contributor pull requests must target `main`.** Every PR targeting `main` runs the automated CI validation suite (`.github/workflows/code-coverage.yml`).
- **`release/lightsail-production`** — Production release branch. Only validated changes from `main` are promoted to `release/lightsail-production` via pull request or maintainer promotion workflow. Merging into `release/lightsail-production` automatically triggers production deployment to AWS Lightsail.

> **Important:** Contributors must never push directly to `main` or `release/lightsail-production`, and pull requests from contributor forks should always target `main`.

---

## Fork & Branch Workflow

1. Fork `AHS-Mobile-Labs/OpenLib` to your GitHub account.
2. Clone your fork and add the upstream remote:

   ```bash
   git clone https://github.com/<your-username>/OpenLib.git
   cd OpenLib
   git remote add upstream https://github.com/AHS-Mobile-Labs/OpenLib.git
   ```

3. Create a descriptive branch from the latest `main`:

   ```bash
   git fetch upstream main
   git checkout -b fix/short-description upstream/main
   ```

---

## Development Environment Setup

### Prerequisites

- **Node.js 22+** and **npm**
- **Python 3** (for `deploy/lightsail/tests/` unit tests)
- A local or staging **Supabase** project and **Cloudflare R2** bucket for end-to-end backend testing

### Dependency Installation & Local Server

```bash
npm ci
cp .env.example .env
```

Edit `.env` with your local configuration (never commit `.env`), then start the development server:

```bash
npm run dev:server
```

---

## Repository Map & Conventions

```text
server/            Node.js 22 HTTP/SSR server, REST APIs, Supabase services, R2 media pipeline
public/            Static assets, modular client JS (public/js/), styles, generated docs (public/docs/)
docs/              Markdown source (docs/content/), screenshots (docs/assets/), docs guide (docs/README.md)
deploy/lightsail/  Nginx, PM2, and atomic deployment/rollback scripts + Python unit tests
supabase/          PostgreSQL schema migrations and rollback documentation
scripts/           Docs build, sitemap, SEO audit, syntax check, and Search Console scripts
tests/             Node.js unit, integration, and security test suites
```

### Code Style & Conventions

- **Framework-free frontend:** Keep client code in vanilla HTML, CSS, and ES modules without introducing an unnecessary frontend bundler.
- **Separation of concerns:** Place Supabase/R2 backend operations in `server/*-service.js` and client API helpers in `public/js/core/`.
- **Security by default:** Escape user-controlled content before rendering HTML, and enforce authorization in both `server/` APIs and Supabase RLS policies.
- **URL & SEO consistency:** Keep SSR routes (`server/routes/pages.js`), `public/sitemap.xml`, metadata, and `public/service-worker.js` aligned.
- **Generated documentation:** Edit Markdown in `docs/content/` and regenerate `public/docs/` with `npm run docs:build`. Do not hand-edit generated files in `public/docs/`.
- **Focused changes:** Keep pull requests scoped to a single concern; avoid unrelated formatting or sweeping refactors.

---

## Testing Requirements

Run the checks that correspond to your changes before opening a pull request:

```bash
npm run check:syntax
npm run test:phase16
npm run test:migration
python3 -m unittest discover -s deploy/lightsail/tests -v
```

If your changes affect documentation, routes, or SEO:

```bash
npm run docs:build
npm run seo:sitemap
npm run seo:audit
```

| Change Area | Required Verification |
| --- | --- |
| JavaScript / Server / Auth / APIs | `npm run check:syntax`, `npm run test:phase16`, and new/updated tests in `tests/` |
| Documentation (`docs/content/`) | `npm run docs:build`, `npm run seo:sitemap`, `npm run seo:audit` |
| SSR routes or SEO metadata | `npm run seo:audit` |
| Deployment scripts (`deploy/lightsail/`) | `python3 -m unittest discover -s deploy/lightsail/tests -v` |
| Migration scripts (`migration/`) | `npm run test:migration` |

---

## Commit Message Recommendations

Use clear, concise [Conventional Commits](https://www.conventionalcommits.org/) messages:

- `feat(scope): add new capability`
- `fix(scope): resolve specific bug`
- `docs(scope): update documentation`
- `chore(scope): maintenance or cleanup`
- `test(scope): add or update tests`
- `refactor(scope): restructure code without behavior change`

---

## Pull Request Guidelines & Review Process

1. **Target `main`:** Open your pull request against `AHS-Mobile-Labs/OpenLib:main`.
2. **Describe clearly:** Explain what changed, why it is needed, and list the tests you ran.
3. **Include visual proof:** Attach screenshots or recordings for visible UI changes.
4. **Flag high-risk areas:** Explicitly call out changes to auth, roles, Supabase migrations/RLS, R2 uploads, moderation workflows, or deployment scripts.
5. **Pass CI checks:** Ensure `Application, docs, and SEO validation` and CodeQL checks pass before requesting final review.
6. **Review & merge:** Maintainers review PRs for correctness, security, and scope, merge approved PRs into `main`, and promote validated releases to `release/lightsail-production`.
