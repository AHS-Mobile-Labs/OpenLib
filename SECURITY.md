# OpenLib Security Policy

OpenLib handles community-submitted content, user authentication state, Supabase PostgreSQL data, Cloudflare R2 media uploads, moderation workflows, Node.js server APIs, and role-based access control. We take security reports seriously and appreciate coordinated, responsible disclosure so maintainers can investigate and remediate issues before public exposure.

---

## Supported Versions & Targets

Security updates target the following active branches and production components:

| Target | Status | Notes |
| --- | --- | --- |
| `main` branch | Supported | Active integration and development branch |
| `release/lightsail-production` | Supported | Production deployment at [https://www.openlib.online/](https://www.openlib.online/) |
| Older forks or private deployments | Unsupported | Not supported unless the issue also affects `main` or production |

Covered components include the Node.js 22 server (`server/`), Supabase migrations and RLS policies (`supabase/`), frontend client code (`public/`), generated documentation (`public/docs/`), and AWS Lightsail/Nginx deployment configuration (`deploy/lightsail/`).

---

## Reporting a Vulnerability

**Please do not open a public GitHub issue, pull request, discussion, or proof of concept for a security vulnerability.**

Report vulnerabilities privately through GitHub Security Advisories:

- **Private Advisory Form:** [https://github.com/AHS-Mobile-Labs/OpenLib/security/advisories/new](https://github.com/AHS-Mobile-Labs/OpenLib/security/advisories/new)

Do not include exploit payloads, sensitive screenshots, credentials, or private user data in public issue titles, comments, or commit messages.

---

## What to Include

To help maintainers triage and reproduce the issue efficiently, please include:

- **Summary & Impact:** A clear description of the vulnerability and its potential impact.
- **Affected Component:** Relevant directory, file, route, or workflow (for example `server/`, `public/`, `supabase/`, `deploy/lightsail/`, OAuth flows, R2 uploads, or moderation APIs).
- **Auth State & Role:** The account state used during testing (for example signed-out, `user`, `contributor`, `maintainer`, `openlib-team`, or `admin`).
- **Reproduction Steps:** Minimal, clear steps, request/response examples, or proof-of-concept details.
- **Environment:** Whether the issue was observed locally, on staging, or in production.
- **Suggested Mitigation:** Any recommended fix or hardening approach, if known.

> **Important:** Remove all unrelated personal data, passwords, access tokens, session cookies, and private user content before submitting your report.

---

## Response & Remediation Process

Once a private security advisory is submitted:

1. **Acknowledgement & Triage:** Maintainers review the report, verify reproduction steps, and assess severity and scope.
2. **Remediation:** A fix or mitigation is developed and validated against the security test suite in `main` before promotion to `release/lightsail-production`.
3. **Coordinated Disclosure:** Public disclosure occurs only after a fix or mitigation has been deployed and verified. Credit can be given in advisory notes upon request, or kept anonymous.

---

## Scope & Limitations

### In Scope

- Supabase Row Level Security (RLS) or server API authorization bypasses
- Authentication or OAuth account-linking/unlinking bypasses
- Privilege escalation across `user`, `contributor`, `maintainer`, `openlib-team`, or `admin` roles
- Cross-site scripting (XSS) or HTML injection via app submissions, reviews, profiles, organizations, reports, or generated docs
- Unauthorized access to private user records, moderation logs, team administration endpoints, or unpublished submissions
- Unsafe file upload or R2 media handling that could expose private data or execute active content
- Broken ownership claim, edit request, or moderation approval controls
- Security-sensitive misconfigurations in Nginx, Node.js, Supabase, Cloudflare R2, or deployment scripts

### Out of Scope

- Vulnerabilities solely in upstream third-party platforms (Supabase, Cloudflare, AWS, Google, GitHub OAuth, or web browsers) unless caused by OpenLib's configuration
- Reports based solely on public `/api/public-config` values (`SUPABASE_URL` and `SUPABASE_ANON_KEY`, which are designed for public client use)
- Self-XSS that cannot affect another user
- Social engineering, phishing, or physical attacks
- Automated scanning or denial-of-service testing that degrades availability or pollutes production data
- Missing best-practice HTTP headers or dependency version reports without a demonstrated exploitable impact in OpenLib
- Content or review spam that does not bypass an authorization or security control

---

## Responsible Disclosure & Good-Faith Testing

- Test against your own local Supabase and Cloudflare R2 environment whenever possible.
- Never access, modify, delete, or exfiltrate data belonging to other users.
- Never create persistent backdoors, spam accounts, or destructive tests against production.
- Stop testing immediately and report privately if you inadvertently encounter private data.
- Keep automated requests low-volume and strictly targeted.

OpenLib does not currently offer a paid bug bounty program.

---

## Security Guidance for Contributors

- Never commit `.env` files, private keys, service-role keys, or OAuth secrets; start from [`.env.example`](.env.example).
- Treat `SUPABASE_URL` and `SUPABASE_ANON_KEY` as public client identifiers; **never** expose `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_AUTH_GITHUB_SECRET`, or `R2_SECRET_ACCESS_KEY` to `public/` or client responses.
- Escape all user-controlled content before rendering HTML.
- Enforce authorization in both `server/` APIs and Supabase RLS policies — never rely solely on client-side UI checks.
- Run `npm run test:phase16` after any change touching auth, roles, submissions, reports, R2 media, or moderation flows.

---

## License

OpenLib is licensed under the [Mozilla Public License 2.0 (MPL-2.0)](LICENSE).
