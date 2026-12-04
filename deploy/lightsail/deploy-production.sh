#!/usr/bin/env bash
set -euo pipefail
cd /var/www/openlib-production
test "$(git branch --show-current)" = release/lightsail-production
test -z "$(git status --porcelain)"
if [ "$(git rev-parse --is-shallow-repository)" = true ]; then
  git fetch --unshallow origin release/lightsail-production
else
  git fetch origin release/lightsail-production
fi
git merge --ff-only FETCH_HEAD
NODE_OPTIONS=--max-old-space-size=1024 npm ci --omit=dev --no-audit --no-fund
npm run docs:build
pm2 reload /etc/openlib-production/ecosystem.config.cjs --update-env
pm2 save
for attempt in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:3200/health >/dev/null 2>&1; then break; fi
  sleep 1
done
curl -fsS http://127.0.0.1:3200/health >/dev/null
curl -fsS -o /dev/null -H 'Host: www.openlib.online' \
  http://127.0.0.1:8080/
