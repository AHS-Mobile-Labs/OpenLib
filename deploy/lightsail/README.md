# Lightsail production deployment

Source branch: `release/lightsail-production`. The private server checkout is
`/var/www/openlib-production`, owned by `openlibprod`, with a mode-600 `.env`.
Node listens on `127.0.0.1:3200`. The HTTPS Nginx virtual host serves the AWS
origin, while public DNS still points to Firebase until a separately approved
cutover.

The root-owned `/home/openlibprod/deploy-production.sh` is the forced command
for the dedicated GitHub Actions SSH key. Version 2 accepts only
`deploy-production <40-character SHA>` or `rollback-production <40-character SHA>`.
It fetches only `release/lightsail-production` and requires the fetched tip to
equal the SHA already validated by Actions. A new checkout is built in a separate
directory under the mode-700, `openlibprod`-owned
`/var/www/openlib-deployments`. The fetch URL is fixed to the OpenLib GitHub
repository. The root-owned, fixed-path `atomic-exchange.py` helper uses Linux
`renameat2(RENAME_EXCHANGE)` to swap the built directory with the live
directory atomically. It accepts only a vetted release basename and two full
commit hashes; it checks the readiness marker, directory ownership, protected
environment file mode, approved repository, and both commits before swapping.
The prior checkout is kept under
`/var/www/openlib-deployments/rollback-<SHA>-<timestamp>`. If PM2, Nginx, HTTPS, or API
health checks fail after the swap, the script exchanges the directories back
and reloads the previous process. No database migration is part of deployment.

The workflow validates on release-branch pushes. Deployment requires
`PRODUCTION_DEPLOY_V2_READY=atomic-v2` **and** either a manual workflow dispatch or
`PRODUCTION_AUTO_DEPLOY=true`. Keep the readiness variable unset until the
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
`/usr/local/sbin/openlib-atomic-exchange`, create the dedicated deployment
directory as `openlibprod` mode 700, and grant `openlibprod` only
`NOPASSWD: /usr/sbin/nginx -t` and this exact helper path through validated
sudoers rules. The existing narrow Nginx test grant is installed and validated.
Neither permission permits an arbitrary shell or an Nginx reload.

**Current activation blocker:** the helper and v2 forced command have not been
installed or verified on production. `/var/www` remains root-owned mode 755;
do not make it generally writable. The GitHub readiness variable and the
root-owned server readiness marker must remain disabled until an approved
production release is ready.

An operator with the restricted deployment key can request
`rollback-production <previous-full-SHA>` through the same forced command.
Rollback requires exactly one retained directory for that SHA, then repeats
the Nginx, PM2, and HTTPS health checks. Keep retained releases until a separate
retention policy is approved.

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
