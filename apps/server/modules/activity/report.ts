export type Fact = {
  type: string;
  occurredAt: Date;
  objects: {
    account?: string;
    contact?: string;
    order?: string;
    offer?: string;
    kind?: string;
    workshop?: string;
    choice?: string;
    targets?: { kind: string }[];
    payment?: string;
    source?: string;
    linkSource?: string;
  };
};
type Touch = { at: Date; source: string };
type Checkout = { at: Date; binding: { contact: string } | undefined };
function* trace<T extends Fact>(events: T[]) {
  const bindings = new Map<string, { contact: string }>();
  const checkouts = new Map<string, Checkout>();
  const sales = new Map<string, string | undefined>();
  for (const event of events) {
    const {
      type,
      occurredAt,
      objects: { account, contact, order },
    } = event;
    if (account && contact) {
      if (type === "account.linked" || type === "account.link_observed")
        bindings.set(account, { contact });
      if (
        type === "account.unlinked" &&
        bindings.get(account)?.contact === contact
      )
        bindings.delete(account);
    }
    const binding = account ? bindings.get(account) : undefined;
    if (order && type === "checkout.started")
      checkouts.set(order, { at: occurredAt, binding });
    const checkout = order ? checkouts.get(order) : undefined;
    const stable = binding === checkout?.binding ? binding?.contact : undefined;
    if (order && type === "purchase.confirmed") sales.set(order, stable);
    yield {
      event,
      checkout,
      bot:
        contact ??
        (order
          ? sales.has(order)
            ? sales.get(order)
            : stable
          : binding?.contact),
    };
  }
}
export function contactHistory<T extends Fact>(events: T[], contact: string) {
  const history: T[] = [];
  for (const item of trace(events))
    if (item.bot === contact) history.push(item.event);
  return history;
}
function touches(events: Fact[]) {
  const bySubject = new Map<string, Touch[]>();
  for (const { type, occurredAt, objects: o } of events) {
    const subject =
      type === "bot.entered" && o.contact
        ? "bot/" + o.contact
        : type === "offer.opened" && o.account
          ? "site/" + o.account
          : null;
    const source = type === "bot.entered" ? o.source : o.linkSource;
    if (!source || !subject) continue;
    const list = bySubject.get(subject) ?? [];
    list.push({ at: occurredAt, source });
    bySubject.set(subject, list);
  }
  return bySubject;
}

export function salesReport(
  events: Fact[],
  activeMembers: ReadonlySet<string>,
  owners: ReadonlyMap<string, string> = new Map(),
) {
  const entries = touches(events);
  const refunds = new Set<string>();
  const members = new Map<string, { first: Date; payments: number }>();

  const starts = new Set<string>();
  const purchases = new Map<
    string,
    { order: string; first: string | null; last: string | null }
  >();
  for (const { event, checkout, bot } of trace(events)) {
    const {
      type,
      occurredAt,
      objects: { account, contact, order },
    } = event;
    if (type === "bot.entered" && contact) starts.add(contact);
    if (type === "refund.confirmed" && event.objects.payment)
      refunds.add(event.objects.payment);
    if (!account || !order) continue;
    if (type !== "purchase.confirmed" || purchases.has(order)) continue;
    if (event.objects.targets?.some((t) => t.kind === "club")) {
      // Cohorts count today's member. Attribution below must retain the
      // account and Telegram binding that actually existed at checkout.
      const owner = owners.get(account) ?? account;
      const member = members.get(owner) ?? { first: occurredAt, payments: 0 };
      if (member.first > occurredAt) member.first = occurredAt;
      member.payments++;
      members.set(owner, member);
    }
    const path = [
      ...(entries.get("site/" + account) ?? []),
      ...(bot ? (entries.get("bot/" + bot) ?? []) : []),
    ].sort((a, b) => a.at.getTime() - b.at.getTime());
    const known = checkout ? path.filter((t) => t.at <= checkout.at) : [];
    const uncertain =
      checkout && path.some((t) => t.at > checkout.at && t.at <= occurredAt);
    purchases.set(order, {
      order,
      first: known[0]?.source ?? null,
      last: uncertain ? null : (known.at(-1)?.source ?? null),
    });
  }
  const groups = new Map<
    string,
    { month: string; buyers: number; active: number; repeatBuyers: number }
  >();
  let repeatPayments = 0;
  for (const [account, member] of members) {
    const month = member.first.toISOString().slice(0, 7);
    const group = groups.get(month) ?? {
      month,
      buyers: 0,
      active: 0,
      repeatBuyers: 0,
    };
    group.buyers++;
    if (activeMembers.has(account)) group.active++;
    if (member.payments > 1) group.repeatBuyers++;
    repeatPayments += member.payments - 1;
    groups.set(month, group);
  }
  return {
    ...journey(events),
    refunds: refunds.size,
    repeatPayments,
    cohorts: [...groups.values()].sort((a, b) =>
      a.month.localeCompare(b.month),
    ),
    orders: [...purchases.values()],
    uniqueStarts: starts.size,
  };
}

function newSession() {
  return {
    participants: {
      byContact: new Map<string, string>(),
      choices: new Map<string, { choice: string; site: boolean }>(),
    },
    botLiveClicks: 0,
    siteLiveClicks: 0,
    botReplayClicks: 0,
    siteReplayClicks: 0,
    offerClicks: 0,
  };
}

function journey(events: Fact[]) {
  const sources = new Map<
    string,
    { starts: Set<string>; offerOpens: number }
  >();
  const sessions = new Map<string, ReturnType<typeof newSession>>();
  // Each unlink starts a new interval. Only its first verified link may
  // identify bot registrations made while the contact was unbound.
  const accounts = new Map<string, string[]>();
  for (const {
    type,
    objects: { contact, account },
  } of events.toReversed()) {
    if (
      (type === "account.linked" || type === "account.link_observed") &&
      contact &&
      account
    ) {
      const links = accounts.get(contact) ?? [];
      links.push(account);
      accounts.set(contact, links);
    }
  }
  let materialsDelivered = 0,
    lessonOpens = 0,
    programmeOpens = 0,
    offerOpens = 0,
    checkouts = 0,
    accessIssued = 0;
  for (const { type, objects: o } of events) {
    if (type === "delivery.delivered" && o.kind === "material")
      materialsDelivered++;
    if (type === "lesson.opened") lessonOpens++;
    if (type === "programme.opened") programmeOpens++;
    if (type === "offer.opened") offerOpens++;
    if (type === "checkout.started") checkouts++;
    if (type === "access.issued" || type === "access.issued_observed")
      accessIssued++;
    const source = type === "offer.opened" ? o.linkSource : o.source;
    if (source) {
      const row = sources.get(source) ?? {
        starts: new Set<string>(),
        offerOpens: 0,
      };
      if (type === "bot.entered" && o.contact) row.starts.add(o.contact);
      if (type === "offer.opened") row.offerOpens++;
      sources.set(source, row);
    }
    if (
      type === "account.unlinked" &&
      o.contact &&
      accounts.get(o.contact)?.at(-1) === o.account
    )
      accounts.get(o.contact)?.pop();
    if (!o.workshop) continue;
    const session = sessions.get(o.workshop) ?? newSession();
    const account = o.account ?? (o.contact && accounts.get(o.contact)?.at(-1));
    const previous =
      type !== "workshop.registered" && o.contact
        ? session.participants.byContact.get(o.contact)
        : undefined;
    const identity =
      previous ??
      (account
        ? "account/" + account
        : o.contact
          ? "contact/" + o.contact
          : null);
    if (
      (type === "workshop.registered" || type === "workshop.changed") &&
      identity &&
      o.choice
    ) {
      const first = session.participants.choices.get(identity);
      if (o.contact) session.participants.byContact.set(o.contact, identity);
      session.participants.choices.set(identity, {
        choice: o.choice,
        site: first?.site ?? Boolean(o.account),
      });
    }
    if (type === "workshop.cancelled" && identity)
      session.participants.choices.delete(identity);
    if (type === "workshop.live_clicked")
      session[o.account ? "siteLiveClicks" : "botLiveClicks"]++;
    if (type === "workshop.replay_clicked")
      session[o.account ? "siteReplayClicks" : "botReplayClicks"]++;
    if (type === "workshop.offer_clicked") session.offerClicks++;
    sessions.set(o.workshop, session);
  }
  return {
    materialsDelivered,
    lessonOpens,
    programmeOpens,
    offerOpens,
    checkouts,
    accessIssued,
    bySource: [...sources].map(([source, { starts, offerOpens }]) => ({
      source,
      uniqueStarts: starts.size,
      offerOpens,
    })),
    workshops: [...sessions].map(
      ([
        workshop,
        {
          participants: { choices },
          ...clicks
        },
      ]) => ({
        workshop,
        registrations: choices.size,
        siteRegistrations: [...choices.values()].filter((c) => c.site).length,
        botRegistrations: [...choices.values()].filter((c) => !c.site).length,
        live: [...choices.values()].filter((c) => c.choice === "live").length,
        replay: [...choices.values()].filter((c) => c.choice === "replay")
          .length,
        liveClicks: clicks.botLiveClicks + clicks.siteLiveClicks,
        replayClicks: clicks.botReplayClicks + clicks.siteReplayClicks,
        ...clicks,
        attendees: null,
        viewers: null,
      }),
    ),
  };
}
