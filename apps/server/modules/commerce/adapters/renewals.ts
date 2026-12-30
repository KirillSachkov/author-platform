import { configuredCommunityIds } from "../../community/index.js";
import { reconcileAttempt } from "./reconciliation.js";
import { membershipDate } from "../../../../../packages/contracts/club-agreement.js";
import {
  botMessage,
  rich,
} from "../../../../../packages/contracts/telegram-format.js";
import { sendSupportTelegram } from "../../../../../packages/runtime/telegram-relay.js";
import { withSupportContacts, type Letter } from "../../identity/index.js";
import { clubButton, currentNotice } from "./renewal-notices.js";
import { chargeAllowed } from "./card-refusals.js";
import {
  displayedSubscriptionState,
  chargePending,
  blockingStates,
  noUnsettledPrepayment,
  pendingForeignOrder,
} from "./renewal-state.js";
import { actionableNotice, reservedRenewal } from "./tariffs.js";
import { clubTerm, clubRights, tryLockClub } from "../../access/index.js";
import { initialize } from "./bank.js";
import type { FiscalOrder } from "../receipt.js";
import { randomUUID } from "node:crypto";
import {
  availableReference,
  tryBankLock,
  db,
  transaction,
  type Attempt,
} from "./database.js";

/** With `paid` a plan that waits for its first payment does not stand for the subscription. */
export async function subscription(
  account: string,
  agreements = false,
  paid = false,
) {
  return (
    (
      await db.query<{
        id: string;
        state: string;
        amount: number;
        reconciling: boolean;
        next_due: Date | null;
        dateMoved: true | null;
      }>(
        `SELECT parent_attempt AS id,CASE WHEN $2 AND s.state='cancelled' AND s.date_moved THEN true END AS "dateMoved",${displayedSubscriptionState} AS state,months,amount,next_due,regular_amount,discounted_remaining,
       ${
         agreements
           ? `(SELECT f.id FROM (${pendingForeignOrder}) f WHERE f.account_id=s.account_id AND s.state='active' LIMIT 1) AS "foreignOrder",commerce_refused_at(s) IS NOT NULL AS prohibited,s.last_four AS last4,
       ${currentNotice} AS notice,`
           : ""
       }
       (SELECT t.command FROM commerce_tariff_notices n JOIN commerce_tariffs t USING(offer_id)
         WHERE ${actionableNotice}) AS proposal,
       ${chargePending} AS reconciling
       FROM commerce_club_consents s WHERE account_id=$1 AND NOT checkout_aborted
       AND (NOT $2 OR EXISTS(SELECT FROM commerce_attempts a JOIN commerce_purchases p USING(order_id) WHERE a.id=s.parent_attempt))
     ORDER BY (s.state IN ('active','pending')) DESC,agreed_on DESC,parent_attempt DESC LIMIT 1`,
        [account, paid],
      )
    ).rows[0] ?? null
  );
}
export async function cancelSubscription(account: string, parent: string) {
  return (
    (
      await db.query(
        `UPDATE commerce_club_consents SET buyer_paused=(state='active' OR buyer_paused), state='cancelled',stopped_at=coalesce(stopped_at,clock_timestamp())
    WHERE account_id=$1 AND parent_attempt=$2 AND state IN ('active','pending','cancelled')`,
        [account, parent],
      )
    ).rowCount === 1
  );
}
// The consent is already locked. Avoid taking the account lock in reverse order.
// Older subscriptions may predate the lifetime check at checkout.
async function stopLifetimeRenewal(
  c: NonNullable<Parameters<typeof clubRights>[1]>,
  account: string,
  parent: string,
) {
  if (!(await clubRights(account, c)).hasLifetimeGrant) return false;
  await c.query(
    "UPDATE commerce_club_consents SET state='cancelled',stopped_at=now() WHERE parent_attempt=$1 AND state='active'",
    [parent],
  );
  return true;
}
// A gift may have moved the next payment after the worker read its queue.
// Check the locked mandate itself and the reserved date at every stage.
const dueAttempt = `commerce_renewal_due(s) AND s.next_due=r.due`;

// Skip unavailable bundles in the queue, including after a configuration
// change between reservation, Init and dispatch. Other buyers can proceed.
function availableBundle(parts: "coalesce(t.parts,o.parts)" | "o.parts") {
  return `NOT EXISTS(SELECT FROM jsonb_array_elements(${parts}) component
 WHERE component->>'kind'='community' AND NOT (lower(component->>'id')=ANY($3::text[])))`;
}
export async function reserveRenewal(terminal: string) {
  await transaction(async (c) => {
    const s = (
      await c.query<{
        parent_attempt: string;
        account_id: string;
        next_due: Date;
        order_id: string;
      }>(
        `
      SELECT s.parent_attempt,s.next_due,a.order_id,o.account_id FROM commerce_due_renewals due
      JOIN commerce_club_consents s USING(parent_attempt)
      JOIN commerce_attempts a ON a.id=s.parent_attempt JOIN commerce_orders o ON o.id=a.order_id
      LEFT JOIN commerce_offers t ON t.id=s.current_tariff
      WHERE s.terminal=$1 AND ${availableBundle("coalesce(t.parts,o.parts)")}
      AND commerce_renewal_due(s) AND s.next_due=due.next_due
      AND ${noUnsettledPrepayment("o.account_id")}
      ORDER BY s.next_due LIMIT 1 FOR UPDATE OF s SKIP LOCKED`,
        [terminal, blockingStates, configuredCommunityIds()],
      )
    ).rows[0];
    if (!s || (await stopLifetimeRenewal(c, s.account_id, s.parent_attempt)))
      return;
    // Re-read under the consent lock: the candidate SELECT can have taken
    // its snapshot immediately before a competing worker committed.
    const existing = (
      await c.query<{
        attempt_id: string;
        stage: string;
      }>(
        `SELECT r.attempt_id,r.stage FROM commerce_club_renewals r JOIN commerce_club_consents s USING(parent_attempt)
       WHERE r.parent_attempt=$1 AND ${reservedRenewal}
       ORDER BY (r.stage NOT IN ('closed','deferred')) DESC LIMIT 1`,
        [s.parent_attempt],
      )
    ).rows[0];
    if (existing) {
      if (existing.stage !== "deferred") return;
      // A reconciliation may already hold the attempt and need the consent.
      // Skip its work rather than waiting while holding that consent.
      const ready = (
        await c.query<{
          status: string;
          recheck_order: boolean;
          obsolete: boolean;
        }>(
          `SELECT a.status,a.recheck_order,
          (o.amount<>s.amount OR (s.current_tariff IS NOT NULL AND o.offer_id<>s.current_tariff)) AS obsolete
        FROM commerce_attempts a JOIN commerce_club_renewals r ON r.attempt_id=a.id
        JOIN commerce_orders o ON o.id=a.order_id
        JOIN commerce_club_consents s USING(parent_attempt)
        WHERE a.id=$1 AND r.stage='deferred'
          AND NOT EXISTS (SELECT FROM commerce_payments p WHERE p.attempt_id=a.id)
          AND NOT EXISTS (SELECT FROM commerce_refunds f WHERE f.attempt_id=a.id)
        FOR NO KEY UPDATE OF a,r SKIP LOCKED`,
          [existing.attempt_id],
        )
      ).rows[0];
      if (!ready) return;
      if (ready.obsolete) {
        // The date returned after a tariff change. Never reuse the old bank reference.
        await c.query(
          "UPDATE commerce_club_renewals SET stage='closed',superseded_due=due,due=NULL WHERE attempt_id=$1",
          [existing.attempt_id],
        );
      } else if (ready.status === "failed" && !ready.recheck_order) {
        await c.query(
          "UPDATE commerce_club_renewals SET stage='closed' WHERE attempt_id=$1",
          [existing.attempt_id],
        );
        await c.query(
          "UPDATE commerce_club_consents SET state='declined',stopped_at=now() WHERE parent_attempt=$1",
          [s.parent_attempt],
        );
        return;
      } else {
        await c.query(
          "UPDATE commerce_club_renewals SET stage='created',prepare_after='-infinity' WHERE attempt_id=$1",
          [existing.attempt_id],
        );
        await c.query(
          "UPDATE commerce_attempts SET recheck_order=true WHERE id=$1 AND external_id IS NOT NULL",
          [existing.attempt_id],
        );
        return;
      }
    }
    const order = randomUUID();
    await c.query(
      `INSERT INTO commerce_orders(id,account_id,email,receipt_contact,offer_id,title,amount,currency,parts)
      SELECT $1,o.account_id,o.email,parent.receipt_contact,coalesce(t.id,o.offer_id),coalesce(t.title,o.title),s.amount,o.currency,coalesce(t.parts,o.parts) FROM commerce_orders o
      JOIN commerce_club_consents s ON s.parent_attempt=$3 JOIN commerce_attempts parent ON parent.id=s.parent_attempt AND parent.order_id=o.id LEFT JOIN commerce_offers t ON t.id=s.current_tariff WHERE o.id=$2`,
      [order, s.order_id, s.parent_attempt],
    );
    const attempt = randomUUID();
    await c.query(
      "INSERT INTO commerce_attempts(id,order_id,connection,method,terminal,receipt_contact) SELECT $1,id,'tbank','card-renewal',$3,receipt_contact FROM commerce_orders WHERE id=$2",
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
    await db.query<Attempt & FiscalOrder>(
      `WITH chosen AS (SELECT r.attempt_id FROM commerce_club_renewals r
       JOIN commerce_club_consents s USING(parent_attempt) JOIN commerce_attempts a ON a.id=r.attempt_id
       JOIN commerce_orders o ON o.id=a.order_id WHERE ${availableBundle("o.parts")} AND ${dueAttempt} AND s.terminal=$1 AND a.terminal=$1
       AND r.stage IN ('created','initializing') AND (a.external_id IS NULL OR a.recheck_order)
       AND ${noUnsettledPrepayment("s.account_id")}
       AND r.prepare_after<=now() ORDER BY r.prepare_after,r.due LIMIT 1 FOR NO KEY UPDATE OF r SKIP LOCKED)
       UPDATE commerce_club_renewals r SET prepare_after=now()+interval '15 seconds'
       FROM chosen,commerce_attempts a,commerce_orders o WHERE r.attempt_id=chosen.attempt_id AND a.id=r.attempt_id AND o.id=a.order_id RETURNING a.*,o.amount,o.title,o.email`,
      [terminal, blockingStates, configuredCommunityIds()],
    )
  ).rows[0];
  if (!job) return;
  await reconcileAttempt(job.id, async (a) => {
    await transaction(async (c) => {
      const eligible = await c.query(
        `SELECT FROM commerce_club_renewals r JOIN commerce_club_consents s USING(parent_attempt)
      JOIN commerce_attempts a ON a.id=r.attempt_id WHERE a.id=$1 AND ${dueAttempt}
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
      if (!result?.external) return;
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
        parent_attempt: string;
        account_id: string;
        external_id: string;
        rebill_id: string;
      }>(
        `
      SELECT r.attempt_id,a.external_id,s.rebill_id,s.parent_attempt,s.account_id FROM commerce_club_renewals r
      JOIN commerce_club_consents s USING(parent_attempt)
      JOIN commerce_attempts a ON a.id=r.attempt_id
      JOIN commerce_orders o ON o.id=a.order_id
      JOIN commerce_attempts parent ON parent.id=s.parent_attempt
      JOIN commerce_purchases p ON p.order_id=parent.order_id AND p.revoked_at IS NULL
      JOIN commerce_payments m ON m.attempt_id=parent.id AND m.connection=parent.connection AND m.external_id=s.parent_payment
      WHERE ${availableBundle("o.parts")} AND r.stage IN ('created','initializing') AND a.external_id IS NOT NULL AND a.status='pending' AND NOT a.recheck_order
        AND NOT EXISTS(SELECT FROM commerce_payments paid WHERE paid.attempt_id=a.id)
        AND a.connection=parent.connection AND a.terminal=parent.terminal AND a.terminal=s.terminal AND s.terminal=$1
        AND ${dueAttempt} AND NOT EXISTS(SELECT FROM commerce_refunds f
            WHERE f.connection=m.connection AND f.external_id=m.external_id AND f.status='confirmed')
        AND ${noUnsettledPrepayment("s.account_id")}
      ORDER BY r.due LIMIT 1 FOR NO KEY UPDATE OF s,a SKIP LOCKED`,
        [terminal, blockingStates, configuredCommunityIds()],
      )
    ).rows[0];
    if (!target || !(await tryBankLock(c, target.attempt_id))) return false;
    // Checkout may have committed between candidate selection and the account lock.
    if (!(await tryLockClub(c, target.account_id))) return false;
    if (await stopLifetimeRenewal(c, target.account_id, target.parent_attempt))
      return false;
    if (!(await chargeAllowed(c, target.parent_attempt))) return false;
    const claimed = await db.query(
      `WITH ready AS (SELECT r.attempt_id FROM commerce_club_renewals r
        JOIN commerce_club_consents s USING(parent_attempt)
        WHERE r.attempt_id=$1 AND r.stage IN ('created','initializing')
        AND ${dueAttempt}
        AND ${noUnsettledPrepayment("s.account_id")} FOR UPDATE OF r SKIP LOCKED)
       UPDATE commerce_club_renewals r SET stage='charging' FROM ready WHERE r.attempt_id=ready.attempt_id RETURNING r.attempt_id`,
      [target.attempt_id, blockingStates],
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

type ClubAlert = {
  id: string;
  account_id: string;
  kind: "decline" | "expiry";
  due: Date;
};
const alerts = `SELECT parent_attempt AS id,account_id,'decline' AS kind,stopped_at AS due,decline_after AS available
 FROM commerce_pending_decline_mail WHERE decline_after<=now()
 UNION ALL
 SELECT r.order_id,o.account_id,'expiry',r.expires_at,r.retry_after
 FROM commerce_eligible_club_reminders e JOIN commerce_club_reminders r USING(order_id)
 JOIN commerce_orders o ON o.id=r.order_id
 WHERE r.retry_after<=now() AND r.expires_at<=now()+interval '3 days'`;

export async function mailClub(
  send: (email: string, letter: Letter) => Promise<unknown>,
) {
  await transaction(async (c) => {
    const historical = (
      await c.query<{
        order_id: string;
        account_id: string;
      }>(`SELECT r.order_id,o.account_id FROM commerce_reminders_without_term r
      JOIN commerce_orders o ON o.id=r.order_id LIMIT 1`)
    ).rows[0];
    if (historical) {
      const { expires } = await clubTerm(c, historical.account_id);
      await c.query(
        "UPDATE commerce_club_reminders SET expires_at=$2,sent=($2::timestamptz IS NULL) WHERE order_id=$1 AND expires_at IS NULL",
        [historical.order_id, expires],
      );
    }
  });
  const candidate = (
    await db.query<ClubAlert>(`${alerts} ORDER BY available,due,id LIMIT 1`)
  ).rows[0];
  if (!candidate) return;
  const { account_id: account, id, kind } = candidate;
  // Recovery, a new payment or a concurrent worker may have changed both
  // eligibility and recipient since selection. Lock identity before membership.
  await withSupportContacts(account, (contacts) =>
    transaction(async (c) => {
      if (!(await tryLockClub(c, account))) return;
      const alert = (
        await c.query<ClubAlert>(
          `SELECT * FROM (${alerts}) queue WHERE id=$1 AND account_id=$2 AND kind=$3`,
          [id, account, kind],
        )
      ).rows[0];
      if (!alert) return;
      const expired =
        kind === "decline" &&
        !!(
          await c.query(
            "SELECT FROM commerce_attempts WHERE id=$1 AND status='failed' AND expired",
            [id],
          )
        ).rowCount;
      const [subject, text]: [string, string] = expired
        ? [
            "Оплата клуба не завершена",
            "Время на оплату вышло, деньги не списаны. Заказ – в разделе «Мои покупки» в кабинете.",
          ]
        : kind === "decline"
          ? [
              "Банк отклонил оплату клуба",
              "Автопродление остановлено. Открой раздел «Клуб» в кабинете. Если условия подходят, оплати новый период вручную.",
            ]
          : [
              "Скоро заканчивается доступ в клуб",
              `Клуб оплачен до ${membershipDate(alert.due.toISOString())} (мск). Следующий период можно оплатить в кабинете.`,
            ];
      const button = clubButton();
      let retry = false;
      if (!(await clubRights(account, c)).lifetime) {
        if (contacts.email) {
          try {
            await send(contacts.email, {
              subject,
              parts: [text, ...(button ? [{ button }] : [])],
            });
          } catch {
            retry = true;
          }
        } else if (contacts.telegram) {
          // A lost response can mean Telegram already delivered this notice.
          retry =
            (await sendSupportTelegram(
              randomUUID(),
              contacts.telegram,
              botMessage(subject, [rich`${text}`], button ? [button] : []),
            )) === "rejected";
        } else retry = true;
      }
      await c.query(
        kind === "decline"
          ? `UPDATE commerce_club_consents SET declined_notified=NOT $2,
          decline_after=CASE WHEN $2 THEN clock_timestamp()+interval '5 minutes' ELSE decline_after END WHERE parent_attempt=$1`
          : `UPDATE commerce_club_reminders SET sent=NOT $2,
          retry_after=CASE WHEN $2 THEN clock_timestamp()+interval '5 minutes' ELSE retry_after END WHERE order_id=$1`,
        [id, retry],
      );
    }),
  );
}
