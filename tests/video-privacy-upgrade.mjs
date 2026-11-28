// Run from dist/apps with the synthetic migration fixture's PostgreSQL search path.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const { project, retired, alias, owner, batch } = JSON.parse(
  readFileSync(0, "utf8"),
);
process.env.KINESCOPE_PROJECT_ID = project;
process.env.KINESCOPE_API_TOKEN = "synthetic-upgrade";
const recordings = new Map(
  [retired, owner, ...batch].map((row) => [row.external, row]),
);
const writes = [];
let latency = 0;
globalThis.fetch = async (url, options) => {
  if (latency) await delay(latency, undefined, { signal: options.signal });
  const id = new URL(url).pathname.split("/").at(-1);
  assert.ok(recordings.has(id), "foreign or visible provider video accessed");
  if (options.method === "PATCH") {
    assert.equal(JSON.parse(options.body).privacy_type, "nowhere");
    writes.push(id);
  }
  const closed = writes.includes(id);
  return Response.json({
    data: {
      id,
      project_id: project,
      title: "ap-upload-" + recordings.get(id).id,
      privacy_type: closed ? "nowhere" : "custom",
      privacy_domains: closed ? [] : ["school.example.test"],
    },
  });
};
const { syncVideoPrivacy } =
  await import("../apps/server/modules/materials/index.js");
assert.equal(await syncVideoPrivacy([retired.material]), true);
assert.deepEqual(writes, [retired.external]);
assert.equal(await syncVideoPrivacy([alias.material]), true);
assert.deepEqual(writes, [retired.external, alias.external]);
assert.equal(
  await syncVideoPrivacy([retired.material, alias.material, owner.material]),
  true,
);
assert.equal(writes.length, 2);
latency = 2200;
assert.equal(await syncVideoPrivacy([batch[0].material]), false);
assert.equal(writes.length, 3);
latency = 0;
assert.equal(await syncVideoPrivacy([batch[0].material]), true);
assert.equal(writes.length, 4);
