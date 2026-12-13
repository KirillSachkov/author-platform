import { rehearseLibrary } from "./rehearse-library.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { planSnapshot, syntheticSnapshot } from "./course-migration.mjs";
import { syncSnapshot } from "./migration-ledger.mjs";
import { placements } from "../../dist/packages/contracts/programmes.js";
import { processUpdate } from "../../dist/apps/telegram/delivery.js";

export async function confirmBot(operation, cookie, person = 1001) {
  const prefix = "auth/telegram/";
  assert.equal(
    (await (await operation(prefix + "link", undefined, cookie)).json())
      .telegramId,
    null,
  );
  const proof = await (
    await operation(prefix + "begin", { purpose: "link" }, cookie)
  ).json();
  const attempt = {
    attemptId: proof.attemptId,
    browserSecret: proof.browserSecret,
  };
  const from = { id: person, is_bot: false },
    chat = { type: "private", id: from.id };
  const start = await processUpdate({
    update_id: person * 10,
    message: {
      chat,
      from,
      text: "/start " + new URL(proof.botUrl).searchParams.get("start"),
    },
  });
  assert.equal(start?.reply.kind, "prompt");
  await start.acknowledge("delivered");
  assert.equal(
    (await (await operation(prefix + "status", attempt, cookie)).json()).state,
    "pending",
  );
  const approve = await processUpdate({
    update_id: person * 10 + 1,
    callback_query: {
      id: "synthetic",
      from,
      message: { chat },
      data: "approve:" + proof.attemptId,
    },
  });
  assert.equal(approve?.reply.kind, "message");
  await approve.acknowledge("delivered");
  await operation(prefix + "complete", attempt, cookie);
  assert.equal(
    (await (await operation(prefix + "link", undefined, cookie)).json())
      .telegramId,
    String(from.id),
  );
}

export async function rehearse({
  db,
  author,
  origin,
  login,
  operation,
  preparePurchase,
  editCourse,
  courseId,
  materialId,
  offer,
}) {
  const cookie = await login("reader@example.test");
  const stranger = await login("disputed@example.test");
  const account = async () =>
    (await (await operation("account", undefined, cookie)).json()).accountId;
  const accountId = await account();
  const group = randomUUID();
  const targets = [
    {
      id: group,
      scope: courseId,
      chat: "-10071001",
      kind: "group",
      title: "Участники курса",
    },
  ];
  process.env.COMMUNITY_SETTINGS = JSON.stringify({ targets });
  const source = syntheticSnapshot();
  const { course, materials } = await editCourse("read", { courseId });
  const [mapped, extra] = course.entries;
  async function publish(entries, version) {
    const saved = await editCourse("save", { courseId, entries, version });
    return editCourse("publishProgramme", { courseId, version: saved.version });
  }
  function targetForProgramme(programme) {
    const ids = new Set(
      placements(programme.published).map((p) => p.materialId),
    );
    const publications = materials.filter(
      (m) => ids.has(m.id) && m.released !== null,
    );
    return {
      course: courseId,
      group,
      publications,
      materials: { light: materialId },
      accounts: { reader: accountId },
    };
  }
  const module = { id: randomUUID(), title: "Наблюдения", lessons: [extra] };
  const mixed = await publish([mapped, module], course.version);
  const expanded = planSnapshot(source, targetForProgramme(mixed), Date.now());
  assert.ok(expanded.review.includes("scope:original"));
  assert.ok(!expanded.rights.some((r) => r.kind === "course"));
  const corrected = await publish(
    [{ ...module, lessons: [mapped] }],
    mixed.version,
  );
  const target = targetForProgramme(corrected);
  const plan = () => planSnapshot(source, target, Date.now());
  const sync = () => syncSnapshot(db, source.revision, source, target);
  const rollback = () => syncSnapshot(db, source.revision, source, null);
  const lesson = "courses/" + courseId + "/lessons/" + materialId;
  const read = async () =>
    (await (await operation(lesson, undefined, cookie)).json()).completed;
  const groups = async () =>
    (await (await operation("community/" + courseId, undefined, cookie)).json())
      .rows;
  async function checkDenied(session, expected) {
    const r = await fetch(
      process.env.API_URL + "/api/v1/lessons/" + materialId,
      { headers: { cookie: session } },
    );
    assert.equal(r.status, expected);
    assert.ok(!(await r.text()).includes("Посмотри, куда падает тень"));
  }
  const {verify: verifyLibrary, ...library} = await rehearseLibrary({
    operation, origin, author, courseId, materialId, extra: extra.materialId,
  });
  await checkDenied(cookie, 403);
  const initial = await sync();
  assert.equal(initial.inserted, 3);
  assert.equal(await read(), true);
  assert.deepEqual(
    (await groups()).map((r) => [r.id, r.state]),
    [[group, "preparing"]],
  );
  await checkDenied("", 401);
  await checkDenied(stranger, 403);
  const replay = await sync();
  assert.equal(replay.unchanged, 3);
  await verifyLibrary(cookie, true);
  await verifyLibrary(stranger, false);
  const bases = async () =>
    (
      await db.query(
        "SELECT DISTINCT purchase_id FROM access_purchase_rights WHERE account_id=$1",
        [accountId],
      )
    ).rows.map((r) => r.purchase_id);
  const originalBases = await bases();
  assert.equal(originalBases.length, 1);
  const before = structuredClone(source);
  const end = new Date(Date.now() + 86400000).toISOString();
  source.grants[0].validUntil = end;
  source.grants[0].revision++;
  source.revision++;
  const limited = await sync();
  assert.equal(limited.removed, 2);
  assert.equal(limited.inserted, 2);
  assert.deepEqual(await bases(), originalBases);
  const actualEnds = await db.query(
    "SELECT expires_at FROM access_purchase_rights WHERE account_id=$1",
    [accountId],
  );
  assert.deepEqual(
    actualEnds.rows.map((r) => r.expires_at.toISOString()),
    [end, end],
  );
  await assert.rejects(
    syncSnapshot(db, before.revision, before, target),
    /Stale/,
  );
  source.grants[0].revokedAt = new Date().toISOString();
  source.grants[0].revision++;
  source.revision++;
  const delta = await sync();
  assert.equal(delta.removed, 2);
  await checkDenied(cookie, 403);
  assert.deepEqual(await groups(), []);
  // The independent purchase predates restoration of the imported basis.
  await preparePurchase(cookie, offer.id);
  source.grants[0].revokedAt = null;
  source.grants[0].revision++;
  source.revision++;
  await sync();
  assert.equal(await read(), true);
  await confirmBot(operation, cookie);
  assert.equal(await account(), accountId);
  assert.deepEqual(
    (await groups()).map((r) => [r.id, r.state]),
    [[group, "unavailable"]],
  );
  assert.equal(await read(), true);
  await operation(lesson + "/progress", { completed: false }, cookie);
  const undo = await rollback();
  assert.equal(undo.removed, 2);
  assert.equal(undo.preserved.length, 1);
  assert.equal(await read(), false);
  assert.deepEqual(await groups(), []);
  assert.equal((await rollback()).removed, 0);
  assert.equal(
    (
      await (await operation("commerce/orders", undefined, cookie)).json()
    ).filter((o) => o.paid && o.issued).length,
    1,
  );
  const final = await sync();
  assert.equal(final.inserted, 2);
  assert.equal(await read(), false);
  const review = plan().review;
  assert.deepEqual(review, ["account:unmatched"]);
  const { rehearseCohort } = await import("./rehearse-cohort.mjs");
  const cohort = await rehearseCohort({
    source,
    target,
    targets,
    operation,
    author,
    origin,
    preparePurchase,
    login,
    cookie,
    db,
    sync,
    rollback,
    lesson,
    material: extra.materialId,
    cutover: new Date(
      process.env.SCENARIO_CUTOVER + "T00:00:00Z",
    ).toISOString(),
    lifetime: process.argv[3] === "migration-lifetime",
    boundary: process.argv[3] === "migration-boundary",
  });
  return {
    start: "/materials/morning-light",
    cookie,
    aliases: plan().aliases,
    targets,
    proof: {
      revision: process.env.REVISION,
      cohort,
      initial,
      replay,
      delta,
      rollback: undo,
      restored: final,
      finiteExpiry: end,
      library: {
        courseId, materialId, supplement: extra.materialId,
        ...library, denied: 403,
      },
      expandedProgrammeDenied: true,
      confirmedOnControlledBot: true,
      independentPurchaseRetained: true,
      learnerChangeRetained: true,
      review,
    },
  };
}
