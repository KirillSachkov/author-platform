import type {
  Entitlement,
  TransferSnapshot,
} from "../../../../packages/contracts/transfer.js";
import { clubId } from "../../../../packages/contracts/club-id.js";
import type { GrantHandle, GrantWindow } from "../access/index.js";
import type { Prepared } from "./snapshot.js";
import type { Exception } from "./directory.js";

export function transferGrants(
  prepared: Prepared,
  snapshot: TransferSnapshot,
  source: string,
  account: string,
  member: boolean,
  active: Entitlement[],
  review: Exception[],
) {
  const { destinations, entitlements } = snapshot;
  const grants: { handle: GrantHandle; window: GrantWindow }[] = [];
  function add(
    basis: string,
    right: GrantHandle["right"],
    target: string,
    window: GrantWindow,
  ) {
    grants.push({
      handle: { kind: "grant", account, basis, right, target },
      window,
    });
  }
  if (member) {
    const basis = prepared.id("lifetime", source);
    const window = {
      startsAt: entitlements.cutover,
      expiresAt: null,
      cohort: true,
    };
    add(basis, "club", clubId, window);
    for (const entry of destinations.club)
      add(basis, "community", entry.target, window);
  }
  for (const r of active) {
    // The retired course becomes the club. Only its separately approved
    // replacement, if supplied, may also receive the original course term.
    const table =
      r.kind === "course"
        ? destinations.courses
        : r.kind === "material"
          ? destinations.materials
          : destinations.communities;
    const target = table.find((entry) => entry.id === r.target)?.target;
    if (!target) {
      if (r.kind !== "course" || r.target !== entitlements.original)
        review.push({ source: r.id, reason: "unmapped-right" });
      continue;
    }
    const ends =
      r.revokedAt && (!r.expiresAt || r.revokedAt < r.expiresAt)
        ? r.revokedAt
        : r.expiresAt;
    const basis = r.payment
      ? prepared.id("payment", r.payment)
      : prepared.id("entitlement", r.id);
    add(basis, r.kind, target, {
      startsAt: r.startsAt,
      expiresAt: ends,
      cohort: false,
    });
  }
  return grants;
}
