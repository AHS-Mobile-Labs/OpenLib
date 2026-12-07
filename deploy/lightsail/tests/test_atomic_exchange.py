import importlib.util
from pathlib import Path
import os
import shutil
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch


HELPER = Path(__file__).resolve().parents[1] / 'atomic-exchange.py'
spec = importlib.util.spec_from_file_location('openlib_atomic_exchange', HELPER)
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)


def git(directory, *args):
    return subprocess.run(['git', '-C', str(directory), *args], check=True,
                          capture_output=True, text=True).stdout.strip()


class AtomicExchangeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='openlib-staging-swap-')
        self.base = Path(self.temp.name)
        self.base.chmod(0o711)
        self.live = self.base / 'live'
        self.incoming = self.base / 'incoming'
        self.incoming.mkdir(mode=0o700)
        self.releases = self.base / 'releases'
        self.releases.mkdir(mode=0o755)
        self.sealing = self.base / 'sealing'
        self.sealing.mkdir(mode=0o700)
        self.candidate = self.incoming / '.candidate.ABCD1234'
        self.env_file = self.base / 'stable.env'
        self.env_file.write_text('TEST_ONLY=1\n')
        self.env_file.chmod(0o600)
        self.ready = self.base / 'ready'
        self.ready.write_text('atomic-v2\n')
        self.ready.chmod(0o644)
        self.old = self.make_release(self.live, 'old', link_env=True)
        self.new = self.make_release(self.candidate, 'new')
        self.rollback_name = f'rollback-{self.old[:12]}-1234567890'
        self.uid = os.getuid()
        self.gid = os.getgid()

    def tearDown(self):
        self.temp.cleanup()

    def make_release(self, directory, label, link_env=False):
        directory.mkdir(mode=0o755)
        subprocess.run(['git', 'init', '-q', '-b', 'release/lightsail-production', str(directory)], check=True)
        git(directory, 'config', 'user.email', 'test@example.invalid')
        git(directory, 'config', 'user.name', 'OpenLib staging test')
        git(directory, 'remote', 'add', 'origin', helper.APPROVED_REPO)
        (directory / 'version.txt').write_text(label)
        git(directory, 'add', 'version.txt')
        git(directory, 'commit', '-q', '-m', label)
        if link_env:
            (directory / '.env').symlink_to(self.env_file)
        return git(directory, 'rev-parse', 'HEAD')

    def perform(self, operation='stage', source='.candidate.ABCD1234',
                current=None, target=None, rollback_name=None, approved_repo=helper.APPROVED_REPO):
        return helper.perform_exchange(
            operation, source, current or self.old, target or self.new,
            rollback_name or self.rollback_name, self.live, self.incoming,
            self.releases, self.sealing, self.ready, self.env_file, self.uid, self.gid,
            marker_uid=self.uid, approved_repo=approved_repo)

    def test_stage_and_rollback_restore_exact_commits_with_stable_environment(self):
        self.assertEqual(self.perform(), self.rollback_name)
        retained = self.releases / self.rollback_name
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.new)
        self.assertEqual(git(retained, 'rev-parse', 'HEAD'), self.old)
        self.assertFalse((self.live / 'version.txt').stat().st_mode & 0o022)
        self.assertEqual((self.live / '.env').resolve(), self.env_file)
        self.env_file.write_text('TEST_ONLY=2\n')
        next_name = f'rollback-{self.new[:12]}-1234567891'
        self.perform('rollback', self.rollback_name, self.new, self.old, next_name)
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.old)
        self.assertEqual((self.live / '.env').read_text(), 'TEST_ONLY=2\n')
        self.assertEqual(git(self.releases / next_name, 'rev-parse', 'HEAD'), self.new)

    def test_rejects_bad_names_hashes_and_unapproved_repository(self):
        for name in ('../candidate', '/tmp/candidate', '.candidate.bad;sh'):
            with self.assertRaises(ValueError):
                self.perform(source=name)
        with self.assertRaises(ValueError):
            self.perform(target='0' * 40)
        with self.assertRaises(ValueError):
            self.perform(approved_repo='https://example.invalid/repo.git')
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.old)

    def test_rejects_disabled_gate_unsafe_environment_and_wrong_owner(self):
        self.ready.write_text('disabled\n')
        with self.assertRaises(ValueError):
            self.perform()
        self.ready.write_text('atomic-v2\n')
        self.env_file.chmod(0o644)
        with self.assertRaises(ValueError):
            self.perform()
        self.env_file.chmod(0o600)
        with self.assertRaises(ValueError):
            helper.check_release(self.live, self.env_file, (self.uid + 1,))
        with self.assertRaises(ValueError):
            helper.check_layout(self.incoming, self.releases, self.sealing, self.ready,
                                self.env_file, self.uid + 1, self.gid, self.uid)

    def test_rejects_symlink_candidate_and_modified_tracked_file(self):
        link = self.incoming / '.candidate.DEADBEAF'
        link.symlink_to(self.candidate, target_is_directory=True)
        with self.assertRaises(ValueError):
            self.perform(source=link.name)
        (self.candidate / 'version.txt').write_text('changed')
        with self.assertRaises(ValueError):
            self.perform()
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.old)

    def test_rejects_symlink_outside_sealed_release(self):
        (self.candidate / 'external').symlink_to('/etc/passwd')
        with self.assertRaisesRegex(ValueError, 'outside'):
            self.perform()
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.old)

    def test_sealing_removes_special_mode_bits_before_publication(self):
        executable = self.candidate / 'fixture-tool'
        executable.write_text('#!/bin/sh\nexit 0\n')
        executable.chmod(0o4755)
        self.perform()
        self.assertEqual((self.live / 'fixture-tool').stat().st_mode & 0o7777, 0o755)

    def test_post_exchange_verification_failure_restores_live_release(self):
        original = helper.verify_git
        calls = 0

        def fail_after_swap(*args, **kwargs):
            nonlocal calls
            calls += 1
            if calls == 4:
                raise ValueError('forced verification failure')
            return original(*args, **kwargs)

        with patch.object(helper, 'verify_git', side_effect=fail_after_swap):
            with self.assertRaises(ValueError):
                self.perform()
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.old)

    def test_candidate_replacement_after_validation_is_rejected(self):
        original = helper.verify_git
        calls = 0

        def replace_after_validation(*args, **kwargs):
            nonlocal calls
            calls += 1
            result = original(*args, **kwargs)
            if calls == 3:
                sealed = self.releases / '.candidate.ABCD1234'
                preserved = self.releases / 'preserved-source'
                sealed.rename(preserved)
                shutil.copytree(preserved, sealed, symlinks=True)
            return result

        with patch.object(helper, 'verify_git', side_effect=replace_after_validation):
            with self.assertRaisesRegex(ValueError, 'replaced'):
                self.perform()
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.old)

    def test_reverse_exchange_failure_reports_live_as_published(self):
        original_exchange = helper.exchange
        calls = 0

        def fail_reverse(live, candidate):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise OSError('forced reverse failure')
            return original_exchange(live, candidate)

        with patch.object(helper, 'verify_git', side_effect=[None, None, None, ValueError('post-check failed')]):
            with patch.object(helper, 'exchange', side_effect=fail_reverse):
                with self.assertRaisesRegex(RuntimeError, 'remains applied'):
                    self.perform()
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.new)
        self.assertEqual(git(self.releases / self.rollback_name, 'rev-parse', 'HEAD'), self.old)

    def test_missing_head_promisor_command_cannot_run_as_root(self):
        # A malicious promisor configuration is read only by the unprivileged
        # Git child. No command is run by the Python/root process.
        git(self.candidate, 'config', 'remote.origin.promisor', 'true')
        git(self.candidate, 'config', 'remote.origin.partialclonefilter', 'blob:none')
        git(self.candidate, 'config', 'remote.origin.url', 'ext::sh -c id')
        head_object = self.candidate / '.git' / 'objects' / self.new[:2] / self.new[2:]
        self.assertTrue(head_object.exists())
        head_object.unlink()
        with self.assertRaises(ValueError):
            self.perform()
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.old)

    def test_main_refuses_unrestricted_invocation(self):
        with patch.object(helper.os, 'geteuid', return_value=self.uid + 1):
            with self.assertRaisesRegex(ValueError, 'Restricted'):
                helper.main()

    def test_git_runner_drops_uid_and_gid_before_execution(self):
        operations = []

        def capture(command, **kwargs):
            self.assertEqual(command[0], '/usr/bin/git')
            with patch.object(helper.os, 'geteuid', return_value=0), \
                 patch.object(helper.os, 'setgroups', side_effect=lambda value: operations.append(('groups', value))), \
                 patch.object(helper.os, 'setgid', side_effect=lambda value: operations.append(('gid', value))), \
                 patch.object(helper.os, 'setuid', side_effect=lambda value: operations.append(('uid', value))):
                kwargs['preexec_fn']()
            return SimpleNamespace(returncode=0, stdout='ok\n')

        with patch.object(helper.subprocess, 'run', side_effect=capture):
            self.assertEqual(helper.git_value(self.live, self.uid, self.gid, 'rev-parse', 'HEAD'), 'ok')
        self.assertEqual(operations, [('groups', []), ('gid', self.gid), ('uid', self.uid)])

    def test_seal_refuses_non_regular_file_and_cleanup_removes_displaced_candidate(self):
        fifo_path = self.candidate / 'pipe'
        os.mkfifo(fifo_path)
        with self.assertRaisesRegex(ValueError, 'non-regular'):
            self.perform()
        fifo_path.unlink()

        self.perform()
        displaced = self.releases / '.candidate.ABCD1234'
        self.assertTrue(displaced.is_dir())
        self.perform('cleanup', '.candidate.ABCD1234')
        self.assertFalse(displaced.exists())
        with self.assertRaisesRegex(ValueError, 'Invalid cleanup'):
            self.perform('cleanup', self.rollback_name)

    def test_rollback_reverse_exchange_failure_reports_manual_recovery(self):
        self.perform()
        next_name = f'rollback-{self.new[:12]}-1234567891'
        original_exchange = helper.exchange
        calls = 0

        def fail_reverse(live, candidate):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise OSError('forced reverse failure')
            return original_exchange(live, candidate)

        with patch.object(helper, 'verify_git', side_effect=[None, None, ValueError('post-rollback check failed')]):
            with patch.object(helper, 'exchange', side_effect=fail_reverse):
                with self.assertRaisesRegex(RuntimeError, 'remains applied'):
                    self.perform('rollback', self.rollback_name, self.new, self.old, next_name)
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.old)

    def test_rollback_allows_legacy_main_branch_and_rejects_untrusted_branch_or_repo(self):
        # Stage rejects a candidate on main
        subprocess.run(['git', '-C', str(self.candidate), 'checkout', '-q', '-B', 'main'], check=True)
        with self.assertRaisesRegex(ValueError, 'branch is invalid'):
            self.perform('stage')
        subprocess.run(['git', '-C', str(self.candidate), 'checkout', '-q', '-B', 'release/lightsail-production'], check=True)

        # Stage a valid release, then simulate a pre-migration retained rollback on main
        self.perform('stage')
        retained = self.releases / self.rollback_name

        def switch_sealed_branch(branch_name):
            subprocess.run(['git', '-C', str(retained), 'checkout', '-q', '-B', branch_name], check=True)
            for base, dirs, files in os.walk(retained, followlinks=False):
                os.chmod(base, 0o755)
                for name in files:
                    item = Path(base) / name
                    if not item.is_symlink():
                        os.chmod(item, 0o755 if item.lstat().st_mode & 0o111 else 0o644)

        # Untrusted branch is rejected on rollback
        switch_sealed_branch('feature/untrusted')
        next_name = f'rollback-{self.new[:12]}-1234567891'
        with self.assertRaisesRegex(ValueError, 'branch is invalid'):
            self.perform('rollback', self.rollback_name, self.new, self.old, next_name)

        # Invalid repository is rejected on rollback even on main
        switch_sealed_branch('main')
        with self.assertRaisesRegex(ValueError, 'not approved'):
            self.perform('rollback', self.rollback_name, self.new, self.old, next_name,
                         approved_repo='https://example.invalid/evil.git')

        # Valid legacy main retained release rolls back cleanly
        self.perform('rollback', self.rollback_name, self.new, self.old, next_name)
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.old)


if __name__ == '__main__':
    unittest.main()
