import { monthName, moscowMonth, type Facts } from "./people.js";

export type Term = Facts["club"][number];
function joined(terms: Term[]): Term {
  const since = terms.flatMap((t) => (t.since ? [+t.since] : []));
  const until = terms.map((t) => t.until);
  return {
    account: terms[0]!.account,
    since: since.length ? new Date(Math.min(...since)) : null,
    until: until.includes(null)
      ? null
      : new Date(Math.max(...until.map((u) => +u!))),
    active: terms.some((t) => t.active),
  };
}
/** Money tells a subscriber from a person with full access. A moved or given place was never
 *  sold, so it takes no part in the funnels, the retention and the losses. */
export function splitTerms(
  terms: (Term & { purchase: string })[],
  sold: ReadonlySet<string>,
) {
  const club: Term[] = [];
  const full: Term[] = [];
  for (const account of new Set(terms.map((t) => t.account))) {
    const all = terms.filter((t) => t.account === account);
    const bought = all.filter((t) => sold.has(t.purchase));
    const own = bought.length ? joined(bought) : null;
    // A gift may prolong the bought place.
    if (own?.active)
      club.push({ ...own, until: joined(all.filter((t) => t.active)).until });
    else {
      if (own) club.push(own);
      const given = all.filter((t) => t.active);
      if (given.length) full.push(joined(given));
    }
  }
  return { club, full };
}

/** How the membership changed. A place given back or run out is a loss of its last day. */
export function membership(terms: Facts["club"], now: Date) {
  const month = moscowMonth(now);
  const previous = moscowMonth(now, 1);
  const before = terms.filter(
    (t) =>
      (!t.since || t.since < previous) && (!t.until || t.until >= previous),
  );
  return {
    joined: terms.filter((t) => t.since && t.since >= month).length,
    gone: terms.filter((t) => !t.active && t.until && t.until >= month).length,
    retained: {
      month: monthName(previous),
      before: before.length,
      kept: before.filter((t) => !t.until || t.until >= month).length,
    },
  };
}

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
  count: number,
) {
  return Array.from({ length: count }, (_, i) => {
    const from = moscowMonth(now, count - 1 - i);
    const to = moscowMonth(now, count - 2 - i);
    const own = payments.filter((p) => p.at >= from && p.at < to);
    const kept = own.filter((p) => !p.refunded);
    return {
      month: monthName(from),
      amount: kept.reduce((sum, p) => sum + p.amount, 0),
      payments: own.length,
      returned: own.length - kept.length,
    };
  });
}
