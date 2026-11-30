import { createHash } from "node:crypto";
import { sampleFile } from "../../../../packages/contracts/telegram.js";
import { readDeliveredFiles } from "../funnels/index.js";
import type { materialDeliveries } from "../activity/index.js";

const sampleId = createHash("sha256")
  .update(sampleFile.title)
  .update("\0")
  .update(sampleFile.content)
  .digest("hex");
export async function deliveredFiles(
  receipts: Awaited<ReturnType<typeof materialDeliveries>>,
  includeContent: boolean,
) {
  const rows = await readDeliveredFiles(
    receipts.map((r) => r.delivery).filter((id) => id !== null),
    includeContent,
  );
  const byDelivery = new Map(rows.map((row) => [row.delivery, row]));
  const seen = new Set<string>();
  const files = [];
  for (const receipt of receipts) {
    const file = receipt.delivery
      ? byDelivery.get(receipt.delivery)
      : {
          ...sampleFile,
          id: sampleId,
          content: includeContent ? sampleFile.content : null,
        };
    if (!file || seen.has(file.id)) continue;
    seen.add(file.id);
    files.push({
      id: file.id,
      title: file.title,
      content: file.content,
      source: receipt.source,
      recent: receipt.received.toISOString(),
    });
  }
  return files;
}
