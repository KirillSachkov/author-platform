import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { clubId } from "../../dist/packages/contracts/club-id.js";
import { confirmBot } from "./rehearse-course.mjs";
import { cohortBot } from "./cohort-bot.mjs";

export async function rehearseCohort({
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
  material,
  boundary,
  cutover,
}) {
  const [group] = targets;
  group.scope = "club";
  group.title = "Общая группа";
  const channel = {
    id: randomUUID(),
    scope: "club",
    title: "Закрытый канал",
    kind: "channel",
    chat: "-10071002",
  };
  targets.push(channel);
  Object.assign(target, { club: clubId, channel: channel.id });
  process.env.COMMUNITY_SETTINGS = JSON.stringify({ targets });
  const read = async (path, session, body) =>
    (await operation(path, body, session)).json();
  const status = async (path, session) =>
    (
      await fetch(process.env.API_URL + "/api/v1/" + path, {
        headers: { cookie: session },
      })
    ).status;
  const screen = async (path, session) => {
    const response = await fetch(origin + path, {
      headers: { cookie: session },
    });
    assert.equal(response.status, 200);
    return response.text();
  };
  await read("courses/club", author, {
    action: "include",
    kind: "material",
    id: material,
  });
  source.grants[0].validUntil = null;
  source.transfer = { cutover, participants: ["reader"] };
  source.revision++;
  await sync();
  const first = await read("courses/club", cookie);
  assert.ok(first.expires);
  const late = await login("late@example.test");
  const overlap = await login("overlap@example.test");
  for (const [id, session] of [
    ["late", late],
    ["overlap", overlap],
  ]) {
    target.accounts[id] = (await read("account", session)).accountId;
    source.accounts.push({ id, telegramSubjectRef: null });
    source.grants.push({
      ...source.grants[0],
      id,
      accountId: id,
      sourceRef: id,
      capabilities: ["materials"],
      validUntil: new Date(Date.parse(cutover) + 86400000).toISOString(),
    });
    source.transfer.participants.push(id);
  }
  source.revision++;
  await sync();
  const replay = await sync();
  assert.equal(replay.inserted + replay.removed, 0);
  const lateClub = await read("courses/club", late);
  assert.equal(lateClub.expires, first.expires);
  assert.ok(lateClub.items.some((i) => i.id === material));
  assert.equal(await status("lessons/" + material, late), 200);
  assert.equal(await read("commerce/subscription", late), null);
  const rights = async (id) =>
    (
      await read("support", author, {
        action: "student",
        accountId: target.accounts[id],
      })
    ).bases
      .filter((b) => b.source === "migration")
      .flatMap((b) => b.rights);
  const verifyTerms = async (id, session) => {
    const entries = await rights(id);
    const page = await screen("/account", session);
    const card = await screen(
      "/author/support/students/" + encodeURIComponent(target.accounts[id]),
      author,
    );
    for (const label of ["Курс", "Клуб", "Общая группа", "Закрытый канал"]) {
      const term = entries.find((r) => r.label === label);
      assert.ok(term?.active);
      assert.equal(
        term.expires && new Date(term.expires).toISOString(),
        label === "Курс" ? null : first.expires,
      );
      assert.ok(page.includes(label) && card.includes(label));
    }
    assert.ok(page.includes("Бессрочно") && page.includes("Условия переноса"));
  };
  await verifyTerms("late", late);
  const pinned = source.transfer.cutover;
  source.transfer.cutover = new Date(
    Date.parse(pinned) - 86400000,
  ).toISOString();
  source.revision++;
  await assert.rejects(sync(), /cutover/);
  source.transfer.cutover = pinned;
  const paid = await read("commerce/offers", author, {
    title: "Отдельное членство",
    amount: 6000,
    parts: [{ kind: "club", id: clubId, title: "Клуб", days: null, months: 6 }],
  });
  await preparePurchase(overlap, paid.id);
  const undo = await rollback();
  assert.ok(undo.removed >= 12);
  assert.equal((await rights("late")).length, 0);
  assert.equal(await status(lesson, late), 403);
  assert.ok((await read("courses/club", overlap)).expires);
  assert.equal((await read(lesson, cookie)).completed, false);
  assert.equal((await rollback()).removed, 0);
  await sync();
  await verifyTerms("late", late);
  const proof = {
    cutover: pinned,
    expires: first.expires,
    lateExpiry: lateClub.expires,
    replay,
    rollback: undo,
    learnerAndSupport: true,
    renewal: null,
  };
  if (!boundary) return proof;
  const bot = await cohortBot(operation);
  await confirmBot(operation, late, 1002);
  await confirmBot(operation, overlap, 1003);
  const people = [
    [cookie, 1001],
    [late, 1002],
    [overlap, 1003],
  ];
  for (const [session, person] of people)
    for (const chat of targets) await bot.admit(session, chat, person);

  // Advance only the three included finite terms in this disposable database.
  // Leave the original frozen snapshot, lifetime rights and actual purchases alone.
  const due = await db.query(
    `UPDATE access_purchase_rights SET expires_at=statement_timestamp()
    WHERE purchase_id IN (SELECT basis FROM rehearsal_cohort_basis) AND expires_at IS NOT NULL AND expires_at=$1`,
    [first.expires],
  );
  assert.equal(due.rowCount, 9);
  await db.query(
    "UPDATE community_join_requests SET retry_after=now() WHERE approved AND NOT released",
  );
  await bot.review(6);
  assert.deepEqual(
    bot.removals.sort(),
    [
      channel.chat + "/1001",
      channel.chat + "/1002",
      group.chat + "/1002",
    ].sort(),
  );
  assert.equal((await read("courses/club", late)).expires, null);
  assert.equal(await status("lessons/" + material, late), 403);
  assert.equal(await status("lessons/" + material, overlap), 200);
  assert.equal(await status(lesson, late), 200);
  assert.equal((await read(lesson, cookie)).completed, false);
  assert.equal((await rights("late")).filter((r) => r.active).length, 1);
  assert.ok((await screen("/account", late)).includes("Доступ завершён"));
  assert.deepEqual(
    (await read("community/club", cookie)).rows.map((r) => r.id),
    [group.id],
  );
  assert.deepEqual((await read("community/club", late)).rows, []);
  assert.equal((await read("community/club", overlap)).rows.length, 2);
  await bot.leave(group, 1001);
  await bot.admit(cookie, group, 1001);
  return {
    ...proof,
    expired: {
      removed: bot.removals,
      retainedIndependentMembership: true,
      lifetimeGroupRejoined: true,
      courseAndProgressRetained: true,
      clubMaterialDenied: true,
    },
  };
}
