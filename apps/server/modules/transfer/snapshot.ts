import { createHmac } from "node:crypto";
import type { TransferSnapshot } from "../../../../packages/contracts/transfer.js";

export class TransferError extends Error {}
export type State = {
  seed: string;
  series: string | null;
  revision: number;
  boundary: string | null;
  inventory: string[];
  digest: string | null;
  as_of: Date | null;
  reversed: boolean;
  clock: Date;
};

// Use the same key ordering for a parsed command and a handle read from JSONB.
export function privateHash(seed: string, object: unknown) {
  const text = JSON.stringify(object, (_, v: unknown) => {
    if (v && typeof v === "object" && !Array.isArray(v))
      return Object.fromEntries(
        Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      );
    return v;
  });
  return createHmac("sha256", seed).update(text).digest("hex");
}

export function prepareSnapshot(
  state: State,
  source: TransferSnapshot,
  reverse: boolean,
) {
  const { series, revision, asOf, directory, entitlements, destinations } =
    source;
  const hash = (value: unknown) => privateHash(state.seed, [series, value]);
  const digest = hash(source);
  const boundary = hash([
    directory.issuer,
    directory.oldBot,
    directory.newBot,
    entitlements.original,
    entitlements.cutover,
    destinations.club,
  ]);
  const repeat = revision === state.revision;
  if (
    (state.series && state.series !== series) ||
    (state.boundary && boundary !== state.boundary) ||
    (state.as_of && asOf < state.as_of.toISOString()) ||
    new Date(asOf) > state.clock ||
    revision < state.revision ||
    (repeat && digest !== state.digest) ||
    (reverse && !repeat) ||
    (state.reversed && !reverse && repeat)
  )
    throw new TransferError("stale_transfer");
  // Missing accounts, payments or grants are never an implicit revocation.
  // A delta carries the original keys with an explicit end or refund.
  const inventory = [
    ...directory.accounts.map((a) => hash(["account", a.id, a.ref])),
    ...destinations.materials.map((m) =>
      hash(["material", m.id, m.slug, m.target]),
    ),
    ...destinations.courses.map((c) => hash(["course", c.id, c.target])),
    ...destinations.recordings.map((r) =>
      hash(["recording", r.id, r.target, r.material]),
    ),
    ...destinations.communities.map((c) =>
      hash(["community", c.id, c.target, c.chat]),
    ),
    ...entitlements.payments.map((p) => hash(["payment", p.id, p.account])),
    ...entitlements.rights.map((r) =>
      hash(["right", r.id, r.account, r.basis, r.payment, r.kind, r.target]),
    ),
  ];
  const next = new Set(inventory);
  if (state.inventory.some((k) => !next.has(k)))
    throw new TransferError("incomplete_transfer");
  function identifier(kind: string, key: string) {
    const value = hash(["id", kind, key]);
    return [
      value.slice(0, 8),
      value.slice(8, 12),
      "8" + value.slice(13, 16),
      "a" + value.slice(17, 20),
      value.slice(20, 32),
    ].join("-");
  }
  return {
    id: identifier,
    hash,
    digest,
    boundary,
    inventory,
    same: repeat && reverse === state.reversed,
  };
}
export type Prepared = ReturnType<typeof prepareSnapshot>;
