"""docs/agents/pipeline.json decides which steps a change has to pass before its merge."""
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / ".agents/skills/pipeline"))
from land import needs  # noqa: E402

RULES = json.loads((ROOT / "docs/agents/pipeline.json").read_text(encoding="utf-8"))


class PipelineRulesTest(unittest.TestCase):
    def test_steps_follow_the_change(self):
        for paths, steps in ((["docs/design/interface.md", "README.md"], []),
                             (["docs/design/interface.md", "docs/agents/testing.md"], ["review"]),
                             ([".agents/skills/pr/SKILL.md"], ["review"]), (["AGENTS.md"], ["review"]),
                             (["CLAUDE.md"], ["review"]), (["apps/web/AGENTS.override.md"], ["review"]),
                             (["package-lock.json"], ["review", "verify"]),
                             (["tools/deploy.py", "tests/deploy-stand.py"], ["review"]),
                             (["docs/design/feature-checks/70.json"], ["review"]), ([], ["review"]),
                             (["README.md", "apps/web/home.ts"], ["review", "verify"]),
                             (["apps/server/modules/access/migrations/200-new.sql"], ["review", "verify"]),
                             (["packages/contracts/README.md"], ["review"])):
            with self.subTest(paths):
                self.assertEqual(needs(paths, RULES), steps)


if __name__ == "__main__":
    unittest.main()
