# Lightsail production deployment

Source branch: `release/lightsail-production` (`main` is the default development/integration branch). The private server checkout is
`/var/www/openlib-production`. The proposed v2 layout keeps one protected
`openlibprod:openlibprod` mode-600 environment file at
`/etc/openlib-production/.env`, with `/etc/openlib-production` root-owned and
traversable by the application user (mode 711 or 755).
Every release has a `.env` symlink to that exact file. The application continues
to load `.env` through its existing path. The current production environment
file has **not** been moved; this layout must be prepared and verified before
the v2 readiness marker is created.
Node listens on `127.0.0.1:3200`. The HTTPS Nginx virtual host serves the AWS
origin, while public DNS still points to Firebase until a separately approved
cutover.

The root-owned `/home/openlibprod/deploy-production.sh` is the forced command
for the dedicated GitHub Actions SSH key. Version 2 accepts only
`deploy-production <40-character SHA>` or `rollback-production <40-character SHA>`.
It fetches only `release/lightsail-production` and requires the fetched tip to
equal the SHA already validated by Actions. A new checkout is built in a separate
directory under the mode-700, `openlibprod`-owned
`/var/www/openlib-incoming`. The fetch URL is fixed to the OpenLib GitHub
repository. The root-owned helper copies the built tree into a root-owned,
mode-700 private sealing directory at `/var/www/.openlib-sealing`, normalizes
permissions, and moves it into the root-owned release directory at
`/var/www/openlib-releases`. It then verifies Git as the
unprivileged `openlibprod` user. That parent and copied tree cannot be changed
by the deployment user between verification and Linux
`renameat2(RENAME_EXCHANGE)`. The prior checkout is kept under
`/var/www/openlib-releases/rollback-<SHA>-<timestamp>`. If PM2, Nginx, HTTPS, or API
health checks fail after the swap, the script exchanges the directories back
and reloads the previous process. No database migration is part of deployment.

Pull requests and pushes to `main` run validation CI only (`Validate main`) and never
deploy. Production deployment triggers only on pushes or manual
`workflow_dispatch` for `release/lightsail-production`, and requires
`PRODUCTION_DEPLOY_V2_READY=atomic-v2` **and** either a manual workflow dispatch or
`PRODUCTION_AUTO_DEPLOY=true`. Promote changes from `main` to
`release/lightsail-production` via a reviewed pull request (or the
`Promote main to release/lightsail-production` workflow).
root-owned v2 script and its narrow Nginx test privilege are installed and
verified. The script also requires a separate root-owned mode-644
`/etc/openlib-production/deploy-v2-ready` file containing exactly `atomic-v2`.
Leave that file absent until a later application-release approval. The existing
auto-deploy gate remains in place.

Before enabling the deploy job, provision these repository secrets with the
restricted deployment identity: `PRODUCTION_SSH_HOST`,
`PRODUCTION_SSH_PRIVATE_KEY`, and `PRODUCTION_SSH_KNOWN_HOSTS`. Do not use the
administrator's Lightsail login key. On the server, an administrator must
install the reviewed script as root-owned mode 755 at the forced-command path,
install the reviewed helper as root-owned mode 755 at
`/usr/local/sbin/openlib-atomic-exchange`, create
`/var/www/openlib-incoming` as `openlibprod:openlibprod` mode 700 and
`/var/www/openlib-releases` as `root:root` mode 755 and
`/var/www/.openlib-sealing` as `root:root` mode 700, and grant `openlibprod` only
`NOPASSWD: /usr/sbin/nginx -t` and this exact helper path through validated
sudoers rules. The existing narrow Nginx test grant is installed and validated.
Neither permission permits an arbitrary shell or an Nginx reload.

**Current activation blocker:** the stable environment file layout, helper,
and v2 forced command have not been installed or verified on production.
`/var/www` remains root-owned mode 755;
do not make it generally writable. The GitHub readiness variable and the
root-owned server readiness marker must remain disabled until an approved
production release is ready.

An operator with the restricted deployment key can request
`rollback-production <previous-full-SHA>` through the same forced command.
Rollback requires exactly one retained directory for that SHA, then repeats
the Nginx, PM2, and HTTPS health checks. Keep retained releases until a separate
retention policy is approved.

## First-deployment branch migration preflight

`deploy-production.sh` requires `/var/www/openlib-production` to be checked out
on `release/lightsail-production` with a clean working tree (`branch --show-current`).
Before activating the new two-branch workflow on an existing server checkout:

1. Inspect the current production checkout at `/var/www/openlib-production`:
   - `git -C /var/www/openlib-production branch --show-current`
   - `git -C /var/www/openlib-production rev-parse HEAD`
   - `git -C /var/www/openlib-production status --porcelain`
2. Record the deployed Git SHA (`DEPLOYED_SHA`) and verify it matches the
   currently running `openlib-production` PM2 release.
3. Ensure `origin/release/lightsail-production` is configured in the remote fetch
   refspec (single-branch clones of `main` otherwise update only `FETCH_HEAD`),
   fetch it, and confirm the tracking reference and commit reachability:
   - Inspect existing refspecs:
     `git -C /var/www/openlib-production config --get-all remote.origin.fetch`
   - If `+refs/heads/release/lightsail-production:refs/remotes/origin/release/lightsail-production`
     is missing, add it idempotently:
     `git -C /var/www/openlib-production config --add remote.origin.fetch '+refs/heads/release/lightsail-production:refs/remotes/origin/release/lightsail-production'`
   - Fetch and verify the tracking reference exists:
     `git -C /var/www/openlib-production fetch origin release/lightsail-production`
     `git -C /var/www/openlib-production show-ref --verify refs/remotes/origin/release/lightsail-production`
   - Confirm `$DEPLOYED_SHA` is reachable from `origin/release/lightsail-production`:
     `git -C /var/www/openlib-production branch -r --contains "$DEPLOYED_SHA"`
4. If the checkout is currently on `main` (at `$DEPLOYED_SHA` with a clean tree),
   safely move the checkout branch pointer to `release/lightsail-production` at
   that exact commit without modifying deployed application files or restarting
   PM2/Nginx:
   - `git -C /var/www/openlib-production checkout -B release/lightsail-production "$DEPLOYED_SHA"`
   - `git -C /var/www/openlib-production branch --set-upstream-to=origin/release/lightsail-production release/lightsail-production`
5. Verify afterward that `branch --show-current` is `release/lightsail-production`,
   `rev-parse HEAD` still equals `$DEPLOYED_SHA`, and `status --porcelain` is empty.
6. Migrate or verify any retained pre-migration releases under
   `/var/www/openlib-releases/rollback-*`:
   - `atomic-exchange.py` permits rolling back to a sealed `rollback-*` directory
     whose commit is on `main` or `release/lightsail-production`, provided its
     SHA, origin URL, and clean tracked tree still pass verification.
   - To align a clean retained `main` release whose commit is reachable from
     `origin/release/lightsail-production`:
     `git -C /var/www/openlib-releases/<rollback-dir> checkout -B release/lightsail-production "$RETAINED_SHA"`
   - If a retained release cannot be migrated cleanly, **preserve it** (do not
     delete it) and recover either via `rollback-production <SHA>` (if it is an
     ancestor of `HEAD` with a clean tree) or manual root-assisted inspection.
7. Only after those checks pass, activate production deployment.

## Cutover gates

1. Verify the existing certificate, Nginx virtual host, and HTTPS origin with
   forced DNS resolution before changing public records.
2. Confirm the dedicated production test account can authenticate and that the
   Supabase Auth redirect allowlist includes the intended production URL.
3. Review the existing Cloudflare DNS records and routing, then explicitly
   approve changes to send `openlib.online` and `www.openlib.online` to
   Lightsail. Keep the old Firebase hosting configuration available for
   rollback until the cutover is verified.

Do not copy the temporary local environment file, private SSH keys, or
Cloudflare API token into Git. Do not run database migrations during cutover.

## Legacy `/docs/` Redirect Cutover & Rollback

Legacy `/docs/*` -> `https://docs.openlib.online/*` HTTP `301` redirects are gated by `OPENLIB_DOCS_REDIRECT_ENABLED` in `/etc/openlib-production/.env` (default `false`).

### Enable Redirects (Cutover)

1. Set `OPENLIB_DOCS_REDIRECT_ENABLED=true` in `/etc/openlib-production/.env`.
2. Reload the `openlib-production` PM2 process with updated environment variables:
   ```bash
   sudo -u openlibprod pm2 reload /etc/openlib-production/ecosystem.config.cjs --update-env
   ```
3. Verify permanent redirects and main/docs health:
   ```bash
   curl -I "https://www.openlib.online/docs/"
   curl -I "https://www.openlib.online/docs/getting-started?ref=cutover"
   curl -I "https://docs.openlib.online/getting-started"
   curl -I "https://www.openlib.online/"
   ```

### Rollback Procedure

1. Set `OPENLIB_DOCS_REDIRECT_ENABLED=false` in `/etc/openlib-production/.env`.
2. Reload `openlib-production` via the same PM2 command:
   ```bash
   sudo -u openlibprod pm2 reload /etc/openlib-production/ecosystem.config.cjs --update-env
   ```
3. Verify legacy `/docs/*` returns HTTP `200` again and `docs.openlib.online` remains healthy:
   ```bash
   curl -I "https://www.openlib.online/docs/getting-started"
   curl -I "https://docs.openlib.online/"
   ```
