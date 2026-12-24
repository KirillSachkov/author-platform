import type { TransferSnapshot } from "../../../../../packages/contracts/transfer.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import {
  inspectImportedBuyer,
  importBuyer,
  transferBot,
} from "../../identity/index.js";
import {
  grantStamp,
  importGrant,
  inspectTransferAccess,
} from "../../access/index.js";
import { inspectTransferWorkshop } from "../../funnels/index.js";
import { inspectTransferBilling } from "../../commerce/index.js";
import { transferCommunities } from "../../community/index.js";
import { byKey, reconcileBuyers, type Buyer } from "../directory.js";
import { reconcileRights } from "../rights.js";
import { previewTransferNotices } from "../notices.js";
import { Changes, type RecordEntry } from "../changes.js";
import { TransferError, type Prepared } from "../snapshot.js";
import { planLibrary } from "./library.js";
import { transferGrants } from "../grants.js";

function verifyInstallation(source: TransferSnapshot) {
  const bot = transferBot();
  if (!bot.name || bot.id !== source.directory.newBot)
    throw new TransferError("wrong_transfer_bot");
  const settings = transferCommunities();
  const { club, communities } = source.destinations;
  const matches = (target: { target: string; chat: string }, isClub: boolean) =>
    settings.some(
      (s) =>
        s.target === target.target &&
        s.chat === target.chat &&
        s.club === isClub,
    );
  if (
    settings.filter((s) => s.club).length !== club.length ||
    club.some((t) => !matches(t, true)) ||
    communities.some((t) => !matches(t, false))
  )
    throw new TransferError("wrong_transfer_chat");
  return bot.name;
}

export async function planImport(
  query: TransactionQuery,
  source: TransferSnapshot,
  prepared: Prepared,
  records: RecordEntry[],
  reverse: boolean,
  writing: boolean,
) {
  const botName = verifyInstallation(source);
  const changes = new Changes(prepared, records);
  const {
    buyers: eligible,
    verified: links,
    review,
    unregistered,
  } = reconcileBuyers(source.directory);
  const rights = reconcileRights(source.entitlements, eligible);
  review.push(...rights.review);
  const old = byKey(records, (r) =>
    r.handle.kind === "alias" ? "" : r.handle.account,
  );
  const logins = byKey(source.directory.logins, (l) => l.account);
  const references = new Map(
    source.directory.accounts.map((a) => [a.id, a.ref]),
  );
  const active = byKey(rights.active, (r) => r.account);
  const holders = new Set(rights.members);
  const imported: Buyer[] = [];
  // A place from the list is a separate basis and never conflicts with import.
  const roster = (
    await query<{ basis: string }>(
      "SELECT basis FROM transfer_roster WHERE basis IS NOT NULL",
    )
  ).rows.map((row) => row.basis);
  const buyers: { source: string; account: string; member: boolean }[] = [];
  const protectedAccounts = new Set<string>();
  const retained = new Set<string>();
  for (const buyer of eligible) {
    const account = prepared.id("buyer", buyer.source);
    const handle = { kind: "buyer" as const, account };
    const prior = changes.previous(handle);
    const binding = [
      buyer,
      logins.get(buyer.source)?.[0]?.subject,
      links.get(references.get(buyer.source)!),
    ];
    const identity = await inspectImportedBuyer(query, account, buyer);
    const owned = old.get(account) ?? [];
    const previous = owned.flatMap((r) =>
      r.handle.kind === "grant" ? [r.handle.basis] : [],
    );
    const access = await inspectTransferAccess(
      query,
      account,
      prepared.id("lifetime", buyer.source),
      previous,
      writing && Boolean(prior),
      roster,
    );
    const billing = await inspectTransferBilling(query, account);
    const workshop = await inspectTransferWorkshop(
      query,
      account,
      source.directory.newBot,
      buyer.telegram,
    );
    if (
      identity.used ||
      billing.ordered ||
      access.other ||
      workshop.local ||
      workshop.guest
    )
      retained.add(account);
    if (!prior && (workshop.guest || workshop.local)) {
      protectedAccounts.add(account);
      review.push({ source: buyer.source, reason: "workshop-conflict" });
      continue;
    }
    if (
      identity.occupied ||
      (!prior && identity.stamp !== null) ||
      (prior &&
        (prior.stamp !== identity.stamp ||
          prior.digest !== prepared.hash(binding)))
    ) {
      // Undo removes only the rows whose own owner and stamp still match.
      // Protecting the local login must not retain an untouched imported grant.
      if (reverse) retained.add(account);
      else protectedAccounts.add(account);
      review.push({ source: buyer.source, reason: "occupied-identity" });
      continue;
    }
    if (reverse) continue;
    const isHolder = holders.has(buyer.source);
    const member =
      isHolder && !access.lifetime && !access.future && !billing.blocking;
    if (isHolder && !member) {
      protectedAccounts.add(account);
      review.push({
        source: buyer.source,
        reason: access.lifetime
          ? "existing-lifetime"
          : access.future
            ? "future-lifetime"
            : "payment-review",
      });
    }
    changes.compare(handle, identity.stamp, {
      content: binding,
      insert: () => importBuyer(query, account, buyer),
    });
    imported.push(buyer);
    const row = { source: buyer.source, account, member };
    buyers.push(row);
    const desired = transferGrants(
      prepared,
      source,
      buyer.source,
      account,
      member,
      active.get(buyer.source) ?? [],
      review,
    );
    for (const grant of desired) {
      const stamp = await grantStamp(query, grant.handle);
      const action = changes.compare(grant.handle, stamp, {
        content: grant.window,
        insert: () => importGrant(query, grant.handle, grant.window),
      });
      if (action === "preserve") {
        retained.add(account);
        if (grant.window.cohort) row.member = false;
        review.push({ source: buyer.source, reason: "changed-grant" });
      }
    }
  }
  const eligibleSources = new Set(eligible.map((b) => b.source));
  for (const account of references.keys()) {
    if (!eligibleSources.has(account))
      protectedAccounts.add(prepared.id("buyer", account));
  }
  await planLibrary(
    query,
    source,
    changes,
    new Map(buyers.map((b) => [b.source, b.account])),
    review,
    retained,
    protectedAccounts,
    reverse,
  );
  // Do not drop prior grants when evidence about a buyer has become ambiguous.
  const eligibleAccounts = new Set(
    eligible.map((b) => prepared.id("buyer", b.source)),
  );
  for (const { handle } of changes.pending.values()) {
    if (handle.kind !== "grant") continue;
    const actual = await grantStamp(query, handle);
    const keep =
      protectedAccounts.has(handle.account) ||
      !eligibleAccounts.has(handle.account);
    if (changes.compare(handle, actual, undefined, keep) === "preserve")
      retained.add(handle.account);
  }
  for (const { handle } of changes.pending.values()) {
    if (handle.kind !== "buyer") throw new Error("Unplanned change");
    const actual = await inspectImportedBuyer(query, handle.account);
    const keep =
      !reverse ||
      actual.used ||
      retained.has(handle.account) ||
      protectedAccounts.has(handle.account) ||
      !eligibleAccounts.has(handle.account);
    changes.compare(handle, actual.stamp, undefined, keep);
  }
  const members = buyers.filter((b) => b.member).map((b) => b.source);
  const notices = previewTransferNotices(
    source.directory,
    imported,
    members,
    botName,
  );
  // Fresh exclusions are reconciled individually. Never silently withdraw a
  // previous grant because a new export no longer proves the same identity.
  const disputed = new Set(
    rights.review
      .filter((x) => x.reason === "payment-mismatch")
      .map((x) => x.source),
  );
  const conflict = source.entitlements.rights.some(
    (r) => disputed.has(r.id) && old.has(prepared.id("buyer", r.account)),
  );
  const canApply =
    reverse ||
    !(
      conflict ||
      [...protectedAccounts].some((account) => old.has(account)) ||
      review.some((r) =>
        [
          "changed-grant",
          "existing-link",
          "unmapped-right",
          "payment-review",
          "future-lifetime",
          "existing-lifetime",
          "workshop-conflict",
          "source-subscription",
        ].includes(r.reason),
      ) ||
      changes.rows.some(
        (r) => r.handle.kind === "grant" && r.decision === "preserve",
      )
    );
  const report = {
    canApply,
    buyers,
    review,
    unregistered,
    notices,
    changes: changes.counts,
  };
  return { report, rows: changes.rows };
}
