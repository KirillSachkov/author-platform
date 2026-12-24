import type { TransferRoster } from "../../../../packages/contracts/transfer-roster.js";

export type RosterEntry = {
  telegram: string;
  state: "eligible" | "excluded";
  reason: string | null;
};
// Refusals win over any group. A monthly payer keeps the paid terms, and one
// who is also in the course group waits for the owner's decision.
export function planRoster(roster: TransferRoster) {
  const refused = new Map(roster.refused.map((r) => [r.telegram, r.reason]));
  const monthly = new Set(roster.monthly);
  const inGroup = (kind: "community" | "course") =>
    new Set(
      roster.groups.filter((g) => g.kind === kind).flatMap((g) => g.members),
    );
  const community = inGroup("community");
  const course = inGroup("course");
  const entries = [
    ...new Set([...community, ...course, ...monthly, ...refused.keys()]),
  ]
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
  return entries;
}
