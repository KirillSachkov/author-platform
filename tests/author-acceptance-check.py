"""Exercise release evidence with small synthetic reports, including refusals."""

from copy import deepcopy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from author_evidence import assess, collect


revision = "a" * 40
preview = "material_draft.video_preview"


def report(source, *items):
    return dict(revision=revision, provider="controlled", source=source, actions=list(items))


class AuthorEvidence(unittest.TestCase):
    def setUp(self):
        names = [
            "author_context",
            "material_draft.video_status",
            preview,
            "programme.syncVideoPrivacy",
        ]
        self.inventory = dict(
            revision=revision,
            passed=True,
            actions=names,
            api=names.copy(),
            routes={"/author": names[1:]},
            programmatic={"author_context": "Контекст"},
        )
        self.reports = [
            report("mcp", dict(command="author_context", status=200)),
            report(
                "playback",
                dict(command="material_draft.video_status", status=200),
                dict(command=preview, status=409, error="viewer_session_unverified"),
            ),
            report("privacy", dict(command="programme.syncVideoPrivacy", status=200)),
        ]

    def test_require_the_named_report_once_per_source(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "author-inventory.json").write_text(json.dumps(self.inventory))
            for report in self.reports:
                name = "author-actions-" + report["source"] + ".json"
                (root / name).write_text(json.dumps(report))
            self.assertEqual(collect(root, revision, local=True)["blocked"], [preview])
            with self.assertRaises(ValueError):
                collect(root, revision)
            nested = root / "older"
            nested.mkdir()
            duplicate = nested / "author-actions-playback.json"
            duplicate.write_text(json.dumps(self.reports[1]))
            with self.assertRaises(ValueError):
                collect(root, revision, local=True)
            duplicate.unlink()
            for index in (0, 1):
                name = "author-actions-" + self.reports[index]["source"] + ".json"
                (root / name).write_text(json.dumps(self.reports[1 - index]))
            with self.assertRaises(ValueError):
                collect(root, revision, local=True)

    def test_require_the_actual_artifact_for_each_report(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            editorial = root / "editorial" / ("stand-" + revision)
            folders = [editorial, root / "playback", root / "progress"]
            for parent in folders:
                parent.mkdir(parents=True)
            (editorial / "author-inventory.json").write_text(json.dumps(self.inventory))
            for parent, report in zip(folders, self.reports):
                path = parent / ("author-actions-" + report["source"] + ".json")
                path.write_text(json.dumps(report))
            self.assertEqual(collect(root, revision)["blocked"], [preview])
            for file in list(root.rglob("*.json")):
                with self.subTest(file=file.name):
                    wrong = "progress" if file.parent.name == "playback" else "playback"
                    moved = file.rename(root / wrong / file.name)
                    with self.assertRaises(ValueError):
                        collect(root, revision)
                    moved.rename(file)

    def test_reject_coverage_claims_from_unrelated_scenarios(self):
        mcp, playback, privacy = self.reports
        playback["actions"].append(privacy["actions"].pop())
        with self.assertRaises(ValueError):
            assess(revision, self.inventory, self.reports)
        privacy["actions"].append(playback["actions"].pop())
        mcp["actions"].append(playback["actions"].pop(0))
        with self.assertRaises(ValueError):
            assess(revision, self.inventory, self.reports)

    def test_denial_is_checked_but_not_accepted(self):
        result = assess(revision, self.inventory, self.reports)
        self.assertEqual(result["available"], 3)
        self.assertEqual(result["blocked"], [preview])
        self.assertEqual(result["actions"][preview]["issue"], 64)
        self.assertEqual(result["actions"][preview]["status"], 409)
        self.assertEqual(result["actions"]["author_context"]["channel"], "MCP")
        self.assertEqual(result["actions"]["programme.syncVideoPrivacy"]["channel"], "API")
        self.assertEqual(result["revision"], revision)
        self.assertNotIn("passed", result)

    def test_refuse_mixed_revisions_and_profiles(self):
        for entry in [self.inventory, *self.reports]:
            with self.subTest(entry=entry.get("source")):
                entry["revision"] = "b" * 40
                with self.assertRaises(ValueError):
                    assess(revision, self.inventory, self.reports)
                entry["revision"] = revision
        self.reports[0]["provider"] = "external"
        with self.assertRaises(ValueError):
            assess(revision, self.inventory, self.reports)

    def test_inventory_cannot_substitute_for_observation(self):
        for reports in [self.reports[:-1], self.reports * 2]:
            with self.assertRaises(ValueError):
                assess(revision, self.inventory, reports)
        for replacement in [
            [],
            [dict(command="sales.offers", status=200)],
            self.reports[0]["actions"] * 2,
        ]:
            with self.subTest(replacement=replacement):
                cases = deepcopy(self.reports)
                cases[0]["actions"] = replacement
                with self.assertRaises(ValueError):
                    assess(revision, self.inventory, cases)

    def test_refuse_route_or_schema_mismatch(self):
        for changes in [dict(passed=False), dict(api=[]), dict(routes={}), dict(programmatic={})]:
            with self.assertRaises(ValueError):
                assess(revision, {**self.inventory, **changes}, self.reports)

    def test_refuse_any_unexpected_error_or_unsupported_claim(self):
        for code, reason in [
            (403, "permission_required"),
            (409, "other"),
            (200, None),
            (503, None),
        ]:
            claims = deepcopy(self.reports)
            claims[1]["actions"][1] = dict(command=preview, status=code, error=reason)
            with self.assertRaises(ValueError):
                assess(revision, self.inventory, claims)
        self.reports[0]["actions"][0]["status"] = 403
        with self.assertRaises(ValueError):
            assess(revision, self.inventory, self.reports)


if __name__ == "__main__":
    unittest.main()
