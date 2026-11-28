// Run from dist/apps with the synthetic migration fixture's PostgreSQL search path.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const {
  project,
  token,
  retired,
  alias,
  owner,
  batch,
  lostAlias,
  deletedAlias,
} = JSON.parse(readFileSync(0, "utf8"));
process.env.KINESCOPE_PROJECT_ID = project;
process.env.KINESCOPE_API_TOKEN = "synthetic-upgrade";
const recordings = new Map(
  [retired, owner, ...batch].map((row) => [row.external, row]),
);
process.env.KINESCOPE_DELETE_TOKEN = "synthetic-delete";
const deleted = [];
const writes = [];
let latency = 0;
globalThis.fetch = async (url, options) => {
  if (latency) await delay(latency, undefined, { signal: options.signal });
  const id = new URL(url).pathname.split("/").at(-1);
  if (id === lostAlias.external) {
    assert.equal(options.method, "GET");
    return new Response(null, { status: 404 });
  }
  assert.ok(recordings.has(id), "foreign or visible provider video accessed");
  if (options.method === "DELETE") {
    assert.equal(options.headers.Authorization, "Bearer synthetic-delete");
    assert.ok(writes.includes(id));
    deleted.push(id);
    return Response.json({ data: { success: true } });
  }
  if (options.method === "PATCH") {
    assert.equal(JSON.parse(options.body).privacy_type, "nowhere");
    writes.push(id);
  }
  const closed = writes.includes(id);
  return Response.json({
    data: {
      id,
      status: "done",
      project_id: project,
      title: "ap-upload-" + recordings.get(id).id,
      privacy_type: closed ? "nowhere" : "custom",
      privacy_domains: closed ? [] : ["school.example.test"],
    },
  });
};
const { syncVideoPrivacy, handleMaterials } =
  await import("../apps/server/modules/materials/index.js");
assert.equal(await syncVideoPrivacy([retired.material]), true);
assert.deepEqual(writes, [retired.external]);
assert.equal(await syncVideoPrivacy([deletedAlias.material]), true);
assert.equal(await syncVideoPrivacy([lostAlias.material]), true);
const remove = () =>
  handleMaterials(
    new Request("http://localhost/api/v1/materials", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify({
        action: "video_delete",
        materialId: owner.material,
        recordingId: owner.id,
      }),
    }),
  );
assert.equal((await remove()).status, 409);
assert.deepEqual(deleted, []);
const [synced, competingDeletion] = await Promise.all([
  syncVideoPrivacy([alias.material]),
  remove(),
]);
assert.equal(synced, true);
assert.ok([200, 409].includes(competingDeletion.status));
assert.equal((await remove()).status, 200);
assert.deepEqual(deleted, [owner.external]);
assert.equal((await remove()).status, 200);
assert.deepEqual(deleted, [owner.external]);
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
