import { conflictingForm, pendingClubForms } from "./offer-sale.js";
import { renewalBlock } from "./renewal-state.js";
import {
  grantOfferFields,
  grantSummary,
  type GrantOffer,
} from "./grant-offer.js";
import { createHash, randomUUID } from "node:crypto";
import { transaction } from "./database.js";
import { refreshClubSchedule } from "./club-schedule.js";
import { grantRecipients } from "../../identity/index.js";
import { manualTerms, issueManual, extendManual } from "../../access/index.js";
import type { SupportCommand } from "../../../../../packages/contracts/support.js";

type Grant = Extract<SupportCommand, { action: "previewGrant" | "applyGrant" }>;
function digest(data: unknown) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}
export function manualGrant(c: Grant, actor: string) {
  return transaction(async (client) => {
    if (c.action === "applyGrant") {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,118))",
        [c.idempotencyKey],
      );
      const prior = (
        await client.query<{ digest: string; issued: unknown }>(
          "SELECT digest,issued FROM commerce_grant_batches WHERE request_key=$1",
          [c.idempotencyKey],
        )
      ).rows[0];
      if (prior)
        return prior.digest === digest(c) ? { issued: prior.issued } : null;
    }
    const offer = (
      await client.query<GrantOffer>(
        `SELECT ${grantOfferFields} FROM commerce_offers WHERE id=$1 FOR SHARE`,
        [c.offer],
      )
    ).rows[0];
    if (!offer) return null;
    const recipients = c.recipients;
    const list =
      "file" in recipients
        ? recipients.file
            .split(/\r?\n/)
            .map((entry) => entry.trim())
            .filter(Boolean)
        : "list" in recipients
          ? recipients.list
          : [recipients.query];
    if (
      list.length > 50 ||
      !list.length ||
      list.some((value) => value.length > 256)
    )
      return null;
    const matches = await grantRecipients(
      client.query.bind(client),
      [...new Set(list)],
      "query" in recipients ? recipients : undefined,
    );
    const conflicts =
      "query" in recipients
        ? []
        : list
            .filter(
              (key) => matches.filter((m) => m.entry === key).length !== 1,
            )
            .map((key) => "Нет однозначного совпадения · " + key);
    if (matches.length > 50)
      conflicts.push("Найдено больше 50 учеников. Уточни отбор.");
    if (!matches.length && !conflicts.length)
      conflicts.push("Нет подходящих учеников");
    if (new Set(list).size !== list.length)
      conflicts.push("В списке есть повтор");
    if (c.basis) {
      if (
        matches.length !== 1 ||
        !c.days ||
        !(
          await client.query(
            "SELECT FROM commerce_manual_bases WHERE id=$1 AND account_id=$2 AND offer_id=$3 AND revoked_at IS NULL FOR UPDATE",
            [c.basis, matches[0]!.accountId, c.offer],
          )
        ).rowCount
      )
        return null;
    }
    const rows = [];
    const seen = new Set<string>();
    const revisions = [];
    const issued = [];
    const club = offer.parts.some((p) => p.kind === "club");
    // Evaluate the real access schedule once. Only a confirmed, unchanged batch commits.
    await client.query("SAVEPOINT proposal");
    for (const { accountId, email, telegram } of matches) {
      if (seen.has(accountId)) {
        conflicts.push("Повтор получателя · " + accountId);
        continue;
      }
      seen.add(accountId);
      const terms = await manualTerms(client, accountId, offer.parts);
      const previous = terms.filter((t) => !t.scheduled);
      const scheduled = terms.flatMap((t) =>
        t.scheduled ? [{ startsAt: t.scheduled, expires: t.expires }] : [],
      );
      const consent = club
        ? (
            await client.query<{
              parent_attempt: string;
              state: string;
              next_due: Date | null;
            }>(
              `SELECT parent_attempt,state,next_due FROM commerce_club_consents WHERE account_id=$1 AND state IN ('active','pending') FOR UPDATE`,
              [accountId],
            )
          ).rows[0]
        : undefined;
      if (club) {
        // Read after locking the current agreement. An earlier cancelled one
        // can still have a charge in flight.
        const block = await renewalBlock(client, accountId);
        if (
          block?.reason === "reconciling" ||
          block?.reason === "pending" ||
          consent?.state === "pending" ||
          conflictingForm(
            c.days === null,
            await pendingClubForms(client, accountId),
          )
        )
          conflicts.push("Платёж на сверке · " + accountId);
        if (consent && c.days === null)
          conflicts.push("Сначала отключи автопродление · " + accountId);
      }
      if (
        club &&
        Date.parse(c.startsAt) > Date.now() &&
        (consent || previous.length)
      )
        conflicts.push(
          "Для продления выбери начало не позднее текущего момента · " +
            accountId,
        );
      revisions.push([terms, consent]);
      const extendable = previous.some(
        (row) => row.id === c.basis && row.expires,
      );
      if (c.basis && !extendable)
        conflicts.push(
          "Продлить можно только действующую срочную выдачу · " + accountId,
        );
      const basis = c.basis ?? randomUUID();
      const expires =
        c.basis && c.days
          ? extendable
            ? await extendManual(client, accountId, basis, c.days)
            : (terms.find((t) => t.id === c.basis)?.expires ?? null)
          : await issueManual(
              client,
              accountId,
              basis,
              offer.parts,
              c.startsAt,
              c.days,
            );
      if (club && c.days !== null && (!c.basis || extendable))
        await refreshClubSchedule(client, accountId);
      const nextDue = consent
        ? (
            await client.query<{ due: Date | null }>(
              "SELECT next_due AS due FROM commerce_club_consents WHERE parent_attempt=$1",
              [consent.parent_attempt],
            )
          ).rows[0]!.due
        : null;
      rows.push({
        accountId,
        email,
        telegram,
        viaClub: previous.some((r) => r.id.startsWith("club:")),
        previous: previous.map((r) => r.expires),
        scheduled,
        expires,
        nextDue,
      });
      issued.push({ accountId, basis, expires });
    }
    const preview = {
      offer: offer.id,
      summary: grantSummary(offer),
      title: offer.title,
      reason: c.reason,
      startsAt: c.startsAt,
      rows,
      conflicts,
    };
    const token = digest([
      preview,
      revisions,
      c.offer,
      offer.parts,
      c.recipients,
      c.days,
      c.basis,
    ]);
    if (
      c.action === "previewGrant" ||
      c.token !== token ||
      conflicts.length ||
      !rows.length
    ) {
      await client.query("ROLLBACK TO proposal");
      return c.action === "previewGrant" ? { ...preview, token } : null;
    }
    if (!c.basis)
      for (const { accountId, basis } of issued) {
        await client.query(
          "INSERT INTO commerce_manual_bases(id,request_key,account_id,offer_id,title,batch) VALUES($1,gen_random_uuid(),$2,$3,$4,$5)",
          [basis, accountId, c.offer, offer.title, c.idempotencyKey],
        );
      }
    await client.query(
      "INSERT INTO commerce_grant_batches(request_key,digest,actor,reason,issued,starts_at) VALUES($1,$2,$3,$4,$5,$6)",
      [
        c.idempotencyKey,
        digest(c),
        actor,
        c.reason,
        JSON.stringify(issued),
        c.startsAt,
      ],
    );
    return { issued };
  });
}
