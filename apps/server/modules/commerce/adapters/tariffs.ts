import type { z } from "zod";
import type {
  tariffCommand,
  offerInput,
} from "../../../../../packages/contracts/commerce.js";
import { clubTerm } from "../../access/index.js";
import type { TariffAcceptance } from "../../../../../packages/contracts/club-agreement.js";
import { recordTariffAgreement, validateTariff } from "./club-agreements.js";
import { transaction } from "./database.js";

export function publishTariff(
  author: string,
  command: z.infer<typeof tariffCommand>,
  input: z.infer<typeof offerInput>,
) {
  return transaction(async (c) => {
    const { id, months } = command;
    await c.query("SELECT pg_advisory_xact_lock(117,$1)", [months ?? 0]);
    const inserted = await c.query(
      "INSERT INTO commerce_offers(id,title,amount,parts) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
      [id, input.title, input.amount, JSON.stringify(input.parts)],
    );
    if (!inserted.rowCount)
      return !!(
        await c.query(
          "SELECT FROM commerce_tariffs WHERE offer_id=$1 AND command=$2::jsonb AND author_id=$3",
          [id, JSON.stringify(command), author],
        )
      ).rowCount;
    await c.query(
      "INSERT INTO commerce_tariffs(offer_id,command,author_id) VALUES($1,$2,$3)",
      [id, JSON.stringify(command), author],
    );
    await c.query(
      `INSERT INTO commerce_retired_tariffs(offer_id)
     SELECT id FROM commerce_offers WHERE id<>$1 AND parts @> $2::jsonb ON CONFLICT DO NOTHING`,
      [id, JSON.stringify([{ kind: "club", months }])],
    );
    if (command.withPrepayment) {
      // Both immutable offers share the publication lock and retire together.
      const parts = input.parts.map((p) =>
        p.kind === "club" ? { ...p, recurring: false, discount: undefined } : p,
      );
      await c.query(
        "INSERT INTO commerce_offers(title,amount,parts) VALUES($1,$2,$3)",
        [
          input.title + " · без автопродления",
          command.discount?.regularAmount ?? input.amount,
          JSON.stringify(parts),
        ],
      );
    }
    if (command.notify)
      await c.query(
        `INSERT INTO commerce_tariff_notices(parent_attempt,offer_id)
       SELECT parent_attempt,$1 FROM commerce_club_consents WHERE months=$2 AND state='active'`,
        [id, months],
      );
    return true;
  });
}

// A deferred order for another due date
// cannot be dispatched, but an order for this date can be resumed.
export const reservedRenewal = `(r.due=s.next_due OR r.stage NOT IN ('closed','deferred'))`;

export const actionableNotice = `s.parent_attempt=n.parent_attempt AND s.state='active'
  AND s.next_due>clock_timestamp() AND n.accepted_at IS NULL
  AND NOT EXISTS (SELECT FROM commerce_retired_tariffs WHERE offer_id=n.offer_id)
  AND NOT EXISTS (SELECT FROM commerce_club_renewals r WHERE r.parent_attempt=s.parent_attempt
    AND ${reservedRenewal})`;

export function acceptTariff(account: string, input: TariffAcceptance) {
  return transaction(async (c) => {
    const args = [input.id, input.offer, input.due];
    const term = await clubTerm(c, account);
    await c.query(
      "SELECT pg_advisory_xact_lock_shared(117,months::integer) FROM commerce_club_consents WHERE parent_attempt=$1 AND account_id=$2",
      [input.id, account],
    );
    await c.query("SELECT FROM commerce_club_sales WHERE singleton FOR SHARE");
    const owned = await c.query(
      "SELECT FROM commerce_club_consents WHERE parent_attempt=$1 AND account_id=$2 FOR UPDATE",
      [input.id, account],
    );
    if (!owned.rowCount) return false;
    const previous = await c.query(
      `SELECT FROM commerce_tariff_notices n JOIN commerce_club_agreements a
      ON a.parent_attempt=n.parent_attempt AND a.proposal=n.offer_id
      JOIN commerce_club_presentations p ON a.presentation_id=p.id
      WHERE n.parent_attempt=$1 AND n.offer_id=$2 AND date_trunc('milliseconds',n.agreed_due)=$3::timestamptz
      AND p.id=$4 AND p.edition=$5 AND p.snapshot->>'digest'=$6 AND a.consent=$7::jsonb`,
      [
        ...args,
        input.clubAgreement.id,
        input.clubAgreement.edition,
        input.clubAgreement.digest,
        JSON.stringify(input.consent),
      ],
    );
    if (previous.rowCount) return true;
    if (!(await validateTariff(c, account, term, input))) return false;
    // Re-read after acquiring the same lock as reservation. Never reprice an in-flight order.
    const decision = await c.query<{ command: z.infer<typeof tariffCommand> }>(
      `
    UPDATE commerce_tariff_notices n SET accepted_at=clock_timestamp(),agreed_due=s.next_due
    FROM commerce_club_consents s,commerce_tariffs t
    WHERE n.parent_attempt=$1 AND n.offer_id=$2 AND t.offer_id=n.offer_id
      AND date_trunc('milliseconds',s.next_due)=$3::timestamptz
      AND ${actionableNotice}
    RETURNING t.command`,
      args,
    );
    const tariff = decision.rows[0]?.command;
    if (!tariff) return false;
    await recordTariffAgreement(c, input);
    await c.query(
      `UPDATE commerce_club_consents SET current_tariff=$2,amount=$3,regular_amount=$4,
     discounted_remaining=$5 WHERE parent_attempt=$1`,
      [
        input.id,
        input.offer,
        tariff.amount,
        tariff.discount?.regularAmount,
        tariff.discount?.periods,
      ],
    );
    return true;
  });
}
