import { clubTerm } from "../../access/index.js";
import { initialize, reconcile } from "./bank.js";
import { randomUUID } from "node:crypto";
import {
  availableReference,
  observeAttempt,
  tryBankLock,
  recordReconciliation,
  rememberReferences,
  db,
  transaction,
  type Attempt,
} from "./database.js";

export async function subscription(account: string) {
  return (
    (
      await db.query<{
        id: string;
        state: string;
        amount: number;
        reconciling: boolean;
        next_due: Date | null;
      }>(
        `SELECT parent_attempt AS id,CASE WHEN state='pending' AND EXISTS(SELECT FROM commerce_payments m WHERE m.attempt_id=parent_attempt) THEN 'binding_missing' ELSE state END AS state,amount,next_due,
       EXISTS(SELECT FROM commerce_club_renewals r WHERE r.parent_attempt=s.parent_attempt AND r.stage='charging') AS reconciling
       FROM commerce_club_consents s WHERE account_id=$1
     ORDER BY agreed_on DESC LIMIT 1`,
        [account],
      )
    ).rows[0] ?? null
  );
}
export async function cancelSubscription(account: string, parent: string) {
  return (
    (
      await db.query(
        `UPDATE commerce_club_consents SET state='cancelled',stopped_at=coalesce(stopped_at,now())
    WHERE account_id=$1 AND parent_attempt=$2 AND state IN ('active','pending','cancelled')`,
        [account, parent],
      )
    ).rowCount === 1
  );
}
export async function reserveRenewal(terminal: string) {
  await transaction(async (c) => {
    const s = (
      await c.query<{
        parent_attempt: string;
        next_due: Date;
        order_id: string;
      }>(
        `
      SELECT s.parent_attempt,s.next_due,a.order_id FROM commerce_club_consents s
      JOIN commerce_attempts a ON a.id=s.parent_attempt
      JOIN commerce_payments p ON p.attempt_id=a.id AND p.external_id=s.parent_payment AND p.connection=a.connection
      JOIN commerce_purchases u ON u.order_id=a.order_id AND u.revoked_at IS NULL
      WHERE s.state='active' AND s.next_due<=now() AND s.terminal=$1 AND a.terminal=s.terminal AND a.connection='tbank'
        AND NOT EXISTS(SELECT FROM commerce_refunds f WHERE f.attempt_id=a.id AND f.external_id=s.parent_payment AND f.status='confirmed')
        AND s.rebill_id IS NOT NULL AND NOT EXISTS(SELECT FROM commerce_club_renewals r WHERE r.parent_attempt=s.parent_attempt
          AND (r.stage NOT IN ('closed','deferred') OR (r.stage='closed' AND r.due=s.next_due)))
      ORDER BY s.next_due LIMIT 1 FOR UPDATE OF s SKIP LOCKED`,
        [terminal],
      )
    ).rows[0];
    if (!s) return;
    // Re-read under the consent lock: the candidate SELECT can have taken
    // its snapshot immediately before a competing worker committed.
    const existing = (
      await c.query<{
        attempt_id: string;
        stage: string;
      }>(
        `SELECT r.attempt_id,r.stage FROM commerce_club_renewals r JOIN commerce_club_consents s USING(parent_attempt)
       WHERE r.parent_attempt=$1 AND (r.due=s.next_due OR r.stage NOT IN ('closed','deferred'))
       ORDER BY (r.stage NOT IN ('closed','deferred')) DESC LIMIT 1`,
        [s.parent_attempt],
      )
    ).rows[0];
    if (existing) {
      if (existing.stage !== "deferred") return;
      // A reconciliation may already hold the attempt and need the consent.
      // Skip its work rather than waiting while holding that consent.
      const ready = (
        await c.query<{ status: string; recheck_order: boolean }>(
          `SELECT a.status,a.recheck_order
        FROM commerce_attempts a JOIN commerce_club_renewals r ON r.attempt_id=a.id
        WHERE a.id=$1 AND r.stage='deferred' FOR NO KEY UPDATE OF a,r SKIP LOCKED`,
          [existing.attempt_id],
        )
      ).rows[0];
      if (!ready) return;
      if (ready.status === "failed" && !ready.recheck_order) {
        await c.query(
          "UPDATE commerce_club_renewals SET stage='closed' WHERE attempt_id=$1",
          [existing.attempt_id],
        );
        await c.query(
          "UPDATE commerce_club_consents SET state='declined',stopped_at=now() WHERE parent_attempt=$1",
          [s.parent_attempt],
        );
      } else {
        await c.query(
          "UPDATE commerce_club_renewals SET stage='created',prepare_after='-infinity' WHERE attempt_id=$1",
          [existing.attempt_id],
        );
        await c.query(
          "UPDATE commerce_attempts SET recheck_order=true WHERE id=$1 AND external_id IS NOT NULL",
          [existing.attempt_id],
        );
      }
      return;
    }
    const order = randomUUID();
    await c.query(
      `INSERT INTO commerce_orders(id,account_id,email,offer_id,title,amount,currency,parts)
      SELECT $1,account_id,email,offer_id,title,amount,currency,parts FROM commerce_orders WHERE id=$2`,
      [order, s.order_id],
    );
    const attempt = randomUUID();
    await c.query(
      "INSERT INTO commerce_attempts(id,order_id,connection,method,terminal) VALUES($1,$2,'tbank','card-renewal',$3)",
      [attempt, order, terminal],
    );
    // Copy the due instant in SQL to preserve PostgreSQL's microsecond precision.
    await c.query(
      "INSERT INTO commerce_club_renewals SELECT parent_attempt,next_due,$2,'created' FROM commerce_club_consents WHERE parent_attempt=$1",
      [s.parent_attempt, attempt],
    );
  });
}
// Reconcile the immutable order before Init, including a restart after an unknown
// response. The row lock serializes Init and storing its payment reference.
export async function prepareRenewal(terminal: string) {
  const job = (
    await db.query<Attempt & { email: string; title: string }>(
      `WITH chosen AS (SELECT r.attempt_id FROM commerce_club_renewals r
       JOIN commerce_club_consents s USING(parent_attempt) JOIN commerce_attempts a ON a.id=r.attempt_id
       WHERE s.state='active' AND s.terminal=$1 AND a.terminal=$1 AND s.next_due=r.due
       AND r.stage IN ('created','initializing') AND (a.external_id IS NULL OR a.recheck_order)
       AND r.prepare_after<=now() ORDER BY r.prepare_after,r.due LIMIT 1 FOR NO KEY UPDATE OF r SKIP LOCKED)
       UPDATE commerce_club_renewals r SET prepare_after=now()+interval '15 seconds'
       FROM chosen,commerce_attempts a,commerce_orders o WHERE r.attempt_id=chosen.attempt_id AND a.id=r.attempt_id AND o.id=a.order_id RETURNING a.*,o.amount,o.title,o.email`,
      [terminal],
    )
  ).rows[0];
  if (!job) return;
  await observeAttempt(job.id, async (a) => {
    const found = await reconcile(a, rememberReferences);
    if (!found) return;
    if (found !== "missing") {
      await recordReconciliation(
        a,
        found.states,
        found.retry,
        found.unavailable,
      );
      return;
    }
    await transaction(async (c) => {
      const eligible = await c.query(
        `SELECT FROM commerce_club_renewals r JOIN commerce_club_consents s USING(parent_attempt)
      JOIN commerce_attempts a ON a.id=r.attempt_id WHERE a.id=$1 AND s.state='active' AND s.next_due=r.due
      AND r.stage IN ('created','initializing') AND a.external_id IS NULL AND cardinality(a.discovered)=0
      FOR NO KEY UPDATE OF a,r SKIP LOCKED`,
        [a.id],
      );
      if (!eligible.rowCount) return;
      await c.query(
        "UPDATE commerce_club_renewals SET stage='initializing' WHERE attempt_id=$1",
        [a.id],
      );
      const result = await initialize(job).catch(() => undefined);
      if (!result) return;
      if (
        !(await availableReference(c, job.connection, result.external, job.id))
      ) {
        await c.query(
          "UPDATE commerce_attempts SET discovered=ARRAY(SELECT DISTINCT unnest(discovered || ARRAY[$2::text])),recheck_order=true WHERE id=$1",
          [job.id, result.external],
        );
        return;
      }
      await c.query(
        "UPDATE commerce_attempts SET external_id=$2,discovered=ARRAY(SELECT DISTINCT unnest(discovered || ARRAY[$2::text])),status='pending',checked_at=now() WHERE id=$1",
        [job.id, result.external],
      );
    });
  });
}

// Lock the consent through the provider call. Commit the one-use dispatch
// marker separately so loss of either connection cannot replay a Charge.
export async function dispatchCharge(
  terminal: string,
  send: (payment: string, rebill: string) => Promise<void>,
) {
  return transaction(async (c) => {
    const target = (
      await c.query<{
        attempt_id: string;
        external_id: string;
        rebill_id: string;
      }>(
        `
      SELECT r.attempt_id,a.external_id,s.rebill_id FROM commerce_club_renewals r
      JOIN commerce_club_consents s USING(parent_attempt)
      JOIN commerce_attempts a ON a.id=r.attempt_id
      JOIN commerce_attempts parent ON parent.id=s.parent_attempt
      JOIN commerce_purchases p ON p.order_id=parent.order_id AND p.revoked_at IS NULL
      JOIN commerce_payments m ON m.attempt_id=parent.id AND m.connection=parent.connection AND m.external_id=s.parent_payment
      WHERE r.stage IN ('created','initializing') AND a.external_id IS NOT NULL AND a.status='pending' AND NOT a.recheck_order
        AND NOT EXISTS(SELECT FROM commerce_payments paid WHERE paid.attempt_id=a.id)
        AND a.connection=parent.connection AND a.terminal=parent.terminal AND a.terminal=s.terminal AND s.terminal=$1
        AND s.state='active' AND s.next_due=r.due AND NOT EXISTS(SELECT FROM commerce_refunds f
            WHERE f.connection=m.connection AND f.external_id=m.external_id AND f.status='confirmed')
      ORDER BY r.due LIMIT 1 FOR NO KEY UPDATE OF s,a SKIP LOCKED`,
        [terminal],
      )
    ).rows[0];
    if (!target || !(await tryBankLock(c, target.attempt_id))) return false;
    const claimed = await db.query(
      `WITH ready AS (SELECT attempt_id FROM commerce_club_renewals WHERE attempt_id=$1
        AND stage IN ('created','initializing') FOR UPDATE SKIP LOCKED)
       UPDATE commerce_club_renewals r SET stage='charging' FROM ready WHERE r.attempt_id=ready.attempt_id RETURNING r.attempt_id`,
      [target.attempt_id],
    );
    if (!claimed.rowCount) return false;
    await send(target.external_id, target.rebill_id);
    await c.query(
      "UPDATE commerce_attempts SET checked_at='epoch' WHERE id=$1",
      [target.attempt_id],
    );
    return true;
  });
}
export async function mailClub(
  send: (email: string, subject: string, text: string) => Promise<unknown>,
) {
  await transaction(async (c) => {
    const historical = (
      await c.query<{
        order_id: string;
        account_id: string;
      }>(`SELECT r.order_id,o.account_id FROM commerce_club_reminders r
      JOIN commerce_orders o ON o.id=r.order_id WHERE r.expires_at IS NULL AND NOT r.sent LIMIT 1`)
    ).rows[0];
    if (historical) {
      const { expires } = await clubTerm(c, historical.account_id);
      await c.query(
        "UPDATE commerce_club_reminders SET expires_at=$2,sent=($2::timestamptz IS NULL) WHERE order_id=$1 AND expires_at IS NULL",
        [historical.order_id, expires],
      );
    }
    const failure = (
      await c.query<{
        parent_attempt: string;
        email: string;
      }>(`SELECT s.parent_attempt,o.email FROM commerce_club_consents s
      JOIN commerce_attempts a ON a.id=s.parent_attempt JOIN commerce_orders o ON o.id=a.order_id
      WHERE s.state='declined' AND NOT declined_notified ORDER BY stopped_at LIMIT 1 FOR UPDATE OF s SKIP LOCKED`)
    ).rows[0];
    if (failure) {
      await send(
        failure.email,
        "Банк отклонил оплату клуба",
        "Автопродление остановлено. Чтобы вернуться в клуб, открой тарифы в кабинете и оплати новый период вручную.",
      );
      await c.query(
        "UPDATE commerce_club_consents SET declined_notified=true WHERE parent_attempt=$1",
        [failure.parent_attempt],
      );
      return;
    }
    const reminder = (
      await c.query<{
        order_id: string;
        email: string;
        expires_at: Date;
      }>(`SELECT r.order_id,r.expires_at,o.email FROM commerce_club_reminders r JOIN commerce_orders o ON o.id=r.order_id
      JOIN commerce_purchases p ON p.order_id=o.id AND p.revoked_at IS NULL
      WHERE NOT r.sent AND r.expires_at BETWEEN now() AND now()+interval '3 days'
      AND NOT EXISTS(SELECT FROM commerce_club_consents s WHERE s.account_id=o.account_id AND s.state='active')
      AND NOT EXISTS(SELECT FROM commerce_club_reminders later JOIN commerce_orders lo ON lo.id=later.order_id
        JOIN commerce_purchases lp ON lp.order_id=lo.id AND lp.revoked_at IS NULL
        WHERE lo.account_id=o.account_id AND (lp.paid_at,later.order_id)>(p.paid_at,r.order_id))
      ORDER BY expires_at LIMIT 1 FOR UPDATE OF r SKIP LOCKED`)
    ).rows[0];
    if (reminder) {
      await send(
        reminder.email,
        "Скоро заканчивается доступ в клуб",
        "Клуб оплачен до " +
          reminder.expires_at.toLocaleDateString("ru-RU", { timeZone: "UTC" }) +
          ". Следующий период можно оплатить в кабинете.",
      );
      await c.query(
        "UPDATE commerce_club_reminders SET sent=true WHERE order_id=$1",
        [reminder.order_id],
      );
    }
  });
}
