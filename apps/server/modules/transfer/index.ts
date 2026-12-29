export { TransferError } from "./snapshot.js";

import * as transferStore from "./adapters/database.js";
import { formerSlug } from "../../../../packages/contracts/transfer-entry.js";
export function formerLessonFor(value: string) {
  const slug = formerSlug.safeParse(value);
  return slug.success
    ? transferStore.resolveFormerLesson(slug.data)
    : Promise.resolve(null);
}

export { planRoster, snapshotRefusals } from "./roster.js";
import * as rosterStore from "./adapters/roster.js";
export function executeRoster(
  ...args: Parameters<typeof rosterStore.executeRoster>
) {
  return rosterStore.executeRoster(...args);
}
export function claimRosterPlace(telegram: string) {
  return rosterStore.claimRosterPlace(telegram);
}
export function freeClubFor(account: string) {
  return rosterStore.freeClubFor(account);
}
export function recordRosterJoin(
  ...args: Parameters<typeof rosterStore.recordRosterJoin>
) {
  return rosterStore.recordRosterJoin(...args);
}
export function releaseRosterPlace(
  ...args: Parameters<typeof rosterStore.releaseRosterPlace>
) {
  return rosterStore.releaseRosterPlace(...args);
}
