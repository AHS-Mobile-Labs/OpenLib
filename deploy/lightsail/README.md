# Lightsail production preflight

Source branch: `release/lightsail-production`. The private server checkout is
`/var/www/openlib-production`, owned by `openlibprod`, with a mode-600 `.env`.
Node listens on `127.0.0.1:3200`. Nginx preflight listens on
`127.0.0.1:8080`, accepts GET/HEAD only, and proxies to Node. It does not
receive public traffic. The current public IP preview is a separate service.

The root-owned `/home/openlibprod/deploy-production.sh` is the forced command
for the dedicated GitHub Actions SSH key. It fetches only the release branch,
requires a clean fast-forward, installs from `package-lock.json`, builds docs,
reloads PM2, and checks local health. The workflow validates on release-branch
pushes and skips deployment until manually dispatched or the repository variable
`PRODUCTION_AUTO_DEPLOY` is set to `true`. Configure the three
`PRODUCTION_SSH_*` repository secrets before enabling that job.

## Cutover gates

1. Obtain a certificate for `openlib.online` and `www.openlib.online` through
   Certbot's Cloudflare DNS challenge. A zone-scoped DNS Edit API token is
   needed; no live A or CNAME record needs to change for this challenge.
2. Back up the current Nginx site configuration, install
   `production-nginx.conf`, run `nginx -t`, and open HTTPS in UFW and the
   Lightsail firewall. Check the origin through a forced DNS resolution before
   changing Cloudflare records.
3. Confirm a safe production test account can authenticate and that the
   Supabase Auth redirect allowlist includes the intended production URL.
4. Review the existing Cloudflare DNS records and routing, then explicitly
   approve changes to send `openlib.online` and `www.openlib.online` to
   Lightsail. Keep the old Firebase hosting configuration available for
   rollback until the cutover is verified.

Do not copy the temporary local environment file, private SSH keys, or
Cloudflare API token into Git. Do not run database migrations during cutover.
