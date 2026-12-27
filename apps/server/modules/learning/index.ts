import { readOnce } from "../../../../packages/runtime/request-reads.js";
import type { PositionUpdate } from "./position.js";
import { randomUUID } from "node:crypto";
import * as database from "./adapters/database.js";

export function activity(account: string) {
  return database.activity(account);
}
export function completed(account: string, material: string) {
  return database.completed(account, material);
}
export function mark(
  account: string,
  material: string,
  value: boolean,
  readComposition: Parameters<typeof database.mark>[3],
) {
  return database.mark(account, material, value, readComposition);
}
export function positions(account: string, recordings: string[]) {
  return database.positions(account, recordings);
}
export function position(account: string, recording: string) {
  return database.position(account, recording);
}
export async function visit(
  account: string,
  material: string,
  course: string | null,
) {
  const id = randomUUID();
  return (await database.visit(account, material, course, id)) ? id : null;
}
export function savePosition(update: PositionUpdate) {
  return database.savePosition(update);
}

export function bookmarks(account: string) {
  return readOnce(["bookmarks", account], () => database.bookmarks(account));
}
export function setBookmark(account: string, material: string, saved: boolean) {
  return database.setBookmark(account, material, saved);
}
export function courseHistory(
  account: string,
  scope?: Parameters<typeof database.courseHistory>[1],
) {
  return readOnce(["courseHistory", account, scope], () =>
    database.courseHistory(account, scope),
  );
}

import { planMerge as combineLearningPlan } from "./adapters/merge.js";
export function combineLearning(
  ...args: Parameters<typeof combineLearningPlan>
) {
  return combineLearningPlan(...args);
}

import * as transferLearning from "./adapters/transfer.js";
export function progressStamp(
  ...args: Parameters<typeof transferLearning.progressStamp>
) {
  return transferLearning.progressStamp(...args);
}
export function removeImportedProgress(
  ...args: Parameters<typeof transferLearning.removeImportedProgress>
) {
  return transferLearning.removeImportedProgress(...args);
}
export function importProgress(
  ...args: Parameters<typeof transferLearning.importProgress>
) {
  return transferLearning.importProgress(...args);
}
export type { ProgressHandle } from "./transfer.js";
export function savedResources(account: string) {
  return database.savedResources(account);
}
export function saveResourceBookmark(
  account: string,
  id: string,
  saved: boolean,
) {
  return database.saveResourceBookmark(account, id, saved);
}
