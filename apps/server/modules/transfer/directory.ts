import {
  sourceDirectory,
  type SourceDirectory,
} from "../../../../packages/contracts/transfer.js";

export interface Buyer {
  source: string;
  email: string | null;
  telegram: string | null;
}
export interface Exception {
  source: string;
  reason: string;
}

export function byKey<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const name = key(item);
    const group = groups.get(name);
    if (group) group.push(item);
    else groups.set(name, [item]);
  }
  return groups;
}

type Account = SourceDirectory["accounts"][number];

export function currentBindings(links: SourceDirectory["links"]) {
  const current: SourceDirectory["links"] = [];
  const ambiguous = new Set<string>();
  for (const history of byKey(links, (l) =>
    JSON.stringify([l.ref, l.identity]),
  ).values()) {
    const latest = history.reduce((a, b) => (a.version > b.version ? a : b));
    const newest = history.filter((l) => l.version === latest.version);
    if (newest.length !== 1) ambiguous.add(latest.ref);
    current.push(...newest.filter((l) => l.state === "verified"));
  }
  return { current, ambiguous };
}

function indexDirectory(directory: SourceDirectory) {
  const { accounts, logins, links, contacts } = directory;
  const { current, ambiguous } = currentBindings(links);
  const byIdentity = byKey(contacts, (c) => c.identity);
  const byReference = byKey(accounts, (a) => a.ref);
  const byAccount = byKey(accounts, (a) => a.id);
  const login = byKey(logins, (l) => l.account);
  const subject = byKey(logins, (l) => JSON.stringify([l.issuer, l.subject]));
  const verified = byKey(current, (l) => l.ref);
  const claims = new Map<string, Set<string>>();
  function claim(method: string | undefined, account: string) {
    if (!method) return;
    const owners = claims.get(method) ?? new Set<string>();
    owners.add(account);
    claims.set(method, owners);
  }
  for (const item of logins) {
    claim(item.telegram, item.account);
    claim(item.email, item.account);
  }
  for (const link of current) {
    for (const person of byIdentity.get(link.identity) ?? []) {
      for (const account of byReference.get(link.ref) ?? [])
        claim(person.telegram, account.id);
    }
  }
  const shared = (method: string | null) =>
    method && (claims.get(method)?.size ?? 0) > 1;
  function resolve({ id, ref, state }: Account): Buyer | string {
    if (state !== "active") return state;
    if (byAccount.get(id)?.length !== 1 || byReference.get(ref)?.length !== 1)
      return "duplicate-account";
    const methods = login.get(id) ?? [];
    const auth = methods[0];
    if (!auth) return "no-login";
    if (auth.issuer !== directory.issuer) return "issuer";
    if (
      methods.length !== 1 ||
      subject.get(JSON.stringify([auth.issuer, auth.subject]))?.length !== 1
    )
      return "duplicate-login";
    const bindings = verified.get(ref) ?? [];
    if (ambiguous.has(ref) || bindings.length > 1) return "duplicate-link";
    const binding = bindings[0];
    const identities = binding && byIdentity.get(binding.identity);
    const person = identities?.[0];
    if (
      binding &&
      (!person || identities?.length !== 1 || person.bot !== directory.oldBot)
    )
      return "bot-identity";
    if (person && auth.telegram && auth.telegram !== person.telegram)
      return "telegram-mismatch";
    const telegram = auth.telegram ?? person?.telegram ?? null;
    const email = auth.email ?? null;
    if (!email && !telegram) return "no-login";
    if (shared(telegram)) return "duplicate-telegram";
    if (shared(email)) return "duplicate-email";
    return { source: id, email, telegram };
  }
  const orphans: Exception[] = [];
  for (const item of logins)
    if (!byAccount.has(item.account))
      orphans.push({ source: item.account, reason: "orphan-login" });
  for (const link of current)
    if (!byReference.has(link.ref))
      orphans.push({ source: link.ref, reason: "orphan-link" });
  return { resolve, orphans, verified };
}

export function withoutCabinet(directory: SourceDirectory) {
  const linked = new Set(directory.links.map((l) => l.identity));
  const known = new Set(directory.logins.map((l) => l.telegram));
  return (contact: SourceDirectory["contacts"][number]) =>
    !linked.has(contact.identity) && !known.has(contact.telegram);
}
export function reconcileBuyers(input: unknown) {
  const directory = sourceDirectory.parse(input);
  const { resolve, orphans, verified } = indexDirectory(directory);
  const review: Exception[] = [...orphans];
  const buyers: Buyer[] = [];
  for (const account of directory.accounts) {
    const result = resolve(account);
    if (typeof result === "string")
      review.push({ source: account.id, reason: result });
    else buyers.push(result);
  }
  return {
    buyers,
    review,
    verified,
    unregistered: directory.contacts
      .filter(withoutCabinet(directory))
      .map((c) => c.identity),
  };
}
