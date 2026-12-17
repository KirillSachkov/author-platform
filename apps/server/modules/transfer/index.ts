export { reconcileBuyers } from "./directory.js";
export { reconcileRights } from "./rights.js";
export { planTransferChange } from "./ledger.js";
export { previewTransferNotices } from "./notices.js";
export { TransferError } from "./snapshot.js";

import * as transferStore from "./adapters/database.js";
export function executeTransfer(
  ...args: Parameters<typeof transferStore.executeTransfer>
) {
  return transferStore.executeTransfer(...args);
}

import { formerSlug } from "../../../../packages/contracts/transfer-entry.js";
export function formerLessonFor(value: string) {
  const slug = formerSlug.safeParse(value);
  return slug.success
    ? transferStore.resolveFormerLesson(slug.data)
    : Promise.resolve(null);
}
