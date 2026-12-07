#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
export GIT_NO_REPLACE_OBJECTS=1

live=/var/www/openlib-production
incoming_root=/var/www/openlib-incoming
release_root=/var/www/openlib-releases
sealing_root=/var/www/.openlib-sealing
ecosystem=/etc/openlib-production/ecosystem.config.cjs
stable_env=/etc/openlib-production/.env
approved_repo=https://github.com/AHS-Mobile-Labs/OpenLib.git
readiness=/etc/openlib-production/deploy-v2-ready
exchange_helper=/usr/local/sbin/openlib-atomic-exchange
lock=/home/openlibprod/.deploy-production.lock

release_git() {
  local directory=$1
  shift
  git -c "safe.directory=$directory" -C "$directory" "$@"
}

# The SSH key is restricted to this root-owned forced command. The requested
# commit must be the exact release commit that GitHub Actions validated.
if [[ ! ${SSH_ORIGINAL_COMMAND:-} =~ ^(deploy-production|rollback-production)[[:space:]]([0-9a-f]{40})$ ]]; then
  echo 'Expected deploy-production or rollback-production followed by a 40-character commit SHA' >&2
  exit 2
fi
operation=${BASH_REMATCH[1]}
expected=${BASH_REMATCH[2]}

# GitHub's workflow gate is not sufficient for callers holding the SSH key.
# Only an administrator can enable this root-owned, fixed-value server gate.
if [[ ! -f $readiness ]] ||
   [[ $(stat -c '%U:%G:%a' "$readiness") != root:root:644 ]] ||
   [[ $(cat "$readiness") != atomic-v2 ]]; then
  echo 'Production deployment readiness is not enabled on this server' >&2
  exit 1
fi

test -d "$incoming_root"
test ! -L "$incoming_root"
test "$(stat -c '%U:%G:%a' "$incoming_root")" = openlibprod:openlibprod:700
test -d "$release_root"
test ! -L "$release_root"
test "$(stat -c '%U:%G:%a' "$release_root")" = root:root:755
test -d "$sealing_root"
test ! -L "$sealing_root"
test "$(stat -c '%U:%G:%a' "$sealing_root")" = root:root:700
test -f "$stable_env"
test ! -L "$stable_env"
test "$(stat -c '%U:%G:%a' "$stable_env")" = openlibprod:openlibprod:600
test -x "$exchange_helper"
test "$(stat -c '%U:%G:%a' "$exchange_helper")" = root:root:755

exec 9>"$lock"
flock -n 9 || { echo 'A production deployment is already running' >&2; exit 1; }

test -d "$live/.git"
test -L "$live/.env"
test "$(readlink "$live/.env")" = "$stable_env"
test "$(release_git "$live" branch --show-current)" = release/lightsail-production
test -z "$(release_git "$live" status --porcelain)"
current=$(release_git "$live" rev-parse HEAD)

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

# The root-owned helper seals a candidate in release_root, then exchanges it
# with the live path. Git validation inside the helper runs as openlibprod.
swap_dirs() {
  sudo -n "$exchange_helper" "$1" "$2" "$3" "$4" "$5"
}

if [[ $current == "$expected" ]]; then
  check_health
  echo "Production already runs $expected"
  exit 0
fi

if [[ $operation == rollback-production ]]; then
  shopt -s nullglob
  rollback_matches=("$release_root"/rollback-${expected:0:12}-*)
  test "${#rollback_matches[@]}" -eq 1
  candidate=${rollback_matches[0]}
  test -d "$candidate"
  test ! -L "$candidate"
  test "$(stat -c '%U:%G' "$candidate")" = root:root
  test -L "$candidate/.env"
  test "$(readlink "$candidate/.env")" = "$stable_env"
  test "$(release_git "$candidate" rev-parse HEAD)" = "$expected"
  test -z "$(release_git "$candidate" status --porcelain)"
  test "$(release_git "$candidate" remote get-url origin)" = "$approved_repo"
  release_git "$live" merge-base --is-ancestor "$expected" "$current"
else
  candidate=$(mktemp -d "$incoming_root/.candidate.XXXXXXXX")
  git clone --quiet --single-branch --branch release/lightsail-production \
    "$approved_repo" "$candidate"
  test "$(release_git "$candidate" rev-parse HEAD)" = "$expected"
  release_git "$candidate" merge-base --is-ancestor "$current" "$expected"

  # Build away from the live tree. The helper links the stable protected
  # environment only into its root-owned, sealed release snapshot.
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

result_rollback_name="rollback-${current:0:12}-$(date +%s)"
test ! -e "$release_root/$result_rollback_name"
rollback() {
  # A failed helper may leave the exchange applied if reverse exchange failed.
  # Read the live commit before deciding whether another exchange is needed.
  state=$(release_git "$live" rev-parse HEAD 2>/dev/null || true)
  if [[ $state == "$current" ]]; then return 0; fi
  if [[ $state != "$expected" ]]; then
    echo 'Live release state is unknown; manual recovery required' >&2
    return 1
  fi
  echo 'Post-deployment check failed; restoring the previous release' >&2
  failed_name="rollback-${expected:0:12}-$(date +%s)"
  recovery_name=$result_rollback_name
  if [[ $operation == rollback-production && ! -d $release_root/$recovery_name ]]; then
    recovery_name=$(basename "$candidate")
  fi
  if ! swap_dirs rollback "$recovery_name" "$expected" "$current" "$failed_name"; then
    echo 'Reverse exchange failed; inspect live release before proceeding' >&2
    return 1
  fi
  test "$(release_git "$live" rev-parse HEAD)" = "$current"
  pm2 reload "$ecosystem" --update-env
  check_health
  pm2 save
}
trap 'result=$?; if [[ $result != 0 ]]; then rollback; fi' EXIT

if [[ $operation == rollback-production ]]; then
  swap_dirs rollback "$(basename "$candidate")" "$current" "$expected" "$result_rollback_name"
else
  swap_dirs stage "$(basename "$candidate")" "$current" "$expected" "$result_rollback_name"
fi
test "$(release_git "$live" rev-parse HEAD)" = "$expected"
pm2 reload "$ecosystem" --update-env
check_health
pm2 save

rollback_dir="$release_root/$result_rollback_name"
test -d "$rollback_dir"
test "$(release_git "$rollback_dir" rev-parse HEAD)" = "$current"
trap - EXIT
if [[ $operation != rollback-production ]]; then
  rm -rf "$candidate"
  swap_dirs cleanup "$(basename "$candidate")" "$current" "$expected" "$result_rollback_name"
fi
echo "Deployed $expected; previous release retained at $rollback_dir"
