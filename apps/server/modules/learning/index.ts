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
  courses: database.CompletionCourse[],
) {
  return database.mark(account, material, value, courses);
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
  await database.visit(account, material, course, id);
  return id;
}
export function savePosition(update: PositionUpdate) {
  return database.savePosition(update);
}

export function bookmarks(account: string) {
  return database.bookmarks(account);
}
export function setBookmark(account: string, material: string, saved: boolean) {
  return database.setBookmark(account, material, saved);
}
export async function courseHistory(account: string) {
  const [lessons, visits, completions] = await Promise.all([
    database.activity(account),
    database.courseVisits(account),
    database.completions(account),
  ]);
  return { lessons, visits, completions };
}
