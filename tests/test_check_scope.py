"""tools/checks/scope.py: what a change needs before its merge, and what the last job accepts."""
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SCOPE = ROOT / "tools/checks/scope.py"
WORKFLOW = (ROOT / ".github/workflows/harness.yml").read_text(encoding="utf-8")

PRODUCT = {"code", "stand", "commerce", "learning-video", "editorial", "course-release", "club-tariffs", "club-agreements",
           "author-acceptance"}
HEAVY = PRODUCT | {"stand-rules", "rehearsal", "backup-restore", "release", "receive-release"}
CONTROL = {"stand-control"}
# Everything a change can need. A full run adds what is only watched at night.
CHANGE = HEAVY | CONTROL | {"deploy"}
FULL = CHANGE | {"interface"}
IMAGE = {"release", "receive-release"}


def choose(folder, *args):
    run = subprocess.run([sys.executable, SCOPE, "choose", *args], cwd=folder, check=True, capture_output=True, text=True)
    outputs = dict(line.split("=", 1) for line in run.stdout.splitlines())
    return outputs["route"], set(json.loads(outputs["jobs"]))


class ScopeTest(unittest.TestCase):
    def scope(self, change):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)

            def git(*args):
                return subprocess.run(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", *args],
                                      cwd=root, check=True, capture_output=True, text=True).stdout.strip()

            def write(path, text="text\n"):
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_text(text)

            git("init", "-q")
            write("apps/web/page.ts", "export const page = 1;\n" * 20)
            write("docs/a.md")
            git("add", ".")
            git("commit", "-qm", "base")
            base = git("rev-parse", "HEAD")
            change(root, write)
            git("add", "-A")
            git("commit", "-qm", "change", "--allow-empty")
            route, jobs = choose(root, "--event", "pull_request", "--base", base)
            self.assertEqual(route, "change")
            return jobs

    def files(self, *paths):
        return self.scope(lambda _, write: [write(path, "new\n") for path in paths])

    def test_documents_and_agent_instructions_leave_the_product_alone(self):
        for path in ("docs/a.md", "docs/design/Макет.md", "README.md", "AGENTS.md", "CLAUDE.md", "docs/agents/pipeline.json",
                     ".agents/skills.lock.json", ".agents/skills/pipeline/land.py", ".agents/skills/pr/SKILL.md", ".claude/settings.json"):
            with self.subTest(path):
                self.assertEqual(self.files(path), set())

    def test_application_takes_the_ordinary_route(self):
        for path in ("apps/web/assets/buyer.css", "docs/design/feature-checks/70.json", "packages/contracts/README.md",
                     "apps/server/modules/commerce/index.ts", "tests/commerce-stand.py", "tools/checks/boundaries.mjs",
                     "tests/interface.browser.mjs", "docs/agents-notes.txt", "apps/web/.agents/page.ts"):
            with self.subTest(path):
                self.assertEqual(self.files("docs/a.md", ".agents/skills/pr/SKILL.md", path), PRODUCT)

    def test_infrastructure_adds_heavy_checks(self):
        for path in ("compose.release.yaml", ".node-version", "tools/scenarios/runtime.mjs", "apps/server/modules/transfer/index.ts",
                     "packages/contracts/telegram.ts", "packages/runtime/telegram-relay.ts",
                     "packages/contracts/transfer.ts", "apps/server/transfer.ts", "apps/server/modules/access/adapters/transfer.ts",
                     "apps/server/modules/materials/adapters/objects.ts", "tests/backup-stand.py", "tests/release_drafts.py",
                     "tests/previous-release-stand.py", "tests/previous_release.py", "tests/deploy-stand.py"):
            with self.subTest(path):
                self.assertLessEqual(HEAVY, self.files("apps/web/page.ts", path))

    def test_what_heavy_checks_share_with_the_ordinary_ones_adds_them(self):
        for path in ("tests/cabinet_fixture.py", "tests/identity_fixture.py", "tests/club_terms_fixture.py", "tests/support_bank_fixture.py",
                     "tests/commerce-bank-fixture.mjs", "tests/community-provider-fixture.mjs", "tests/video-provider-fixture.mjs",
                     "tests/commerce-profile.py", "tests/community-profile.py", "tests/bank_server.py", "tests/community_purchase.py",
                     "tests/controlled_evidence.py", "tests/approved_message.py", "tests/stand_browser.py", "tests/club_tariff_browser.py",
                     "tests/video-playback-stand.py"):
            with self.subTest(path):
                self.assertEqual(self.files(path), HEAVY)

    def test_the_choice_of_checks_is_not_proved_by_its_own_choice(self):
        for name in ("scope", "proof", "night_issue", "github_api"):
            with self.subTest(name):
                self.assertEqual(self.files(f"tools/checks/{name}.py"), CHANGE)

    def test_the_installer_adds_its_rehearsal(self):
        for paths, jobs in ((("Dockerfile", "compose.yaml", "stand", ".github/workflows/harness.yml", "tools/migrate.sh",
                                "tools/release_bundle.py", "tools/docker_retry.py"), CHANGE),
                              (("tools/deploy_server.py", "tests/deploy_fixture.py", "tests/publish-image.py"), HEAVY | {"deploy"}),
                              (("tools/backup.py", "tests/stand-lifecycle.py", "apps/server/modules/access/migrations/200-new.sql"), HEAVY | CONTROL),
                              (("package-lock.json", "apps/server/worker.ts", "apps/telegram/bot.ts"), HEAVY)):
            for path in paths:
                with self.subTest(path):
                    self.assertEqual(self.files(path), jobs)

    def test_the_control_of_the_stand_is_checked_when_the_stand_or_its_data_change(self):
        # The copy of real data is loaded under the migrations of the branch, and its backup is read by tools/backup.py.
        for path in ("stand", "compose.yaml", "compose.light.yaml", "Dockerfile", ".dockerignore", "tools/stand_data.py", "tools/stand_data_rules.py",
                     "tools/stand_recording/stand-in.mp4", "tools/backup.py", "tools/docker_retry.py", "tools/migrate.sh", "tools/release_bundle.py",
                     "apps/server/modules/stand/local-roles.ts", "apps/server/modules/access/migrations/200-new.sql",
                     "tests/stand-data-load.py", "tests/stand-data.py", ".github/workflows/harness.yml"):
            with self.subTest(path):
                self.assertLessEqual(CONTROL, self.files(path))
        for path in ("apps/web/page.ts", "apps/server/modules/commerce/index.ts", "apps/telegram/bot.ts", "apps/server/worker.ts",
                     "package-lock.json", "tools/deploy_server.py", "tests/backup-stand.py"):
            with self.subTest(path):
                self.assertFalse(CONTROL & self.files(path))

    def test_changed_code_never_skips_its_own_check(self):
        # Money, access, personal data, migrations, backup and the return of a version. The names are those of the jobs that catch the break.
        for path, needed in (
                ("apps/server/modules/commerce/adapters/renewals.ts", {"commerce", "club-tariffs", "club-agreements", "stand"}),
                ("tests/club-renewals-stand.py", {"commerce"}),
                ("tests/commerce-bank-fixture.mjs", {"commerce", "club-tariffs", "club-agreements"}),
                ("packages/contracts/author-api.ts", {"editorial", "author-acceptance"}),
                ("docs/design/author-operations.json", {"editorial", "author-acceptance"}),
                ("tests/author_evidence.py", {"editorial", "learning-video", "author-acceptance"}),
                ("packages/contracts/commerce.ts", {"code", "commerce", "club-tariffs", "club-agreements"}),
                ("apps/server/modules/access/adapters/club.ts", {"commerce", "stand", "learning-video"}),
                ("apps/server/modules/identity/index.ts", {"stand", "commerce", "club-tariffs"}),
                ("apps/server/combine-accounts.ts", {"club-tariffs"}),
                ("apps/server/modules/commerce/migrations/200-new.sql", {"commerce", "stand", "stand-rules", "stand-control", "backup-restore", "rehearsal"}),
                ("tools/migrate.sh", {"stand-rules", "stand-control", "backup-restore", "rehearsal", "deploy"}),
                ("tools/stand_data_rules.py", {"stand-rules", "stand-control"}),
                ("tests/stand-data.py", {"stand-rules"}),
                ("tools/backup.py", {"backup-restore", "stand-control"}),
                ("tools/reliability.py", {"backup-restore"}),
                ("tests/backup-contract.py", {"backup-restore"}),
                ("tests/reliability-contract.py", {"backup-restore"}),
                ("tests/recovery_player.py", {"backup-restore"}),
                ("tools/deploy.py", {"deploy", "release"}),
                ("tools/deploy_migrations.py", {"deploy", "release"}),
                ("tests/deploy-stand.py", {"deploy"}),
                ("tools/checks/live.py", {"deploy"}),
                ("apps/web/release-ingress.ts", {"release", "deploy"}),
                ("tools/release.py", {"release", "receive-release", "deploy"})):
            with self.subTest(path):
                self.assertLessEqual(needed, self.files("docs/a.md", path))

    def test_removed_infrastructure_is_still_heavy(self):
        def move(root, _):
            (root / "tools").mkdir()
            (root / "apps/web/page.ts").rename(root / "tools/page.ts")
        self.assertEqual(self.scope(move), HEAVY)

    def test_code_moved_into_documents(self):
        self.assertEqual(self.scope(lambda root, _: (root / "apps/web/page.ts").rename(root / "docs/page.md")), PRODUCT)

    def test_an_empty_change_and_a_manual_run_are_checked_in_full(self):
        self.assertEqual(self.scope(lambda *_: None), CHANGE)
        self.assertEqual(choose(ROOT, "--event", "workflow_dispatch"), ("full", FULL))
        self.assertEqual(choose(ROOT, "--event", "pull_request"), ("full", FULL))


class WorkflowTest(unittest.TestCase):
    """What the other checks take for granted about harness.yml."""

    def test_the_table_knows_every_job(self):
        jobs = set(re.findall(r"^  ([\w-]+):$", WORKFLOW.split("\njobs:\n")[1], re.MULTILINE))
        self.assertEqual(jobs - {"scope", "result", "publish"}, FULL)

    def test_every_checkout_takes_the_head_of_the_pull_request(self):
        # Without `ref` GitHub gives the merge it prepared, and the green run would prove a tree that main never gets.
        # Another revision may only stand beside the checked one, in a folder of its own.
        steps = re.findall(r"^      - uses: actions/checkout@.*\n((?:        .*\n)*)", WORKFLOW, re.MULTILINE)
        self.assertEqual(len(steps), WORKFLOW.count("actions/checkout@"))
        for step in steps:
            with self.subTest(step):
                self.assertTrue("ref: ${{ github.event.pull_request.head.sha || github.sha }}\n" in step
                                or ("ref: " in step and "path: " in step))


class ResultTest(unittest.TestCase):
    """The last job is the only one a merge and a release wait for."""

    def result(self, route, chosen, **changes):
        needs = {"scope": {"result": "success", "outputs": {"route": route, "jobs": json.dumps(sorted(chosen))}}}
        needs |= {job: {"result": "success" if job in chosen else "skipped", "outputs": {}} for job in FULL}
        for job, change in changes.items():
            needs[job.replace("_", "-")].update(change)
        return self.verdict(needs)

    def verdict(self, needs):
        run = subprocess.run([sys.executable, SCOPE, "result"], env={"RESULTS": json.dumps(needs), "PYTHONIOENCODING": "utf-8"},
                             capture_output=True, text=True)
        self.assertNotIn("Traceback", run.stderr)
        return run.returncode == 0, run.stdout + run.stderr

    def test_every_route_accepts_its_own_skips(self):
        for route, chosen in (("change", set()), ("change", PRODUCT), ("change", HEAVY), ("change", CHANGE),
                              ("full", FULL), ("image", IMAGE), ("idle", set())):
            with self.subTest(route, chosen=chosen):
                self.assertTrue(self.result(route, chosen)[0])

    def test_a_chosen_job_has_to_succeed(self):
        for outcome in ("skipped", "failure", "cancelled"):
            for route, chosen, job in (("change", PRODUCT, "commerce"), ("full", FULL, "deploy"), ("image", IMAGE, "receive_release")):
                with self.subTest(outcome, route=route):
                    passed, text = self.result(route, chosen, **{job: {"result": outcome}})
                    self.assertFalse(passed)
                    self.assertIn(job.replace("_", "-"), text)

    def test_a_job_outside_the_route_may_only_be_skipped(self):
        for outcome in ("success", "failure", "cancelled"):
            with self.subTest(outcome):
                self.assertFalse(self.result("image", IMAGE, deploy={"result": outcome})[0])

    def test_the_choice_itself_has_to_succeed(self):
        for outcome in ("failure", "cancelled", "skipped"):
            with self.subTest(outcome):
                self.assertFalse(self.result("idle", set(), scope={"result": outcome})[0])

    def test_a_missing_or_foreign_choice_is_refused(self):
        for outputs in ({}, {"route": "idle"}, {"jobs": "[]"}, {"route": "idle", "jobs": ""}, {"route": "idle", "jobs": "null"},
                        {"route": "other", "jobs": "[]"}, {"route": "full", "jobs": "[]"}, {"route": "image", "jobs": "[]"},
                        {"route": "change", "jobs": '["unknown"]'}):
            with self.subTest(outputs):
                self.assertFalse(self.result("idle", set(), scope={"outputs": outputs})[0])
        self.assertFalse(self.verdict({})[0])

    def test_the_last_job_waits_for_exactly_the_known_jobs(self):
        needs = {"scope": {"result": "success", "outputs": {"route": "idle", "jobs": "[]"}}}
        needs |= {job: {"result": "skipped"} for job in FULL}
        self.assertTrue(self.verdict(needs)[0])
        self.assertFalse(self.verdict({job: value for job, value in needs.items() if job != "deploy"})[0])
        self.assertFalse(self.verdict(needs | {"forgotten": {"result": "skipped"}})[0])


if __name__ == "__main__":
    unittest.main()
