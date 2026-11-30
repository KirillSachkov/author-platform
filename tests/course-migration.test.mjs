import { test } from "node:test";
import assert from "node:assert/strict";
import {
  planSnapshot,
  syntheticSnapshot,
} from "../tools/scenarios/course-migration.mjs";

const target = {
  course: "course",
  group: "group",
  publications: [{ id: "lesson", open: false }],
  materials: { light: "lesson" },
  accounts: { reader: "student" },
};
test("миграция сохраняет границы курса и переносит только явно пройденный урок", () => {
  const snapshot = syntheticSnapshot();
  const result = planSnapshot(snapshot, target, Date.parse("2030-01-01"));
  assert.deepEqual(result.rights.map((r) => r.kind).sort(), [
    "community",
    "course",
  ]);
  assert.deepEqual(
    result.reads.map((r) => r.readAt),
    ["2020-05-01T10:00:00.000Z"],
  );
  assert.deepEqual(result.aliases, {
    "/materials/morning-light": "/lessons/lesson",
  });
  assert.ok(result.review.some((r) => r.includes("unmatched")));
  const expanded = planSnapshot(
    snapshot,
    {
      ...target,
      publications: [...target.publications, { id: "extra", open: false }],
    },
    Date.now(),
  );
  assert.equal(
    expanded.rights.some((r) => r.kind === "course"),
    false,
  );
});
test("спорная связь, узкое покрытие и снятая отметка не расширяют доступ", () => {
  const snapshot = syntheticSnapshot();
  snapshot.reading[0] = { ...snapshot.reading[0], isRead: false, readAt: null };
  snapshot.community[0].linkRevision++;
  let result = planSnapshot(snapshot, target, Date.parse("2030-01-01"));
  assert.deepEqual(
    result.rights.map((r) => r.kind),
    ["course"],
  );
  assert.deepEqual(result.reads, []);
  snapshot.grants[0].coverage = { productIds: [], materialIds: ["light"] };
  result = planSnapshot(snapshot, target, Date.parse("2030-01-01"));
  assert.deepEqual(result.rights, []);
  assert.ok(result.review.includes("scope:original"));
  snapshot.published[0].access = "unknown";
  result = planSnapshot(snapshot, target, Date.parse("2030-01-01"));
  assert.deepEqual(result.aliases, {});
  assert.ok(result.review.includes("publication:light"));
});
