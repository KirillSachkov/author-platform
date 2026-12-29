import {
  type ClubMonths,
  recurringClub,
  type Part,
} from "../../../../packages/contracts/commerce.js";

export type DeclinedRenewal = {
  parent: string;
  due: Date;
  months: ClubMonths;
  amount: number;
  regular: number | null;
  remaining: number | null;
  parts: Part[];
};

// This is the first payment on a new agreement. The declined charge did
// not consume a discount period. The original offer may already be retired.
export function expiredSubscription(s: DeclinedRenewal, now: Date) {
  const until = s.due.getTime() + 72 * 60 * 60 * 1000;
  if (now < s.due || now.getTime() >= until) return null;
  const club = s.parts.find((p) => p.kind === "club");
  if (!club || club.months !== s.months || !recurringClub(s.parts)) return null;
  const discount =
    s.regular !== null && s.remaining !== 0
      ? { regularAmount: s.regular, periods: s.remaining }
      : undefined;
  if (discount && s.amount >= discount.regularAmount) return null;
  const parts = s.parts.map((p) =>
    p.kind === "club" ? { ...p, recurring: true, discount } : p,
  );
  return { until: new Date(until).toISOString(), parts };
}
