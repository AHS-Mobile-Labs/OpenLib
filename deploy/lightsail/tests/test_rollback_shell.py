from pathlib import Path
import subprocess
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / 'deploy-production.sh'


class RollbackShellTests(unittest.TestCase):
    def run_case(self, initial, swap_ok=True, operation='deploy-production'):
        source = SCRIPT.read_text()
        function = 'rollback() {' + source.split('rollback() {', 1)[1].split("\ntrap 'result=", 1)[0]
        harness = f'''
set -euo pipefail
current=1111111111111111111111111111111111111111
expected=2222222222222222222222222222222222222222
live=/unused
ecosystem=/unused
result_rollback_name=rollback-111111111111-1234567890
release_root=/unused
operation={operation}
candidate=/unused/rollback-222222222222-1234567890
state={initial}
release_git() {{ printf '%s\\n' "$state"; }}
swap_dirs() {{ printf 'source=%s\\n' "$2"; if [[ {str(swap_ok).lower()} == false ]]; then return 1; fi; state=$current; }}
pm2() {{ :; }}
check_health() {{ :; }}
{function}
rollback
printf 'final=%s\\n' "$state"
'''
        return subprocess.run(['bash', '-c', harness], capture_output=True, text=True)

    def test_unchanged_live_does_not_attempt_reverse_exchange(self):
        result = self.run_case('1111111111111111111111111111111111111111', swap_ok=False)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('final=1111111111111111111111111111111111111111', result.stdout)

    def test_applied_exchange_is_reversed_and_verified(self):
        result = self.run_case('2222222222222222222222222222222222222222')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('final=1111111111111111111111111111111111111111', result.stdout)

    def test_failed_reverse_exchange_is_reported(self):
        result = self.run_case('2222222222222222222222222222222222222222', swap_ok=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Reverse exchange failed', result.stderr)

    def test_interrupted_rollback_uses_original_retained_directory(self):
        result = self.run_case('2222222222222222222222222222222222222222',
                               operation='rollback-production')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('source=rollback-222222222222-1234567890', result.stdout)

    def test_unknown_live_state_is_reported(self):
        result = self.run_case('3333333333333333333333333333333333333333')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('state is unknown', result.stderr)

    def test_interrupted_rollback_missing_original_directory_is_reported(self):
        result = self.run_case('2222222222222222222222222222222222222222',
                               operation='rollback-production', swap_ok=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Reverse exchange failed', result.stderr)


if __name__ == '__main__':
    unittest.main()
