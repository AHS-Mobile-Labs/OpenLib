#!/usr/bin/env python3
"""Fixed-path, root-owned atomic exchange for the OpenLib production checkout.

The SSH forced command builds and validates a release as openlibprod. This
helper has one privilege: renaming the two fixed directory entries under the
root-owned /var/www parent. It never runs a shell or reloads a service.
"""

import ctypes
import fcntl
import os
from pathlib import Path
import pwd
import re
import stat
import subprocess
import sys

LIVE = Path('/var/www/openlib-production')
DEPLOY_ROOT = Path('/var/www/openlib-deployments')
READY = Path('/etc/openlib-production/deploy-v2-ready')
APPROVED_REPO = 'https://github.com/AHS-Mobile-Labs/OpenLib.git'
LOCK = Path('/run/openlib-atomic-exchange.lock')
NAME = re.compile(r'(?:\.candidate\.[A-Za-z0-9]{8}|rollback-[0-9a-f]{12}-[0-9]{10})\Z')
SHA = re.compile(r'[0-9a-f]{40}\Z')


def reject(reason):
    raise ValueError(reason)


def git_value(directory, *arguments):
    env = {
        'PATH': '/usr/bin:/bin', 'HOME': '/nonexistent',
        'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_GLOBAL': '/dev/null',
        'GIT_NO_REPLACE_OBJECTS': '1', 'GIT_OPTIONAL_LOCKS': '0'
    }
    command = ['/usr/bin/git', '-c', f'safe.directory={directory}', '-C', str(directory), *arguments]
    result = subprocess.run(command, env=env, text=True, capture_output=True, timeout=10, check=False)
    if result.returncode != 0:
        reject('Git verification failed')
    return result.stdout.strip()


def check_directory(directory, owner_uid):
    info = directory.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != owner_uid or info.st_mode & 0o022:
        reject('Release directory owner or mode is invalid')
    env_file = (directory / '.env').lstat()
    if not stat.S_ISREG(env_file.st_mode) or env_file.st_uid != owner_uid or stat.S_IMODE(env_file.st_mode) != 0o600:
        reject('Protected environment file owner or mode is invalid')
    git_dir = (directory / '.git').lstat()
    if not stat.S_ISDIR(git_dir.st_mode):
        reject('Release Git directory is invalid')
    return info


def validate(live, deploy_root, ready, candidate_name, current_sha, target_sha,
             owner_uid, marker_uid=0, approved_repo=APPROVED_REPO):
    if not NAME.fullmatch(candidate_name) or not SHA.fullmatch(current_sha) or not SHA.fullmatch(target_sha):
        reject('Invalid release name or commit SHA')
    if current_sha == target_sha:
        reject('Source and target commits must differ')
    marker = ready.lstat()
    if (not stat.S_ISREG(marker.st_mode) or marker.st_uid != marker_uid or
            stat.S_IMODE(marker.st_mode) != 0o644 or ready.read_text() != 'atomic-v2\n'):
        reject('Root-owned readiness gate is not enabled')
    root_info = deploy_root.lstat()
    if (not stat.S_ISDIR(root_info.st_mode) or root_info.st_uid != owner_uid or
            stat.S_IMODE(root_info.st_mode) != 0o700):
        reject('Deployment directory owner or mode is invalid')
    candidate = deploy_root / candidate_name
    live_info = check_directory(live, owner_uid)
    candidate_info = check_directory(candidate, owner_uid)
    if live_info.st_dev != candidate_info.st_dev:
        reject('Release directories are on different filesystems')
    if (git_value(live, 'rev-parse', '--verify', 'HEAD^{commit}') != current_sha or
            git_value(candidate, 'rev-parse', '--verify', 'HEAD^{commit}') != target_sha):
        reject('Release commit does not match the approved request')
    if (git_value(live, 'symbolic-ref', '--short', 'HEAD') != 'release/lightsail-production' or
            git_value(candidate, 'symbolic-ref', '--short', 'HEAD') != 'release/lightsail-production'):
        reject('Release branch is invalid')
    if approved_repo is not None and git_value(candidate, 'remote', 'get-url', 'origin') != approved_repo:
        reject('Candidate source repository is not approved')
    return candidate


def exchange(live, candidate):
    libc = ctypes.CDLL(None, use_errno=True)
    renameat2 = libc.renameat2
    renameat2.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    renameat2.restype = ctypes.c_int
    if renameat2(-100, os.fsencode(live), -100, os.fsencode(candidate), 2) != 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))


def perform_exchange(live, deploy_root, ready, candidate_name, current_sha, target_sha,
                     owner_uid, marker_uid=0, approved_repo=APPROVED_REPO):
    candidate = validate(live, deploy_root, ready, candidate_name, current_sha, target_sha,
                         owner_uid, marker_uid, approved_repo)
    exchange(live, candidate)
    try:
        if (git_value(live, 'rev-parse', '--verify', 'HEAD^{commit}') != target_sha or
                git_value(candidate, 'rev-parse', '--verify', 'HEAD^{commit}') != current_sha):
            reject('Post-exchange commit verification failed')
    except Exception:
        exchange(live, candidate)
        raise


def main():
    if os.geteuid() != 0 or os.environ.get('SUDO_USER') != 'openlibprod' or len(sys.argv) != 4:
        reject('Restricted deployment invocation required')
    owner_uid = pwd.getpwnam('openlibprod').pw_uid
    lock_fd = os.open(LOCK, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(lock_fd, 'r+') as lock_file:
        lock_info = os.fstat(lock_file.fileno())
        if lock_info.st_uid != 0 or stat.S_IMODE(lock_info.st_mode) != 0o600:
            reject('Atomic exchange lock ownership or mode is invalid')
        fcntl.flock(lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        perform_exchange(LIVE, DEPLOY_ROOT, READY, sys.argv[1], sys.argv[2], sys.argv[3], owner_uid)
    print('Atomic release exchange verified')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        print(f'Atomic exchange refused: {error}', file=sys.stderr)
        sys.exit(1)
