// Exercise an upgrade in its own PostgreSQL schema. Provider I/O is synthetic.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { setTimeout as delay } from "node:timers/promises";

const schema = "upgrade_" + randomUUID().replaceAll("-", "");
const db = new pg.Client();
await db.connect();
try {
  await db.query("CREATE SCHEMA " + schema);
  await db.query("SET search_path TO " + schema);
  process.env.PGOPTIONS = "-c search_path=" + schema;
  const dir =
    process.env.MATERIAL_MIGRATIONS_DIR ??
    "apps/server/modules/materials/migrations";
  const migrations = (await readdir(dir))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  async function apply(names) {
    for (const name of names)
      await db.query(await readFile(resolve(dir, name), "utf8"));
  }
  await apply(migrations.filter((name) => name < "007"));
  const project = randomUUID(),
    oldProject = randomUUID();
  process.env.KINESCOPE_PROJECT_ID = project;
  process.env.KINESCOPE_API_TOKEN = "synthetic-upgrade";
  async function lesson(open) {
    const {
      rows: [{ id }],
    } = await db.query(
      "INSERT INTO materials_drafts(title) VALUES ('Учебный материал') RETURNING id",
    );
    if (open !== null)
      await db.query(
        "INSERT INTO materials_publications(id,version,open,title,blocks) VALUES ($1,1,$2,'Текст','[]')",
        [id, open],
      );
    return id;
  }
  async function ready(
    material,
    ext = randomUUID(),
    owner = project,
    encrypted = false,
    state = "ready",
  ) {
    const {
      rows: [row],
    } = await db.query(
      "INSERT INTO materials_video_uploads(material,block,external,project,filename,bytes,fingerprint,state,embed,encrypted) VALUES($1,gen_random_uuid(),$2,$3,'synthetic.mp4',1,'a',$4,'https://kinescope.io/embed/lesson',$5) RETURNING id,external,material,block",
      [material, ext, owner, state, encrypted],
    );
    return row;
  }
  async function bind(row) {
    await db.query(
      "INSERT INTO materials_published_videos(material,block,recording) VALUES ($1,$2,$3)",
      [row.material, row.block, row.id],
    );
  }
  const material = await lesson(true);
  const retired = await ready(material);
  // Simulate replacing the recording prior to 007 and removing the last published reference.
  await bind(retired);
  await db.query("DELETE FROM materials_published_videos WHERE recording=$1", [
    retired.id,
  ]);
  await db.query(
    "UPDATE materials_video_uploads SET attached=false WHERE id=$1",
    [retired.id],
  );
  const live = await ready(material);
  await bind(live);
  const alias = await ready(await lesson(false), randomUUID(), oldProject);
  await bind(alias);
  const owner = await ready(await lesson(null), alias.external);
  await ready(material, live.external, oldProject);
  await ready(material, randomUUID(), project, true);
  await ready(material, randomUUID(), project, false, "processing");
  const batchMaterial = await lesson(false);
  const batch = [await ready(batchMaterial), await ready(batchMaterial)];
  await apply(migrations.filter((name) => name >= "007"));
  const actual = new Map([
    [retired.external, retired],
    [alias.external, owner],
    ...batch.map((row) => [row.external, row]),
  ]);
  const settings = new Map([...actual.keys()].map((id) => [id, "custom"]));
  const writes = [];
  let latency = 0;
  globalThis.fetch = async (url, options) => {
    if (latency) await delay(latency, undefined, { signal: options.signal });
    const id = new URL(url).pathname.split("/").at(-1);
    assert.ok(actual.has(id), "foreign or visible provider video accessed");
    if (options.method === "PATCH") {
      assert.equal(JSON.parse(options.body).privacy_type, "nowhere");
      writes.push(id);
      settings.set(id, "nowhere");
    }
    return Response.json({
      data: {
        id,
        project_id: project,
        title: "ap-upload-" + actual.get(id).id,
        privacy_type: settings.get(id),
        privacy_domains:
          settings.get(id) === "custom" ? ["school.example.test"] : [],
      },
    });
  };
  const { syncVideoPrivacy } = await import(
    pathToFileURL(resolve("dist/apps/server/modules/materials/index.js"))
  );
  assert.equal(await syncVideoPrivacy([material]), true);
  assert.deepEqual(writes, [retired.external]);
  assert.equal(await syncVideoPrivacy([alias.material]), true);
  assert.deepEqual(writes, [retired.external, alias.external]);
  assert.equal(
    await syncVideoPrivacy([material, alias.material, owner.material]),
    true,
  );
  assert.equal(writes.length, 2);
  const result = await db.query(
    "SELECT embed_privacy_state,embed_privacy_before->>'privacy_type' AS original FROM materials_video_uploads WHERE id=$1",
    [owner.id],
  );
  assert.deepEqual(result.rows, [
    { embed_privacy_state: "closed", original: "custom" },
  ]);
  latency = 2200;
  assert.equal(await syncVideoPrivacy([batchMaterial]), false);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM materials_video_uploads WHERE material=$1 AND embed_privacy_state='closed'",
        [batchMaterial],
      )
    ).rows[0].n,
    1,
  );
  latency = 0;
  assert.equal(await syncVideoPrivacy([batchMaterial]), true);
  assert.equal(writes.length, 4);
  console.log(
    "PASS: bounded inline batch and confirmed retry; pre-007 retired embed, canonical project owner on first alias retry, existing open publication, DRM, incomplete upload and idempotent repeat",
  );
} finally {
  await db.query("DROP SCHEMA " + schema + " CASCADE");
  await db.end();
}
