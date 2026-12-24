import type { TransferSnapshot } from "../../../../packages/contracts/transfer.js";
import type { TransferRoster } from "../../../../packages/contracts/transfer-roster.js";
import { byKey, currentBindings } from "./directory.js";

type Refusal = TransferRoster["refused"][number]["reason"];
type Reason = Refusal | "monthly" | "monthly-in-course";
export type RosterEntry = {
  telegram: string;
  state: "eligible" | "excluded";
  reason: Reason | null;
};

// The previous platform already knows who was refunded, revoked or blocked.
// A valid right in any cabinet of the same person outweighs an earlier refund.
export function snapshotRefusals({
  directory,
  entitlements,
}: Pick<TransferSnapshot, "directory" | "entitlements">) {
  const { cutover, original } = entitlements;
  const payments = new Map(entitlements.payments.map((p) => [p.id, p.state]));
  const contacts = byKey(directory.contacts, (c) => c.identity);
  const links = byKey(currentBindings(directory.links).current, (l) => l.ref);
  // A refund of another product says nothing about the course.
  const otherPayments = new Set(
    entitlements.rights
      .filter((r) => r.kind !== "course" || r.target !== original)
      .map((r) => r.payment),
  );
  const refunds = new Set(
    entitlements.payments
      .filter((p) => p.state === "refunded" && !otherPayments.has(p.id))
      .map((p) => p.account),
  );
  const logins = byKey(directory.logins, (l) => l.account);
  const rights = byKey(
    entitlements.rights.filter(
      (r) => r.kind === "course" && r.target === original,
    ),
    (r) => r.account,
  );
  const refused = new Map<string, Refusal>();
  const holders = new Set<string>();
  for (const { id, ref, state } of directory.accounts) {
    const own = rights.get(id) ?? [];
    const refunded =
      refunds.has(id) ||
      own.some((r) => r.payment && payments.get(r.payment) === "refunded");
    const holds = own.some(
      (r) =>
        r.startsAt <= cutover &&
        (!r.expiresAt || cutover < r.expiresAt) &&
        (!r.revokedAt || cutover < r.revokedAt) &&
        (!r.payment || payments.get(r.payment) === "paid"),
    );
    const reason: Refusal | null =
      state !== "active"
        ? state
        : holds
          ? null
          : refunded
            ? "refund"
            : own.some((r) => r.revokedAt && r.revokedAt <= cutover)
              ? "revoked"
              : null;
    const people = [
      ...(logins.get(id) ?? []).map((l) => l.telegram),
      ...(links.get(ref) ?? []).flatMap((l) =>
        (contacts.get(l.identity) ?? []).map((c) => c.telegram),
      ),
    ];
    for (const telegram of people) {
      if (!telegram) continue;
      if (reason) refused.set(telegram, reason);
      else if (holds) holders.add(telegram);
    }
  }
  for (const [telegram, reason] of refused)
    if (holders.has(telegram) && (reason === "refund" || reason === "revoked"))
      refused.delete(telegram);
  return refused;
}

// Refusals win over any group. A monthly payer keeps the paid terms, and one
// who is also in the course group waits for the owner's decision.
export function planRoster(
  roster: TransferRoster,
  known: ReadonlyMap<string, Refusal> = new Map(),
) {
  const refused = new Map([
    ...known,
    ...roster.refused.map((r) => [r.telegram, r.reason] as const),
  ]);
  const monthly = new Set(roster.monthly);
  const inGroup = (kind: "community" | "course") =>
    new Set(
      roster.groups.filter((g) => g.kind === kind).flatMap((g) => g.members),
    );
  const community = inGroup("community");
  const course = inGroup("course");
  return [...new Set([...community, ...course, ...monthly, ...refused.keys()])]
    .sort()
    .map((telegram): RosterEntry => {
      const reason =
        refused.get(telegram) ??
        (monthly.has(telegram)
          ? course.has(telegram)
            ? "monthly-in-course"
            : "monthly"
          : null);
      return { telegram, state: reason ? "excluded" : "eligible", reason };
    });
}
