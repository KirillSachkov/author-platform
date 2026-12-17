import type { TransferSnapshot } from "../../../../../packages/contracts/transfer.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { transferProgrammes } from "../../catalogue/index.js";
import { transferPublications } from "../../materials/index.js";
import { progressStamp, importProgress } from "../../learning/index.js";
import type { Changes } from "../changes.js";
import type { Exception } from "../directory.js";
import { TransferError } from "../snapshot.js";

function unmapped(): never {
  throw new TransferError("unverified_transfer_map");
}

// A valid UUID alone says nothing about the edition or its visibility.
async function approvedMap(query: TransactionQuery, source: TransferSnapshot) {
  const { courses, materials, recordings } = source.destinations;
  const published = await transferPublications(
    query,
    materials.map((m) => m.target),
  );
  const lessons = new Map(materials.map((m) => [m.id, m.target]));
  for (const m of materials) {
    const actual = published.materials.get(m.target);
    if (!actual || actual.open !== m.open || actual.version !== m.version)
      unmapped();
  }
  const programmes = await transferProgrammes(
    query,
    courses.map((c) => c.target),
  );
  for (const course of courses) {
    const current = programmes.get(course.target);
    if (
      !current ||
      current.length !== course.materials.length ||
      course.materials.some((key, i) => lessons.get(key) !== current[i])
    )
      unmapped();
  }
  const videos = new Map<string, string>();
  for (const recording of recordings) {
    const current = published.recordings.get(recording.target);
    if (!current || current.material !== lessons.get(recording.material))
      unmapped();
    videos.set(recording.id, recording.target);
  }
  return (item: TransferSnapshot["progress"][number]) => {
    if (item.kind !== "position") return lessons.get(item.target) ?? unmapped();
    const id = videos.get(item.target) ?? unmapped();
    const duration = published.recordings.get(id)!.duration_seconds;
    if (duration !== null && item.seconds > duration) unmapped();
    return id;
  };
}

export async function planLibrary(
  query: TransactionQuery,
  source: TransferSnapshot,
  changes: Changes,
  accounts: Map<string, string>,
  review: Exception[],
  retained: Set<string>,
  protectedAccounts: Set<string>,
  reverse: boolean,
) {
  const aliases = new Map(
    (
      await query<{ slug: string; stamp: string }>(
        "SELECT slug,coalesce(transfer_stamp::text,'local') AS stamp FROM transfer_alias",
      )
    ).rows.map((r) => [r.slug, r.stamp]),
  );
  if (!reverse) {
    const resolve = await approvedMap(query, source);
    for (const { slug, target } of source.destinations.materials) {
      const decision = changes.compare(
        { kind: "alias", slug },
        aliases.get(slug) ?? null,
        {
          content: target,
          insert: async () =>
            (
              await query<{ stamp: string }>(
                "INSERT INTO transfer_alias(slug,material,transfer_stamp) VALUES($1,$2,gen_random_uuid()) RETURNING transfer_stamp AS stamp",
                [slug, target],
              )
            ).rows[0]!.stamp,
        },
      );
      if (decision === "preserve")
        review.push({ source: slug, reason: "existing-link" });
    }
    for (const item of source.progress) {
      const account = accounts.get(item.account);
      if (!account) {
        review.push({ source: item.account, reason: "orphan-progress" });
        continue;
      }
      const key = { kind: item.kind, account, target: resolve(item) };
      const action = changes.compare(key, await progressStamp(query, key), {
        content: item,
        insert: () => importProgress(query, key, item),
      });
      if (action === "preserve") {
        retained.add(account);
        review.push({ source: item.account, reason: "local-progress" });
      }
    }
  }
  for (const { handle } of changes.pending.values()) {
    if (handle.kind === "alias") {
      changes.compare(handle, aliases.get(handle.slug) ?? null);
    } else if (handle.kind !== "buyer" && handle.kind !== "grant") {
      const actual = await progressStamp(query, handle);
      if (
        changes.compare(
          handle,
          actual,
          undefined,
          protectedAccounts.has(handle.account),
        ) === "preserve"
      )
        retained.add(handle.account);
    }
  }
}

export async function removeAlias(
  query: TransactionQuery,
  slug: string,
  stamp: string,
) {
  const { rows } = await query(
    "DELETE FROM transfer_alias WHERE slug=$1 AND transfer_stamp=$2 RETURNING slug",
    [slug, stamp],
  );
  if (!rows.length) throw new Error("Alias changed");
}
