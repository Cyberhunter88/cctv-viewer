"""Guard the publication boundaries and required-check contract without extra dependencies."""
from pathlib import Path
import re
import itertools
import os
import subprocess
import unittest

ROOT = Path(__file__).resolve().parent.parent


class WorkflowContractTest(unittest.TestCase):
    def setUp(self):
        self.ci = (ROOT / ".github/workflows/ci.yml").read_text()
        self.pr = (ROOT / ".github/workflows/pr.yml").read_text()
        self.shared = (ROOT / ".github/actions/code-checks/action.yml").read_text()
        self.release = (ROOT / ".github/workflows/release.yml").read_text()

    def job(self, name, pr=False):
        return re.search(rf"^  {name}:\n.*?(?=^  [a-z][a-z-]*:|\Z)", self.pr if pr else self.ci, re.M | re.S)[0]

    def test_release_can_only_be_started_manually_on_main(self):
        triggers = self.release.split("on:\n", 1)[1].split("permissions:\n", 1)[0]
        self.assertRegex(triggers, r"(?m)^  workflow_dispatch:")
        self.assertNotRegex(triggers, r"(?m)^  (release|push|pull_request|workflow_run):")
        self.assertIn('[ "$GITHUB_REF" != refs/heads/main ]', self.release)
        # No inputs: the version comes from package.json of the current main commit.
        self.assertNotIn('inputs:', triggers)
        self.assertNotIn('inputs.', self.release)
        self.assertIn('manual_release.py auto "$GITHUB_REPOSITORY"', self.release)

    def test_release_guard_rejects_non_dispatch_and_non_main_invocations(self):
        shell = self.release.split('      - name: Nur manuell auf main ausführen\n', 1)[1]
        shell = shell.split('        run: |\n', 1)[1].split('      - uses:', 1)[0]
        shell = "\n".join(line[10:] for line in shell.splitlines())
        for event, ref in itertools.product(('workflow_dispatch', 'release', 'push'), ('refs/heads/main', 'refs/heads/feature', 'refs/tags/v1.2.3')):
            env = dict(os.environ, GITHUB_EVENT_NAME=event, GITHUB_REF=ref)
            result = subprocess.run(['bash', '-e', '-c', shell], env=env, capture_output=True)
            self.assertEqual(result.returncode == 0, event == 'workflow_dispatch' and ref == 'refs/heads/main')

    def test_pr_and_main_run_ci_but_only_main_push_may_write_images(self):
        self.assertIn('  push:\n    branches: [main]', self.ci)
        self.assertIn('  pull_request:\n    branches: [main]', self.pr)
        self.assertNotIn('  pull_request:', self.ci)
        self.assertNotIn('  push:', self.pr)
        self.assertNotIn('packages: write', self.pr)
        self.assertNotIn('  browser:', self.ci)
        self.assertNotIn('  build:', self.pr)
        self.assertNotIn('  publish-commit:', self.pr)
        self.assertNotIn('workflow_call:', self.ci + self.pr)
        for name in ('build', 'publish-commit'):
            job = self.job(name)
            self.assertIn("if: github.event_name == 'push' && github.ref == 'refs/heads/main'", job)
            self.assertIn('packages: write', job)
        self.assertNotIn('contents: write', self.ci)
        self.assertNotRegex(self.ci, r'gh release (?:create|edit)|(?m:^\s+(?:bash )?scripts/promote_image.sh\b)|:latest')

    def test_build_caches_keep_race_and_platform_outputs_separate(self):
        self.assertIn('cache-dependency-path: |\n          go.sum\n          .github/actions/code-checks/action.yml', self.shared)
        build = self.job('build')
        self.assertIn('cache-from: type=gha,scope=commit-${{ matrix.arch }}', build)
        self.assertIn('cache-to: type=gha,mode=max,scope=commit-${{ matrix.arch }}', build)

    def test_shared_checks_use_the_bounded_tool_installer(self):
        self.assertIn('run: bash scripts/install_ci_tools.sh', self.shared)
        self.assertNotIn('sudo apt-get update', self.shared)
        self.assertIn('shellcheck scripts/promote_image.sh scripts/smoke.sh scripts/build_go2rtc.sh scripts/install_ci_tools.sh', self.shared)
        self.assertIn('bash -n scripts/promote_image.sh scripts/smoke.sh scripts/install_ci_tools.sh', self.shared)

    def test_race_tests_run_unconditionally_for_pr_and_main(self):
        code = self.shared
        self.assertRegex(code, r"name: Go-Race-Tests\n      shell: bash\n      run: go test -race -timeout 8m \./\.\.\.")
        self.assertNotRegex(code, r"run: go test \./\.\.\.")

    def test_release_job_contract_matches_workflow_names_and_browser_matrix(self):
        from wait_for_commit_ci import REQUIRED_JOBS
        names = {re.search(r"^    name: (.+)$", self.job(job), re.M)[1]
                 for job in ('code-checks', 'build', 'publish-commit', 'test')}
        names.remove('Docker prüfen (${{ matrix.arch }})')
        names.update(f'Docker prüfen ({arch})' for arch in ('amd64', 'arm64'))
        browser = self.job('browser', pr=True)
        template = re.search(r"^    name: (.+)$", browser, re.M)[1]
        self.assertEqual(template, 'Browser prüfen (${{ matrix.browser }} ${{ matrix.shard }}/${{ matrix.shards }})')
        entries = re.findall(r"- \{browser: (\w+), engine: (\w+), shard: (\d), shards: (\d)\}", browser)
        self.assertEqual(len(entries), browser.count('{browser: '))
        # Every engine runs each of its shards exactly once, so no test is left out.
        for name, engine, count in (('chrome', 'chromium', 2), ('webkit', 'webkit', 3)):
            self.assertEqual([entry for entry in entries if entry[0] == name],
                             [(name, engine, str(shard), str(count)) for shard in range(1, count + 1)])
        self.assertEqual(REQUIRED_JOBS, names)
        definitions = re.findall(r"^  ([a-z][a-z-]*):$", self.ci.split("jobs:\n", 1)[1], re.M)
        self.assertEqual(set(definitions), {"code-checks", "build", "publish-commit", "test"})

    def test_required_check_covers_tests_and_main_image_publication(self):
        for pr, required in ((False, ['code-checks', 'build', 'publish-commit']),
                             (True, ['code-checks', 'test-server', 'browser'])):
            gate = self.job('test', pr=pr)
            self.assertIn('name: Anwendung prüfen', gate)
            self.assertIn('if: always()', gate)
            self.assertIn('needs: [' + ', '.join(required) + ']', gate)
        # Images are built beside the code checks, but a commit image needs both.
        self.assertNotIn('needs:', self.job('build'))
        self.assertNotIn('sha-', self.job('build'))
        self.assertIn('needs: [code-checks, build]', self.job('publish-commit'))
        self.assertIn('needs: test-server', self.job('browser', pr=True))

    def test_separate_job_builds_fresh_server_and_both_browsers_run_full_suites(self):
        self.assertNotIn("  test-server:", self.ci)
        server = self.job('test-server', pr=True)
        browser = self.job('browser', pr=True)
        self.assertIn('npm ci && npm run typecheck && npm test && npm run build', self.shared)
        self.assertNotIn('needs:', server)
        self.assertLess(server.index('npm ci && npm run build'), server.index('go build -o bin/cctv ./cmd/cctv'))
        self.assertIn('sh scripts/build_go2rtc.sh bin/go2rtc', server)
        self.assertIn('go build -o bin/cctv ./cmd/cctv', server)
        self.assertIn('name: browser-test-server', server)
        self.assertNotIn("if: github.event_name", server)
        self.assertNotIn("Browser-Testserver bauen", self.job("code-checks"))
        upload = server.split('      - uses: actions/upload-artifact@', 1)[1]
        self.assertNotIn("if: github.event_name", upload)
        self.assertIn('ref: ${{ github.sha }}', server)
        self.assertIn('ref: ${{ github.sha }}', browser)
        self.assertIn('bash scripts/install_browser_ci_tools.sh ${{ matrix.browser }}', browser)
        installer = (ROOT / 'scripts/install_browser_ci_tools.sh').read_text()
        self.assertIn('playwright install-deps "$browser"', installer)
        self.assertIn('APT_CONFIG="$config"', installer)
        self.assertIn('https://archive.ubuntu.com/ubuntu/', installer)
        self.assertIn('https://security.ubuntu.com/ubuntu/', installer)
        self.assertIn('timeout 240s', installer)
        self.assertIn('apt-get install -y --download-only --no-install-recommends ffmpeg', installer)
        self.assertIn('apt-get install -y --no-install-recommends ffmpeg', installer)
        self.assertIn('run: npm run test:browser -- --shard=${{ matrix.shard }}/${{ matrix.shards }}', browser)
        self.assertIn('browser-test-results-${{ matrix.browser }}-${{ matrix.shard }}', browser)
        config = (ROOT / 'playwright.config.ts').read_text()
        self.assertIn('globalTimeout:12*60*1000', config)

    def test_required_check_cannot_succeed_after_any_failed_prerequisite(self):
        for pr, required in ((False, ('CODE_RESULT', 'BUILD_RESULT', 'PUBLISH_RESULT')),
                             (True, ('CODE_RESULT', 'SERVER_RESULT', 'BROWSER_RESULT'))):
            shell = self.job('test', pr=pr).split('        run: |\n', 1)[1]
            shell = "\n".join(line[10:] for line in shell.splitlines())
            for values in itertools.product(('success', 'failure', 'skipped', 'cancelled'), repeat=len(required)):
                result = subprocess.run(['bash', '-e', '-c', shell],
                                        env=dict(os.environ, GITHUB_STEP_SUMMARY=os.devnull, GITHUB_SHA='a'*40, **dict(zip(required, values))), capture_output=True)
                self.assertEqual(result.returncode == 0, all(value == 'success' for value in values),
                                 (pr, values, result.stderr))

    def test_pr_and_main_share_code_validation_steps(self):
        main = self.job('code-checks')
        pr = self.job('code-checks', pr=True)
        for check in ('npm ci && npm run typecheck && npm test && npm run build',
                      'go vet ./...', 'go test -race -timeout 8m ./...',
                      "python3 -m unittest discover -s scripts -p 'test_*.py'",
                      '"$RUNNER_TEMP/actionlint"', 'shellcheck scripts/promote_image.sh scripts/smoke.sh'):
            self.assertIn(check, self.shared)
        for job in (main, pr):
            self.assertIn('uses: ./.github/actions/code-checks', job)
            self.assertNotIn('go test -race', job)

    def test_architecture_smoke_precedes_evidence_upload_and_uses_digest(self):
        job = self.job('build')
        self.assertIn('runner: ubuntu-24.04-arm', job)
        self.assertIn('runner: ubuntu-24.04', job)
        self.assertIn('steps.image.outputs.digest', job)
        self.assertIn('cache-from: type=gha', job)
        self.assertIn("if: steps.source.outputs.exists != 'true'", job)
        self.assertLess(job.index('./scripts/smoke.sh'), job.index('image_registry.py record'))
        self.assertLess(job.index('image_registry.py record'), job.index('actions/upload-artifact@'))
        self.assertIn('commit-image-proof-', self.job('publish-commit'))

    def test_release_never_builds_and_publishes_official_release_last(self):
        self.assertNotIn('build-push-action', self.release)
        self.assertNotIn('docker build ', self.release)
        self.assertLess(self.release.index('CHECK_ONLY=true'), self.release.index('gh release create'))
        self.assertLess(self.release.index('args=('), self.release.index('name: Geprüftes Multiarch-Image'))
        self.assertIn('--generate-notes --draft --latest=false', self.release)
        self.assertLess(self.release.index('manual_release.py assets'), self.release.index('gh release edit'))
        self.assertIn('cancel-in-progress: false', self.release)
        self.assertIn('commit-image-proof-$CI_RUN_ATTEMPT', self.release)
        self.assertIn('DOCKER_CONFIG="$RUNNER_TEMP/anonymous-docker" docker pull "$IMAGE@$digest"', self.release)

    def test_ci_publishes_only_to_the_separate_build_package(self):
        self.assertIn('echo "image=ghcr.io/${GITHUB_REPOSITORY,,}-builds"', self.shared)
        self.assertIn('echo "image=ghcr.io/${GITHUB_REPOSITORY,,}"', self.release)
        self.assertIn('docker pull "$source_image@$digest"', self.release)
        self.assertIn('skopeo', self.release)
        self.assertLess(self.release.index('name: Geprüftes Multiarch-Image'),
                        self.release.index('name: Öffentlichen Release-Download prüfen'))
        self.assertLess(self.release.index('name: Öffentlichen Release-Download prüfen'),
                        self.release.index('manual_release.py assets'))

    def test_aliases_wait_for_download_and_assets_and_use_canonical_release(self):
        self.assertIn('release: ${{ steps.meta.outputs.release }}', self.release)
        self.assertNotIn('release: ${{ inputs.version }}', self.release)
        self.assertIn("VERSION_ONLY: 'true'", self.release)
        final = self.release.index('name: Versions-Aliases nach Download und Assets freigeben')
        self.assertLess(self.release.index('manual_release.py assets'), final)
        self.assertLess(final, self.release.index('gh release edit'))

    def test_cleanup_is_explicit_manual_and_serialized_with_release(self):
        cleanup = (ROOT / '.github/workflows/cleanup-images.yml').read_text()
        self.assertIn('workflow_dispatch:', cleanup)
        self.assertNotRegex(cleanup, r'(?m)^  (push|pull_request|schedule|workflow_run):')
        self.assertIn("if: github.ref == 'refs/heads/main'", cleanup)
        self.assertIn('default: false', cleanup)
        self.assertIn('group: docker-publication', cleanup)
        self.assertIn('cancel-in-progress: false', cleanup)
        self.assertIn('--delete-version-id', cleanup)
        self.assertIn('ghcr-cleanup-plan', cleanup)
        self.assertIn('actions: read', cleanup)

    def test_only_needed_workflows_exist(self):
        names = sorted(path.name for path in (ROOT / '.github/workflows').glob('*.yml'))
        self.assertEqual(names, ['ci.yml', 'cleanup-images.yml', 'housekeeping.yml', 'pr.yml', 'release.yml'])
        self.assertNotIn('concurrency:\n  group: ci-${{ github.run_id }}', self.ci)

    def test_release_ends_with_non_blocking_cleanup_after_successful_publication(self):
        job = self.release.split('\n  cleanup:\n', 1)[1]
        self.assertIn('needs: [prepare, publish]', job)
        self.assertIn("if: needs.publish.result == 'success'", job)
        self.assertIn('continue-on-error: true', job)
        self.assertIn('--delete-candidates', job)
        self.assertIn('--ignore-run-id "$GITHUB_RUN_ID"', job)
        self.assertIn('--build-package', job)
        # Runs and caches are left to the daily housekeeping workflow.
        self.assertNotIn('scripts/housekeeping.py', job)
        self.assertIn('actions: read', job)
        self.assertNotIn('actions: write', job)
        self.assertNotIn('contents: write', job)
        self.assertNotIn('needs: cleanup', self.release)

    def test_daily_housekeeping_only_touches_runs_and_caches(self):
        text = (ROOT / '.github/workflows/housekeeping.yml').read_text()
        self.assertIn("if: github.ref == 'refs/heads/main'", text)
        self.assertIn('actions: write', text)
        self.assertIn('pull-requests: read', text)
        self.assertNotIn('pull-requests: write', text)
        self.assertNotIn('packages:', text)
        self.assertNotIn('contents: write', text)
        self.assertIn("cron: '41 4 * * *'", text)

    def test_caches_hold_results_not_redundant_copies(self):
        browser = self.job('browser', pr=True)
        self.assertNotIn('restore-keys:', browser)
        self.assertNotIn("hashFiles('package-lock.json')", browser)
        cache = browser.split('      - name: Playwright Cache\n', 1)[1].split('\n      - ', 1)[0]
        self.assertIn("if: matrix.browser == 'webkit'", cache)
        self.assertIn('key: playwright-webkit-${{ runner.os }}-${{ steps.playwright-version.outputs.version }}', cache)
        dockerfile = (ROOT / 'Dockerfile').read_text()
        self.assertIn('RUN --mount=type=cache,target=/root/.npm npm ci', dockerfile)
        self.assertEqual(dockerfile.count('--mount=type=cache,target=/root/.cache/go-build'), 2)
        self.assertIn('--mount=type=cache,target=/go/pkg/mod', dockerfile)

    def test_release_reports_all_mutating_step_outcomes_even_on_failure(self):
        from workflow_summary import STAGES
        for identifier, _ in STAGES:
            self.assertIn('- id: ' + identifier, self.release)
        self.assertIn('if: always()', self.release)
        self.assertIn('RELEASE_STEPS: ${{ toJSON(steps) }}', self.release)

    def test_cached_actionlint_is_verified_before_execution(self):
        shared = self.shared
        self.assertIn('key: actionlint-Linux-X64-1.7.12-', shared)
        self.assertLess(shared.index('sha256sum --check'), shared.index('tar -xzf'))
        self.assertLess(shared.index('tar -xzf'), shared.index('"$RUNNER_TEMP/actionlint"'))

    def test_every_third_party_action_is_pinned_to_a_commit(self):
        for workflow in [self.shared, *(path.read_text() for path in (ROOT / ".github/workflows").glob("*.yml"))]:
            for action in re.findall(r'uses: (\S+)', workflow):
                if action.startswith('./'):
                    self.assertTrue((ROOT / action / 'action.yml').is_file())
                else:
                    self.assertRegex(action, r'^[^@]+@[a-f0-9]{40}$')


if __name__ == '__main__':
    unittest.main()
