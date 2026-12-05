import importlib.util
from pathlib import Path
import os
import subprocess
import tempfile
import unittest
from unittest.mock import patch


HELPER = Path(__file__).resolve().parents[1] / 'atomic-exchange.py'
spec = importlib.util.spec_from_file_location('openlib_atomic_exchange', HELPER)
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)


def git(directory, *args):
    result = subprocess.run(['git', '-C', str(directory), *args], check=True,
                            capture_output=True, text=True)
    return result.stdout.strip()


class AtomicExchangeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='openlib-staging-swap-')
        self.base = Path(self.temp.name)
        self.live = self.base / 'live'
        self.root = self.base / 'deployments'
        self.root.mkdir(mode=0o700)
        self.candidate = self.root / '.candidate.ABCD1234'
        self.ready = self.base / 'ready'
        self.ready.write_text('atomic-v2\n')
        self.ready.chmod(0o644)
        self.old = self.make_release(self.live, 'old')
        self.new = self.make_release(self.candidate, 'new')

    def tearDown(self):
        self.temp.cleanup()

    def make_release(self, directory, label):
        directory.mkdir(mode=0o750)
        subprocess.run(['git', 'init', '-q', '-b', 'release/lightsail-production', str(directory)], check=True)
        git(directory, 'config', 'user.email', 'test@example.invalid')
        git(directory, 'config', 'user.name', 'OpenLib staging test')
        (directory / 'version.txt').write_text(label)
        git(directory, 'add', 'version.txt')
        git(directory, 'commit', '-q', '-m', label)
        env_file = directory / '.env'
        env_file.write_text('TEST_ONLY=1\n')
        env_file.chmod(0o600)
        return git(directory, 'rev-parse', 'HEAD')

    def perform(self, current=None, target=None, name='.candidate.ABCD1234'):
        helper.perform_exchange(self.live, self.root, self.ready, name,
                                current or self.old, target or self.new,
                                os.getuid(), marker_uid=os.getuid(), approved_repo=None)

    def test_exchange_and_rollback_restore_exact_commits(self):
        self.perform()
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.new)
        self.assertEqual(git(self.candidate, 'rev-parse', 'HEAD'), self.old)
        self.perform(current=self.new, target=self.old)
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.old)
        self.assertEqual(git(self.candidate, 'rev-parse', 'HEAD'), self.new)

    def test_rejects_bad_names_and_hashes_without_swapping(self):
        for name in ('../candidate', '/tmp/candidate', '.candidate.bad;sh'):
            with self.assertRaises(ValueError):
                self.perform(name=name)
        with self.assertRaises(ValueError):
            self.perform(target='0' * 40)
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.old)

    def test_rejects_disabled_gate_or_unsafe_credential_mode(self):
        self.ready.write_text('disabled\n')
        with self.assertRaises(ValueError):
            self.perform()
        self.ready.write_text('atomic-v2\n')
        (self.candidate / '.env').chmod(0o644)
        with self.assertRaises(ValueError):
            self.perform()
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.old)

    def test_rejects_symlink_candidate(self):
        link = self.root / 'rollback-0123456789ab-1234567890'
        link.symlink_to(self.candidate, target_is_directory=True)
        with self.assertRaises(ValueError):
            self.perform(name=link.name)
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.old)

    def test_rejects_wrong_owner_and_unapproved_repository(self):
        with self.assertRaises(ValueError):
            helper.perform_exchange(self.live, self.root, self.ready, self.candidate.name,
                                    self.old, self.new, os.getuid() + 1,
                                    marker_uid=os.getuid(), approved_repo=None)
        with self.assertRaises(ValueError):
            helper.perform_exchange(self.live, self.root, self.ready, self.candidate.name,
                                    self.old, self.new, os.getuid(),
                                    marker_uid=os.getuid(), approved_repo=helper.APPROVED_REPO)
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.old)

    def test_post_exchange_verification_failure_restores_live_release(self):
        original = helper.git_value
        calls = 0

        def fail_after_swap(directory, *args):
            nonlocal calls
            calls += 1
            if calls == 5:
                return '0' * 40
            return original(directory, *args)

        with patch.object(helper, 'git_value', side_effect=fail_after_swap):
            with self.assertRaises(ValueError):
                self.perform()
        self.assertEqual(git(self.live, 'rev-parse', 'HEAD'), self.old)
        self.assertEqual(git(self.candidate, 'rev-parse', 'HEAD'), self.new)


if __name__ == '__main__':
    unittest.main()
