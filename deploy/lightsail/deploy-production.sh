#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

live=/var/www/openlib-production
ecosystem=/etc/openlib-production/ecosystem.config.cjs
lock=/home/openlibprod/.deploy-production.lock

# The SSH key is restricted to this root-owned forced command. The requested
# commit must be the exact release commit that GitHub Actions validated.
if [[ ! ${SSH_ORIGINAL_COMMAND:-} =~ ^(deploy-production|rollback-production)[[:space:]]([0-9a-f]{40})$ ]]; then
  echo 'Expected deploy-production or rollback-production followed by a 40-character commit SHA' >&2
  exit 2
fi
operation=${BASH_REMATCH[1]}
expected=${BASH_REMATCH[2]}

exec 9>"$lock"
flock -n 9 || { echo 'A production deployment is already running' >&2; exit 1; }

test -d "$live/.git"
test -f "$live/.env"
test "$(git -C "$live" branch --show-current)" = release/lightsail-production
test -z "$(git -C "$live" status --porcelain)"
current=$(git -C "$live" rev-parse HEAD)

check_health() {
  sudo -n /usr/sbin/nginx -t
  pm2 jlist | node -e '
    let input = "";
    process.stdin.on("data", chunk => { input += chunk; });
    process.stdin.on("end", () => {
      const apps = JSON.parse(input);
      const app = apps.find(item => item.name === "openlib-production");
      if (!app || app.pm2_env?.status !== "online" || !app.pid) process.exit(1);
    });'
  for attempt in $(seq 1 20); do
    if curl --fail --silent --show-error --max-time 3 -o /dev/null \
      http://127.0.0.1:3200/health 2>/dev/null; then break; fi
    sleep 1
  done
  curl --fail --silent --show-error --max-time 5 -o /dev/null \
    http://127.0.0.1:3200/health
  curl --fail --silent --show-error --max-time 8 -o /dev/null \
    --resolve www.openlib.online:443:127.0.0.1 \
    https://www.openlib.online/health
  curl --fail --silent --show-error --max-time 8 -o /dev/null \
    --resolve www.openlib.online:443:127.0.0.1 \
    https://www.openlib.online/api/apps
}

# Linux renameat2 exchanges directories in one filesystem operation. If this
# filesystem cannot do that, deployment stops without touching the live tree.
swap_dirs() {
  python3 - "$live" "$candidate" <<'PY'
import ctypes
import os
import sys

libc = ctypes.CDLL(None, use_errno=True)
renameat2 = libc.renameat2
renameat2.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
renameat2.restype = ctypes.c_int
at_fdcwd = -100
rename_exchange = 2
result = renameat2(at_fdcwd, os.fsencode(sys.argv[1]), at_fdcwd, os.fsencode(sys.argv[2]), rename_exchange)
if result != 0:
    error = ctypes.get_errno()
    raise OSError(error, os.strerror(error))
PY
}

if [[ $current == "$expected" ]]; then
  check_health
  echo "Production already runs $expected"
  exit 0
fi

if [[ $operation == rollback-production ]]; then
  shopt -s nullglob
  rollback_matches=(/var/www/openlib-rollback-${expected:0:12}-*)
  test "${#rollback_matches[@]}" -eq 1
  candidate=${rollback_matches[0]}
  test -f "$candidate/.env"
  test "$(git -C "$candidate" rev-parse HEAD)" = "$expected"
  test -z "$(git -C "$candidate" status --porcelain)"
else
  candidate=$(mktemp -d /var/www/.openlib-candidate.XXXXXXXX)
  remote=$(git -C "$live" remote get-url origin)
  git clone --quiet --no-hardlinks --single-branch \
    --branch release/lightsail-production "$live" "$candidate"
  git -C "$candidate" remote set-url origin "$remote"
  if [[ $(git -C "$candidate" rev-parse --is-shallow-repository) == true ]]; then
    git -C "$candidate" fetch --unshallow origin release/lightsail-production
  else
    git -C "$candidate" fetch origin release/lightsail-production
  fi
  git -C "$candidate" merge --ff-only FETCH_HEAD
  test "$(git -C "$candidate" rev-parse HEAD)" = "$expected"
  git -C "$candidate" merge-base --is-ancestor "$current" "$expected"

  # Copy only protected runtime configuration. Build away from the live tree.
  cp -p -- "$live/.env" "$candidate/.env"
  chmod 750 "$candidate"
  (
    cd "$candidate"
    NODE_OPTIONS=--max-old-space-size=1024 npm ci --omit=dev --no-audit --no-fund
    npm run build
  )
fi

# This requires a narrowly scoped sudoers grant for nginx -t. It runs before
# activation, so missing privilege cannot leave a half-deployed release.
sudo -n /usr/sbin/nginx -t

swapped=0
rollback() {
  if [[ $swapped == 1 ]]; then
    echo 'Post-deployment check failed; restoring the previous release' >&2
    swap_dirs
    swapped=0
    pm2 reload "$ecosystem" --update-env
    check_health
    pm2 save
  fi
}
trap 'result=$?; if [[ $result != 0 ]]; then rollback; fi' EXIT

swap_dirs
swapped=1
test "$(git -C "$live" rev-parse HEAD)" = "$expected"
pm2 reload "$ecosystem" --update-env
check_health
pm2 save

rollback_dir="/var/www/openlib-rollback-${current:0:12}-$(date +%s)"
mv -T -- "$candidate" "$rollback_dir"
swapped=0
trap - EXIT
echo "Deployed $expected; previous release retained at $rollback_dir"
