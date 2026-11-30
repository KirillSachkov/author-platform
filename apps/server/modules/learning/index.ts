import type { PositionUpdate } from "./position.js";
import { randomUUID } from "node:crypto";
import * as database from "./adapters/database.js";

export function activity(account: string) {
  return database.activity(account);
}
export function completed(account: string, material: string) {
  return database.completed(account, material);
}
export function mark(account: string, material: string, value: boolean) {
  return database.mark(account, material, value);
}
export function position(account: string, recording: string) {
  return database.position(account, recording);
}
export async function continuations(
  account: string,
  programmes: { id: string; materials: string[] }[],
  materials: { id: string; videoBlocks: string[]; lastBlock: string | null }[],
) {
  const visits = await database.courseVisits(account);
  const anchors = new Map(
    materials.map((m) => [
      m.id,
      m.lastBlock && m.videoBlocks.includes(m.lastBlock)
        ? "#video-" + m.lastBlock
        : "",
    ]),
  );
  const courses = new Map<string, string>();
  for (const programme of programmes) {
    const eligible = new Set(programme.materials);
    const latest = visits.find(
      (v) =>
        v.course === programme.id &&
        eligible.has(v.material) &&
        anchors.has(v.material),
    );
    if (latest)
      courses.set(
        programme.id,
        "/courses/" +
          programme.id +
          "/lessons/" +
          latest.material +
          (anchors.get(latest.material) ?? ""),
      );
  }
  return { courses, anchors };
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
