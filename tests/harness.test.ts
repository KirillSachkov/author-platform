import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

const { jobs } = parse(
  readFileSync(".github/workflows/harness.yml", "utf8"),
) as {
  jobs: Record<string, unknown> & {
    result: { needs: string[] };
    publish: { needs: string[] };
  };
};

await test("Harness leaves cross-browser suites to local runs on request", () => {
  for (const [name, job] of Object.entries(jobs)) {
    assert.doesNotMatch(
      JSON.stringify(job),
      /macos-|windows-|interface\.browser\.mjs|playback\.webdriver\.mjs|screens\.browser\.mjs/i,
      name,
    );
  }
});

await test("Harness aggregates all checks before publishing the image", () => {
  const checks = Object.keys(jobs).filter(
    (name) => name !== "result" && name !== "publish",
  );
  assert.deepEqual([...jobs.result.needs].sort(), checks.sort());
  assert.ok(jobs.publish.needs.includes("result"));
});
