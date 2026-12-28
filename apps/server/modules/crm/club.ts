import { monthName, moscowMonth, type Facts } from "./people.js";

/** Of those who joined in one month, how many still had a place at the end of each month since. */
export function cohorts(terms: Facts["club"], now: Date) {
  const months = new Map<string, { until: Date | null }[]>();
  for (const term of terms) {
    if (!term.since) continue;
    const month = monthName(term.since);
    months.set(month, [...(months.get(month) ?? []), term]);
  }
  const current = moscowMonth(now);
  return [...months]
    .sort(([a], [b]) => b.localeCompare(a))
    .slice(0, 12)
    .map(([month, members]) => {
      const kept: number[] = [];
      // The current month has not ended, so it is measured now.
      for (let n = 0; ; n++) {
        const [year, index] = month.split("-").map(Number) as [number, number];
        const start = moscowMonth(new Date(Date.UTC(year, index - 1 + n, 15)));
        if (start > current) break;
        const end = moscowMonth(new Date(Date.UTC(year, index + n, 15)));
        const at = end < now ? end : now;
        kept.push(members.filter((m) => !m.until || m.until >= at).length);
      }
      return { month, buyers: members.length, kept };
    });
}
export function revenue(
  payments: { at: Date; amount: number; refunded: boolean }[],
  now: Date,
  count = 12,
) {
  return Array.from({ length: count }, (_, i) => {
    const from = moscowMonth(now, count - 1 - i);
    const to = moscowMonth(now, count - 2 - i);
    return {
      month: monthName(from),
      amount: payments
        .filter((p) => !p.refunded && p.at >= from && p.at < to)
        .reduce((sum, p) => sum + p.amount, 0),
    };
  });
}
