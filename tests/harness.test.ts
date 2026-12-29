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

// tools/checks/scope.py refuses a result that does not wait for every job of its table.
await test("Harness publishes the image only after its result", () => {
  const publishing = Object.keys(jobs).filter(
    (name) => jobs[name]?.permissions?.packages === "write",
  );
  assert.ok(publishing.length);
  for (const name of publishing) assert.ok(waitsForResult(name), name);
});
