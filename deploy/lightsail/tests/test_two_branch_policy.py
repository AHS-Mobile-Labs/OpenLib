from pathlib import Path
import importlib.util
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[3]
DEPLOY_WORKFLOW = ROOT / '.github' / 'workflows' / 'deploy-production-lightsail.yml'
CI_WORKFLOW = ROOT / '.github' / 'workflows' / 'code-coverage.yml'
PROMOTE_WORKFLOW = ROOT / '.github' / 'workflows' / 'promote-to-production.yml'
DEPLOY_SCRIPT = ROOT / 'deploy' / 'lightsail' / 'deploy-production.sh'
HELPER_PATH = ROOT / 'deploy' / 'lightsail' / 'atomic-exchange.py'

spec = importlib.util.spec_from_file_location('openlib_atomic_exchange_policy', HELPER_PATH)
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)


class TwoBranchPolicyTests(unittest.TestCase):
    def test_deploy_workflow_targets_only_release_branch(self):
        text = DEPLOY_WORKFLOW.read_text()
        self.assertIn('branches:\n      - release/lightsail-production', text)
        self.assertNotIn('pull_request:', text)
        self.assertIn("github.ref == 'refs/heads/release/lightsail-production'", text)
        self.assertIn("github.event_name != 'pull_request'", text)
        self.assertIn("vars.PRODUCTION_DEPLOY_V2_READY == 'atomic-v2'", text)

    def test_main_ci_workflow_validates_without_deploying(self):
        text = CI_WORKFLOW.read_text()
        self.assertIn('branches:\n      - main', text)
        self.assertNotIn('deploy-production', text)

    def test_promotion_workflow_uses_pr_from_main(self):
        text = PROMOTE_WORKFLOW.read_text()
        self.assertIn('workflow_dispatch:', text)
        self.assertIn("github.ref == 'refs/heads/main'", text)
        self.assertIn('gh pr create', text)
        self.assertIn('--base release/lightsail-production', text)
        self.assertIn('--head main', text)
        self.assertIn('isCrossRepository', text)
        self.assertIn('select(.isCrossRepository | not)', text)

    def test_promotion_jq_filter_ignores_fork_prs(self):
        import json
        import shutil
        jq_bin = shutil.which('jq')
        if not jq_bin:
            self.skipTest('jq binary not installed')
        jq_expr = '[.[] | select(.isCrossRepository | not)] | .[0].url // ""'
        fork_only = json.dumps([{'url': 'https://github.com/fork/OpenLib/pull/1', 'isCrossRepository': True}])
        res_fork = subprocess.run([jq_bin, '-r', jq_expr], input=fork_only, capture_output=True, text=True, check=True)
        self.assertEqual(res_fork.stdout.strip(), '')

        with_official = json.dumps([
            {'url': 'https://github.com/fork/OpenLib/pull/1', 'isCrossRepository': True},
            {'url': 'https://github.com/AHS-Mobile-Labs/OpenLib/pull/40', 'isCrossRepository': False},
        ])
        res_official = subprocess.run([jq_bin, '-r', jq_expr], input=with_official, capture_output=True, text=True, check=True)
        self.assertEqual(res_official.stdout.strip(), 'https://github.com/AHS-Mobile-Labs/OpenLib/pull/40')

    def test_readme_documents_explicit_fetch_refspec_and_tracking_verification(self):
        readme = (ROOT / 'deploy' / 'lightsail' / 'README.md').read_text()
        self.assertIn("config --get-all remote.origin.fetch", readme)
        self.assertIn("'+refs/heads/release/lightsail-production:refs/remotes/origin/release/lightsail-production'", readme)
        self.assertIn("show-ref --verify refs/remotes/origin/release/lightsail-production", readme)

    def test_deploy_script_and_helper_enforce_release_branch(self):
        script_text = DEPLOY_SCRIPT.read_text()
        self.assertIn('branch --show-current)" = release/lightsail-production', script_text)
        self.assertIn('--single-branch --branch release/lightsail-production', script_text)
        self.assertEqual(helper.APPROVED_BRANCH, 'release/lightsail-production')

    def test_atomic_helper_rejects_main_branch_checkout(self):
        with tempfile.TemporaryDirectory(prefix='openlib-branch-policy-') as tmp:
            repo = Path(tmp) / 'repo'
            repo.mkdir()
            subprocess.run(['git', 'init', '-q', '-b', 'main', str(repo)], check=True)
            subprocess.run(['git', '-C', str(repo), 'config', 'user.email', 'test@example.invalid'], check=True)
            subprocess.run(['git', '-C', str(repo), 'config', 'user.name', 'Test'], check=True)
            subprocess.run(['git', '-C', str(repo), 'remote', 'add', 'origin', helper.APPROVED_REPO], check=True)
            (repo / 'README.md').write_text('test\n')
            subprocess.run(['git', '-C', str(repo), 'add', 'README.md'], check=True)
            subprocess.run(['git', '-C', str(repo), 'commit', '-q', '-m', 'init'], check=True)
            sha = subprocess.run(['git', '-C', str(repo), 'rev-parse', 'HEAD'], check=True, capture_output=True, text=True).stdout.strip()
            import os
            with self.assertRaisesRegex(ValueError, 'branch is invalid'):
                helper.verify_git(repo, sha, os.getuid(), os.getgid())


if __name__ == '__main__':
    unittest.main()
