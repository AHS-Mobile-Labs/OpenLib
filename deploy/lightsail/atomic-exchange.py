#!/usr/bin/env python3
"""Publish a sealed OpenLib release with one fixed-path atomic exchange."""

import ctypes
import fcntl
import os
from pathlib import Path
import pwd
import re
import secrets
import shutil
import stat
import subprocess
import sys

LIVE = Path('/var/www/openlib-production')
INCOMING = Path('/var/www/openlib-incoming')
RELEASES = Path('/var/www/openlib-releases')
SEALING = Path('/var/www/.openlib-sealing')
ENV_FILE = Path('/etc/openlib-production/.env')
READY = Path('/etc/openlib-production/deploy-v2-ready')
LOCK = Path('/run/openlib-atomic-exchange.lock')
APPROVED_REPO = 'https://github.com/AHS-Mobile-Labs/OpenLib.git'
APPROVED_BRANCH = 'release/lightsail-production'
LEGACY_ROLLBACK_BRANCH = 'main'
INCOMING_NAME = re.compile(r'\.candidate\.[A-Za-z0-9]{8}\Z')
ROLLBACK_NAME = re.compile(r'rollback-[0-9a-f]{12}-[0-9]{10}\Z')
SHA = re.compile(r'[0-9a-f]{40}\Z')


def reject(reason):
    raise ValueError(reason)


def git_value(directory, owner_uid, owner_gid, *arguments):
    """Run even repository-controlled Git behavior without root privileges."""
    env = {
        'PATH': '/usr/bin:/bin', 'HOME': '/nonexistent',
        'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_GLOBAL': '/dev/null',
        'GIT_NO_REPLACE_OBJECTS': '1', 'GIT_NO_LAZY_FETCH': '1',
        'GIT_OPTIONAL_LOCKS': '0', 'GIT_TERMINAL_PROMPT': '0',
    }

    def drop_privileges():
        if os.geteuid() == 0:
            os.setgroups([])
            os.setgid(owner_gid)
            os.setuid(owner_uid)
        elif os.geteuid() != owner_uid or os.getegid() != owner_gid:
            os._exit(126)

    command = ['/usr/bin/git', '-c', f'safe.directory={directory}', '-C', str(directory), *arguments]
    result = subprocess.run(command, env=env, text=True, capture_output=True,
                            timeout=10, check=False, preexec_fn=drop_privileges)
    if result.returncode != 0:
        reject('Unprivileged Git verification failed')
    return result.stdout.strip()


def check_env(env_file, owner_uid, owner_gid, marker_uid):
    parent = env_file.parent.lstat()
    if (not stat.S_ISDIR(parent.st_mode) or parent.st_uid != marker_uid or
            parent.st_mode & 0o022 or not parent.st_mode & 0o001):
        reject('Stable environment directory owner or mode is invalid')
    info = env_file.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != owner_uid or
            info.st_gid != owner_gid or stat.S_IMODE(info.st_mode) != 0o600):
        reject('Stable environment file owner or mode is invalid')


def check_release(directory, env_file, allowed_owners):
    info = directory.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid not in allowed_owners or info.st_mode & 0o022:
        reject('Release directory owner or mode is invalid')
    git_dir = (directory / '.git').lstat()
    if not stat.S_ISDIR(git_dir.st_mode):
        reject('Release Git directory is invalid')
    link = directory / '.env'
    if not link.is_symlink() or os.readlink(link) != str(env_file):
        reject('Release environment must link to the stable protected file')
    return info


def check_sealed_tree(directory, env_file, root_uid):
    """Reject writable entries and links outside the sealed tree."""
    root = directory.resolve()
    for base, dirs, files in os.walk(directory, followlinks=False):
        for item in [Path(base), *(Path(base) / name for name in dirs + files)]:
            info = item.lstat()
            if stat.S_ISLNK(info.st_mode):
                if item == directory / '.env' and os.readlink(item) == str(env_file):
                    continue
                if not item.resolve().is_relative_to(root):
                    reject('Release contains a link outside its sealed tree')
            elif info.st_uid != root_uid or info.st_mode & 0o022:
                reject('Sealed release contains a writable or non-root entry')


def verify_git(directory, expected, owner_uid, owner_gid, approved_repo=APPROVED_REPO,
               allowed_branches=(APPROVED_BRANCH,)):
    if git_value(directory, owner_uid, owner_gid, 'rev-parse', '--verify', 'HEAD^{commit}') != expected:
        reject('Release commit differs from the approved request')
    if git_value(directory, owner_uid, owner_gid, 'symbolic-ref', '--short', 'HEAD') not in allowed_branches:
        reject('Release branch is invalid')
    if git_value(directory, owner_uid, owner_gid, 'remote', 'get-url', 'origin') != approved_repo:
        reject('Release source repository is not approved')
    if git_value(directory, owner_uid, owner_gid, 'status', '--porcelain', '--untracked-files=no'):
        reject('Release has modified tracked files')


def seal(incoming, destination, env_file, sealing_root):
    """Copy into a root-controlled parent; validate only the immutable copy."""
    if destination.exists() or destination.is_symlink():
        reject('Rollback destination already exists')
    temporary = sealing_root / f'.sealed.{secrets.token_hex(16)}'

    def safe_copy(source, target):
        flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0)
        src_fd = os.open(source, flags)
        try:
            src_info = os.fstat(src_fd)
            if not stat.S_ISREG(src_info.st_mode):
                reject('Incoming release contains an unsupported non-regular file')
            with os.fdopen(src_fd, 'rb') as src_file:
                src_fd = -1
                dst_fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0), 0o644)
                try:
                    with os.fdopen(dst_fd, 'wb') as dst_file:
                        dst_fd = -1
                        shutil.copyfileobj(src_file, dst_file)
                finally:
                    if dst_fd != -1:
                        os.close(dst_fd)
            os.chmod(target, 0o755 if src_info.st_mode & 0o111 else 0o644)
        finally:
            if src_fd != -1:
                os.close(src_fd)

    try:
        shutil.copytree(incoming, temporary, symlinks=True, copy_function=safe_copy)
        for base, dirs, files in os.walk(temporary, followlinks=False):
            os.chmod(base, 0o755)
            for name in files:
                item = Path(base) / name
                mode = item.lstat().st_mode
                if stat.S_ISREG(mode):
                    os.chmod(item, 0o755 if mode & 0o111 else 0o644)
        link = temporary / '.env'
        if link.is_symlink():
            if os.readlink(link) != str(env_file):
                reject('Incoming release has an unexpected environment link')
        elif link.exists():
            reject('Incoming release contains an environment file')
        else:
            link.symlink_to(env_file)
        temporary.rename(destination)
    except Exception:
        if temporary.exists():
            shutil.rmtree(temporary)
        raise


def exchange(live, candidate):
    libc = ctypes.CDLL(None, use_errno=True)
    renameat2 = libc.renameat2
    renameat2.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    renameat2.restype = ctypes.c_int
    if renameat2(-100, os.fsencode(live), -100, os.fsencode(candidate), 2) != 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))


def check_layout(incoming_root, releases, sealing_root, ready, env_file,
                 owner_uid, owner_gid, marker_uid=0):
    marker = ready.lstat()
    if (not stat.S_ISREG(marker.st_mode) or marker.st_uid != marker_uid or
            stat.S_IMODE(marker.st_mode) != 0o644 or ready.read_text() != 'atomic-v2\n'):
        reject('Root-owned readiness gate is not enabled')
    incoming_info = incoming_root.lstat()
    if (not stat.S_ISDIR(incoming_info.st_mode) or incoming_info.st_uid != owner_uid or
            stat.S_IMODE(incoming_info.st_mode) != 0o700):
        reject('Incoming directory owner or mode is invalid')
    release_info = releases.lstat()
    if (not stat.S_ISDIR(release_info.st_mode) or release_info.st_uid != marker_uid or
            stat.S_IMODE(release_info.st_mode) != 0o755):
        reject('Sealed release directory owner or mode is invalid')
    sealing_info = sealing_root.lstat()
    if (not stat.S_ISDIR(sealing_info.st_mode) or sealing_info.st_uid != marker_uid or
            stat.S_IMODE(sealing_info.st_mode) != 0o700):
        reject('Private sealing directory owner or mode is invalid')
    check_env(env_file, owner_uid, owner_gid, marker_uid)


def perform_exchange(operation, source_name, current_sha, target_sha, rollback_name,
                     live, incoming_root, releases, sealing_root, ready, env_file, owner_uid, owner_gid,
                     marker_uid=0, approved_repo=APPROVED_REPO):
    if operation == 'cleanup':
        if not INCOMING_NAME.fullmatch(source_name):
            reject('Invalid cleanup release name')
        check_layout(incoming_root, releases, sealing_root, ready, env_file,
                     owner_uid, owner_gid, marker_uid)
        displaced = releases / source_name
        if not displaced.exists() and not displaced.is_symlink():
            return source_name
        info = displaced.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != marker_uid:
            reject('Displaced release directory is invalid')
        shutil.rmtree(displaced)
        return source_name
    if (operation not in ('stage', 'rollback') or not SHA.fullmatch(current_sha) or
            not SHA.fullmatch(target_sha) or current_sha == target_sha or
            not ROLLBACK_NAME.fullmatch(rollback_name)):
        reject('Invalid deployment operation or commit')
    if operation == 'stage' and not INCOMING_NAME.fullmatch(source_name):
        reject('Invalid incoming release name')
    if operation == 'rollback' and not ROLLBACK_NAME.fullmatch(source_name):
        reject('Invalid rollback release name')
    check_layout(incoming_root, releases, sealing_root, ready, env_file,
                 owner_uid, owner_gid, marker_uid)
    live_info = check_release(live, env_file, (owner_uid, marker_uid))
    allowed = (APPROVED_BRANCH, LEGACY_ROLLBACK_BRANCH) if operation == 'rollback' else (APPROVED_BRANCH,)
    verify_git(live, current_sha, owner_uid, owner_gid, approved_repo, allowed_branches=allowed)
    if operation == 'stage':
        incoming = incoming_root / source_name
        incoming_info = incoming.lstat()
        if not stat.S_ISDIR(incoming_info.st_mode) or incoming_info.st_uid != owner_uid:
            reject('Incoming release directory is invalid')
        candidate = releases / source_name
        snapshot = releases / rollback_name
    else:
        candidate = releases / source_name
        if (releases / rollback_name).exists():
            reject('Rollback destination already exists')
    published = False
    try:
        if operation == 'stage':
            seal(live, snapshot, env_file, sealing_root)
            seal(incoming, candidate, env_file, sealing_root)
            check_release(snapshot, env_file, (marker_uid,))
            check_sealed_tree(snapshot, env_file, marker_uid)
            verify_git(snapshot, current_sha, owner_uid, owner_gid, approved_repo)
        candidate_info = check_release(candidate, env_file, (marker_uid,))
        check_sealed_tree(candidate, env_file, marker_uid)
        if live_info.st_dev != candidate_info.st_dev:
            reject('Release directories are on different filesystems')
        verify_git(candidate, target_sha, owner_uid, owner_gid, approved_repo, allowed_branches=allowed)
        # This parent and the copied tree are root owned; the deployment user
        # cannot replace or modify the validated candidate before exchange.
        if candidate.lstat().st_ino != candidate_info.st_ino:
            reject('Validated release was replaced')
        exchange(live, candidate)
        published = True
        if (live.lstat().st_ino != candidate_info.st_ino or
                candidate.lstat().st_ino != live_info.st_ino):
            reject('Post-exchange directory identity differs')
        verify_git(live, target_sha, owner_uid, owner_gid, approved_repo, allowed_branches=allowed)
        if operation == 'rollback':
            candidate.rename(releases / rollback_name)
        return rollback_name
    except Exception as original_error:
        if published:
            try:
                exchange(live, candidate)
                if live.lstat().st_ino != live_info.st_ino:
                    reject('Reverse exchange did not restore the live release')
            except Exception as restore_error:
                raise RuntimeError('Exchange remains applied; manual recovery required') from restore_error
        if operation == 'stage':
            if candidate.exists():
                shutil.rmtree(candidate)
            if snapshot.exists():
                shutil.rmtree(snapshot)
        raise original_error


def main():
    if os.geteuid() != 0 or os.environ.get('SUDO_USER') != 'openlibprod' or len(sys.argv) != 6:
        reject('Restricted deployment invocation required')
    owner = pwd.getpwnam('openlibprod')
    lock_fd = os.open(LOCK, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(lock_fd, 'r+') as lock_file:
        lock_info = os.fstat(lock_file.fileno())
        if lock_info.st_uid != 0 or stat.S_IMODE(lock_info.st_mode) != 0o600:
            reject('Atomic exchange lock ownership or mode is invalid')
        fcntl.flock(lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        name = perform_exchange(sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5],
                                LIVE, INCOMING, RELEASES, SEALING, READY, ENV_FILE,
                                owner.pw_uid, owner.pw_gid)
    print(f'Atomic release exchange verified; rollback={name}')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as error:
        print(f'Atomic exchange refused: {error}', file=sys.stderr)
        sys.exit(1)
