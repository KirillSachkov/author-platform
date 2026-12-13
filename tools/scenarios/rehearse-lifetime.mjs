import assert from "node:assert/strict";
import { clubId } from "../../dist/packages/contracts/club-id.js";
import { confirmBot } from "./rehearse-course.mjs";
import { cohortBot } from "./cohort-bot.mjs";

async function ledger(db) {
  return (
    await db.query(`SELECT
    (SELECT count(*)::int FROM commerce_orders) AS orders,
    (SELECT count(*)::int FROM commerce_attempts) AS attempts,
    (SELECT count(*)::int FROM commerce_purchases) AS purchases,
    (SELECT count(*)::int FROM commerce_payments) AS payments,
    (SELECT sum(amount) FROM commerce_payments) AS revenue,
    (SELECT count(*)::int FROM commerce_club_renewals) AS renewals,
    (SELECT jsonb_agg(c ORDER BY parent_attempt) FROM commerce_club_consents c) AS consents`)
  ).rows[0];
}

// Only the synthetic billing fixture changes consent. Import must never change it.
async function replayWithChangedConsent(db, sync, account) {
  await db.query(
    "UPDATE commerce_club_consents SET state='cancelled' WHERE account_id=$1",
    [account],
  );
  await db.query(
    `WITH attempt AS (
    INSERT INTO commerce_attempts(order_id,connection,method,external_id)
    SELECT order_id,'test','card-renewal','controlled-renewal' FROM commerce_attempts a
    JOIN commerce_club_consents s ON s.parent_attempt=a.id WHERE s.account_id=$1 RETURNING id)
    INSERT INTO commerce_club_renewals(parent_attempt,due,attempt_id,stage)
    SELECT parent_attempt,next_due,attempt.id,'charging' FROM commerce_club_consents CROSS JOIN attempt WHERE account_id=$1`,
    [account],
  );
  const charging = await ledger(db);
  const held = await sync();
  assert.ok(held.review.includes("renewal:overlap"));
  assert.equal(held.inserted + held.removed, 0);
  assert.deepEqual(await ledger(db), charging);
  await db.query(
    "UPDATE commerce_club_renewals SET stage='closed' WHERE parent_attempt IN (SELECT parent_attempt FROM commerce_club_consents WHERE account_id=$1)",
    [account],
  );
  await db.query(
    "UPDATE commerce_attempts SET status='failed' WHERE connection='test' AND external_id='controlled-renewal'",
  );
  const cleared = await sync();
  assert.equal(cleared.inserted, 3);
  assert.ok(!cleared.review.includes("renewal:overlap"));
  const retained = async () =>
    (
      await db.query(
        "SELECT purchase_id,kind,target_id FROM access_purchase_rights WHERE cohort_cutover IS NOT NULL AND account_id=$1 ORDER BY kind,target_id",
        [account],
      )
    ).rows;
  const previous = await retained();
  assert.equal(previous.length, 3);
  await db.query(
    "UPDATE commerce_club_consents SET state='active' WHERE account_id=$1",
    [account],
  );
  const renewed = await ledger(db);
  const repeat = await sync();
  assert.ok(repeat.review.includes("renewal:overlap"));
  assert.equal(repeat.inserted + repeat.removed, 0);
  assert.deepEqual(await retained(), previous);
  assert.deepEqual(await ledger(db), renewed);
}

export async function rehearseLifetime({
  source,
  target,
  targets,
  operation,
  author,
  preparePurchase,
  login,
  cookie,
  db,
  sync,
  rollback,
  lesson,
  material,
  read,
  status,
  screen,
}) {
  const { cutover, participants } = source.transfer;
  const before = await ledger(db);
  source.revision++;
  const first = await sync();
  assert.deepEqual(await ledger(db), before);
  const club = (session) => read("courses/club", session);
  if (Date.now() < Date.parse(cutover)) {
    assert.ok(!(await club(cookie)).lifetime);
    assert.equal(await status("lessons/" + material, cookie), 403);
    return { cutover, phase: "scheduled", first };
  }
  assert.ok((await club(cookie)).lifetime);
  const late = await login("late@example.test");
  const overlap = await login("overlap@example.test");
  const outsider = await login("disputed@example.test");
  for (const [id, session] of [
    ["late", late],
    ["overlap", overlap],
    ["ended", outsider],
  ]) {
    target.accounts[id] = (await read("account", session)).accountId;
    source.accounts.push({ id, telegramSubjectRef: null });
    source.grants.push({
      ...source.grants[0],
      id,
      accountId: id,
      sourceRef: id,
      capabilities: ["materials"],
      ...(id === "ended" ? { revokedAt: cutover } : {}),
    });
    participants.push(id);
  }
  for (const [id, accountId] of [
    ["active", "reader"],
    ["returned", "late"],
  ]) {
    source.grants.push({
      ...source.grants[0],
      id,
      accountId,
      source: "purchase",
      sourceRef: id,
      capabilities: ["materials"],
      refundedAt: id === "returned" ? cutover : null,
    });
  }
  // An existing paid period and a synthetic consent predate the second batch.
  const paid = await read("commerce/offers", author, {
    title: "Отдельное членство",
    amount: 6000,
    parts: [{ kind: "club", id: clubId, title: "Клуб", days: null, months: 6 }],
  });
  await preparePurchase(overlap, paid.id);
  const quote = (await club(overlap)).expires;
  assert.ok(quote);
  await db.query(
    `INSERT INTO commerce_club_consents(parent_attempt,account_id,terminal,amount,agreed_date,state,next_due)
    SELECT a.id,o.account_id,'synthetic',o.amount,current_date,'active',$2
    FROM commerce_orders o JOIN commerce_attempts a ON a.order_id=o.id WHERE o.account_id=$1`,
    [target.accounts.overlap, quote],
  );
  const secondBaseline = await ledger(db);
  source.revision++;
  const second = await sync();
  const review = second.review;
  assert.deepEqual(review, [
    "account:unmatched",
    "renewal:overlap",
    "participant:ended",
  ]);
  assert.equal((await club(overlap)).expires, quote);
  assert.equal(await status("lessons/" + material, outsider), 403);
  assert.equal(await status(lesson, outsider), 403);
  const replay = await sync();
  assert.equal(replay.inserted + replay.removed, 0);
  assert.deepEqual(await ledger(db), secondBaseline);
  await replayWithChangedConsent(db, sync, target.accounts.overlap);
  const baseline = await ledger(db);
  source.transfer.term = "annual";
  source.revision++;
  await assert.rejects(sync(), /term cannot change/);
  source.transfer.term = "lifetime";
  const verify = async (id, session) => {
    const view = await club(session);
    assert.ok(
      view.lifetime &&
        !view.expires &&
        view.items.some((i) => i.id === material),
    );
    assert.equal(await status("lessons/" + material, session), 200);
    assert.equal(await read("commerce/subscription", session), null);
    const accountId = target.accounts[id];
    const student = await read("support", author, {
      action: "student",
      accountId,
    });
    const rights = student.bases
      .filter((b) => b.source === "migration")
      .flatMap((b) => b.rights);
    const account = await screen("/account", session);
    assert.ok(account.includes("Клуб · Бессрочный доступ"));
    const card = await screen(
      "/author/support/students/" + encodeURIComponent(accountId),
      author,
    );
    for (const label of [
      "Клуб · Бессрочный доступ",
      "Общая группа",
      "Закрытый канал",
    ]) {
      assert.deepEqual(
        rights
          .filter((r) => r.label === label)
          .map((r) => [r.active, r.expires]),
        [[true, null]],
      );
      assert.ok(account.includes(label) && card.includes(label));
    }
  };
  await verify("late", late);
  await read(lesson + "/progress", late, { completed: true });
  const undo = await rollback();
  assert.equal(await status(lesson, late), 403);
  assert.equal(await status("lessons/" + material, late), 403);
  assert.equal((await club(overlap)).expires, quote);
  assert.equal((await read(lesson, cookie)).completed, false);
  assert.equal((await rollback()).removed, 0);
  await sync();
  const bot = await cohortBot(operation);
  await confirmBot(operation, late, 1002);
  const people = [
    ["reader", cookie, 1001],
    ["late", late, 1002],
  ];
  for (const [, session, person] of people)
    for (const chat of targets) await bot.admit(session, chat, person);

  const observedAt = new Date(
    Math.max(Date.now(), Date.parse(cutover) + 367 * 86400000),
  ).toISOString();
  await db.query("CREATE TABLE rehearsal_clock (instant timestamptz NOT NULL)");
  await db.query("INSERT INTO rehearsal_clock VALUES ($1)", [observedAt]);
  await db.query(`CREATE OR REPLACE FUNCTION access_term_now() RETURNS timestamptz
    LANGUAGE sql STABLE AS $$ SELECT instant FROM rehearsal_clock $$`);
  await db.query(
    "UPDATE community_join_requests SET retry_after=now() WHERE approved AND NOT released",
  );
  await bot.review(4);
  assert.deepEqual(bot.removals, []);
  for (const [id, session] of people) {
    await verify(id, session);
    assert.equal((await read("community/club", session)).rows.length, 2);
  }
  assert.equal((await read(lesson, late)).completed, true);
  assert.equal((await read(lesson, cookie)).completed, false);
  const retry = await sync();
  assert.equal(retry.inserted + retry.removed, 0);
  assert.deepEqual(await ledger(db), baseline);
  const saved = await db.query(
    `SELECT account_id FROM access_purchase_rights WHERE kind='club' AND starts_at=$1 AND cohort_cutover=$1 AND expires_at IS NULL AND revoked_at IS NULL`,
    [cutover],
  );
  assert.deepEqual(
    saved.rows.map((r) => r.account_id).sort(),
    [target.accounts.reader, target.accounts.late].sort(),
  );
  return {
    phase: "lifetime",
    cutover,
    observedAt,
    first,
    second,
    replay,
    rollback: undo,
    review,
    members: [...bot.members].sort(),
    lifetimeCount: saved.rowCount,
    unchangedBilling: true,
    existingMembershipHeld: true,
    paymentDelta: (await ledger(db)).payments - baseline.payments,
    progressRetained: true,
    learnerAndSupport: true,
  };
}
