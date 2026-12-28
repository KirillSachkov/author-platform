import type { SourceDirectory } from "../../../../packages/contracts/transfer.js";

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

export function currentBindings(links: SourceDirectory["links"]) {
  const current: SourceDirectory["links"] = [];
  for (const history of byKey(links, (l) =>
    JSON.stringify([l.ref, l.identity]),
  ).values()) {
    const latest = history.reduce((a, b) => (a.version > b.version ? a : b));
    const newest = history.filter((l) => l.version === latest.version);
    current.push(...newest.filter((l) => l.state === "verified"));
  }
  return current;
}
