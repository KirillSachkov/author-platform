import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

interface Job {
  needs?: string | string[];
  permissions?: Record<string, string>;
}
const { jobs } = parse(
  readFileSync(".github/workflows/harness.yml", "utf8"),
) as { jobs: Record<string, Job> };

const needs = (name: string) => [jobs[name]?.needs ?? []].flat();
const waitsForResult = (name: string): boolean =>
  needs(name).some((next) => next === "result" || waitsForResult(next));

// The result sees only the jobs it names. A job left out of its list could fail while the
// merge and the release go on. What runs after the result is free to have any name.
await test("Harness aggregates all checks before publishing the image", () => {
  const checks = Object.keys(jobs).filter(
    (name) => name !== "result" && !waitsForResult(name),
  );
  assert.deepEqual(needs("result").sort(), checks.sort());
  const publishing = Object.keys(jobs).filter(
    (name) => jobs[name]?.permissions?.packages === "write",
  );
  assert.ok(publishing.length);
  for (const name of publishing) assert.ok(waitsForResult(name), name);
});
