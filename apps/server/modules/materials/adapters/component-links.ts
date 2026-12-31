import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  clubComponent,
  draft,
  type BlockBody,
  type Draft,
} from "../../../../../packages/contracts/materials.js";

// cedd639b parses every block before hiding unpublished resources. Keep the
// private fields out of that representation, including in conflict variants.
// Custom UUIDv8 placeholders cannot resolve to a catalogue UUIDv4.
const links = z.record(z.uuid(), clubComponent);
export const storedDraft = draft.extend({ component_links: links });

function remap(blocks: Draft["blocks"], map: (body: BlockBody) => BlockBody) {
  return blocks.map((b) => ({
    ...b,
    body: map(b.body),
    alternatives: b.alternatives.map(map),
  }));
}

export function storeBlocks(row: Draft, previous: z.infer<typeof links>) {
  // restoreDraft shares the original objects. Edits replace bodies, so keep
  // the exact UUID of each untouched block or alternative across rollback.
  const prior = new Map(
    Object.entries(previous).map(([id, body]) => [body, id] as const),
  );
  const refs: z.infer<typeof links> = {};
  const blocks = remap(row.blocks, (body) => {
    if (body.kind !== "clubComponent") return body;
    const uuid = randomUUID();
    const resourceId =
      prior.get(body) ?? uuid.slice(0, 14) + "8" + uuid.slice(15);
    refs[resourceId] = body;
    return { kind: "resource", resourceId, text: "Компонент клуба" };
  });
  return [JSON.stringify(blocks), JSON.stringify(refs)];
}
export function restoreDraft({
  component_links,
  ...row
}: z.infer<typeof storedDraft>): Draft {
  return {
    ...row,
    blocks: remap(row.blocks, (body) =>
      body.kind === "resource"
        ? (component_links[body.resourceId] ?? body)
        : body,
    ),
  };
}
