import { createHash, randomUUID } from "node:crypto";

import { planSnapshot } from "./course-migration.mjs";
import { renewalBlock } from "../../dist/apps/server/modules/commerce/adapters/renewal-state.js";
import { lockClub } from "../../dist/apps/server/modules/access/adapters/club.js";

// Only the supervisor-created disposable database and its own restricted login can run a rehearsal.
export async function syncSnapshot(db, revision, snapshot, target) {
  const identity = (
    await db.query("SELECT current_database() AS name, current_user AS login")
  ).rows[0];
  if (
    !/^scenario_[a-f0-9]{32}$/.test(identity.name) ||
    identity.name !== identity.login ||
    process.env.SCENARIO_SITUATION !== "migration"
  )
    throw Error("Isolated migration rehearsal required");
  const rollback = target === null;
  const digest = createHash("sha256")
    .update(JSON.stringify(snapshot))
    .digest("hex");
  await db.query("BEGIN");
  try {
    await db.query("SELECT pg_advisory_xact_lock(71)");
    await db.query(`CREATE TABLE IF NOT EXISTS rehearsal_state (singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), revision integer, digest text);
      ALTER TABLE rehearsal_state ADD COLUMN IF NOT EXISTS cutover timestamptz;
      ALTER TABLE rehearsal_state ADD COLUMN IF NOT EXISTS term text;
      CREATE TABLE IF NOT EXISTS rehearsal_cohort_basis (source text PRIMARY KEY, basis uuid UNIQUE NOT NULL DEFAULT gen_random_uuid());
      CREATE TABLE IF NOT EXISTS rehearsal_basis (source text PRIMARY KEY, basis uuid UNIQUE NOT NULL DEFAULT gen_random_uuid());
      CREATE TABLE IF NOT EXISTS rehearsal_rows (key text PRIMARY KEY, payload jsonb NOT NULL, basis uuid NOT NULL, stamp text)`);
    const prior = (await db.query("SELECT * FROM rehearsal_state")).rows[0];
    if (
      prior &&
      (revision < prior.revision ||
        (revision === prior.revision && digest !== prior.digest))
    )
      throw Error("Stale or inconsistent snapshot");
    const cutover = snapshot.transfer?.cutover ?? null;
    if (prior?.cutover && prior.cutover.toISOString() !== cutover)
      throw Error("Cohort cutover cannot change");
    const term = snapshot.transfer
      ? (snapshot.transfer.term ?? "annual")
      : null;
    if (prior?.cutover && (prior.term ?? "annual") !== term)
      throw Error("Cohort term cannot change");
    const rows = new Map(
      (await db.query("SELECT * FROM rehearsal_rows ORDER BY key")).rows.map(
        (r) => [r.key, r],
      ),
    );
    // Resolve paid renewals under the same account locks as new purchases.
    const accounts = new Set([
      ...Array.from(rows.values(), (r) => r.payload.account),
      ...Object.values(target?.accounts ?? {}),
    ]);
    const paymentBlocks = new Map();
    for (const account of [...accounts].sort()) {
      await lockClub(db, account);
      if (!rollback && term === "lifetime") {
        await db.query(
          "SELECT FROM commerce_club_consents WHERE account_id=$1 FOR UPDATE",
          [account],
        );
        const block = await renewalBlock(db, account);
        if (block)
          paymentBlocks.set(
            account,
            block.prepayment ? "prepayment" : "renewal",
          );
      }
    }
    const now =
      term === "lifetime"
        ? (
            await db.query("SELECT access_term_now() AS instant")
          ).rows[0].instant.getTime()
        : Date.now();
    const plan = rollback
      ? null
      : planSnapshot(snapshot, { ...target, paymentBlocks }, now);
    const desired = new Map();
    for (const r of plan?.rights ?? [])
      desired.set(
        JSON.stringify(
          r.transfer
            ? ["cohort", r.source, r.kind, r.id]
            : ["grant", r.source, r.kind],
        ),
        r,
      );
    for (const r of plan?.reads ?? [])
      desired.set(JSON.stringify(["read", r.account, r.id]), r);
    const tally = {
      review: plan?.review ?? [],
      inserted: 0,
      removed: 0,
      preserved: [],
      unchanged: 0,
    };
    for (const [key, old] of rows) {
      const want = desired.get(key);
      const r = old.payload;
      if (r.transfer && plan?.hold.includes(r.source)) {
        tally.preserved.push(key);
        continue;
      }
      const isRight = "kind" in r;
      const table = isRight ? "access_purchase_rights" : "learning_lessons";
      const condition = isRight
        ? "purchase_id=$1 AND kind=$2 AND target_id=$3"
        : "account_id=$1 AND material=$2";
      const args = isRight ? [old.basis, r.kind, r.id] : [r.account, r.id];
      const actual = (
        await db.query(
          "SELECT xmin::text AS stamp FROM " +
            table +
            " WHERE " +
            condition +
            " FOR UPDATE",
          args,
        )
      ).rows[0];
      if (!old.stamp || actual?.stamp !== old.stamp) {
        tally.preserved.push(key);
        desired.delete(key);
        continue;
      }
      if (
        want &&
        (await db.query("SELECT $1::jsonb=$2::jsonb AS same", [want, r]))
          .rows[0].same
      ) {
        desired.delete(key);
        tally.unchanged++;
        continue;
      }
      await db.query("DELETE FROM " + table + " WHERE " + condition, args);
      await db.query("DELETE FROM rehearsal_rows WHERE key=$1", [key]);
      tally.removed++;
    }
    for (const [key, r] of desired) {
      // Components of one grant share a basis. Other grants and payments have their own IDs.
      let basis = randomUUID();
      if ("kind" in r) {
        const table = r.transfer ? "rehearsal_cohort_basis" : "rehearsal_basis";
        await db.query(
          `INSERT INTO ${table}(source) VALUES($1) ON CONFLICT DO NOTHING`,
          [r.source],
        );
        basis = (
          await db.query(`SELECT basis FROM ${table} WHERE source=$1`, [
            r.source,
          ])
        ).rows[0].basis;
      }
      const inserted =
        "kind" in r
          ? await db.query(
              `INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at,migration_title,cohort_cutover,starts_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,coalesce($7::timestamptz,'-infinity')) ON CONFLICT DO NOTHING RETURNING xmin::text AS stamp`,
              [
                basis,
                r.account,
                r.kind,
                r.id,
                r.expires,
                r.title ??
                  (r.kind === "course"
                    ? "Курс по прежним условиям"
                    : "Группа по прежним условиям"),
                r.transfer ? cutover : null,
              ],
            )
          : await db.query(
              `INSERT INTO learning_lessons(account_id,material,completed,updated_at)
          VALUES($1,$2,true,$3) ON CONFLICT DO NOTHING RETURNING xmin::text AS stamp`,
              [r.account, r.id, r.readAt],
            );
      const stamp = inserted.rows[0]?.stamp ?? null;
      await db.query("INSERT INTO rehearsal_rows VALUES($1,$2,$3,$4)", [
        key,
        r,
        basis,
        stamp,
      ]);
      if (stamp) tally.inserted++;
      else tally.preserved.push(key);
    }
    if (!rollback)
      await db.query(
        `INSERT INTO rehearsal_state(singleton,revision,digest,cutover,term) VALUES(true,$1,$2,$3,$4)
      ON CONFLICT(singleton) DO UPDATE SET revision=EXCLUDED.revision,digest=EXCLUDED.digest,cutover=EXCLUDED.cutover,term=EXCLUDED.term`,
        [revision, digest, cutover, term],
      );
    await db.query("COMMIT");
    return tally;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}
