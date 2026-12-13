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

test("поздняя партия получает тот же календарный год и бессрочный курс", () => {
  const snapshot = syntheticSnapshot();
  snapshot.transfer = {
    cutover: "2024-02-29T10:00:00.000Z",
    participants: ["reader"],
  };
  snapshot.grants[0].validUntil = "2024-04-01T00:00:00.000Z";
  const config = { ...target, club: "club", channel: "channel" };
  const expected = [
    ["course", "course", null],
    ["club", "club", "2025-02-28T10:00:00.000Z"],
    ["community", "group", "2025-02-28T10:00:00.000Z"],
    ["community", "channel", "2025-02-28T10:00:00.000Z"],
  ];
  for (const date of ["2024-03-01", "2025-06-01"]) {
    const plan = planSnapshot(snapshot, config, Date.parse(date));
    assert.deepEqual(
      plan.rights
        .filter((r) => r.transfer)
        .map((r) => [r.kind, r.id, r.expires]),
      expected,
    );
  }
  assert.equal(
    planSnapshot(snapshot, config, Date.parse("2024-02-28")).rights.some(
      (r) => r.transfer,
    ),
    false,
  );
});

test("будущий отзыв ограничивает прежний курс и группу", () => {
  const snapshot = syntheticSnapshot();
  snapshot.grants[0].revokedAt = "2026-03-01T00:00:00.000Z";
  const result = planSnapshot(snapshot, target, Date.parse("2026-02-01"));
  assert.deepEqual(
    result.rights.map((r) => r.expires),
    Array(2).fill(snapshot.grants[0].revokedAt),
  );
});

test("после годовщины две действующие выдачи дают одно бессрочное членство", () => {
  const snapshot = syntheticSnapshot();
  const cutover = "2024-02-29T10:00:00.000Z";
  snapshot.transfer = {
    cutover,
    participants: ["reader", "reader"],
    term: "lifetime",
  };
  const manual = snapshot.grants[0];
  manual.validUntil = "2024-03-01T10:00:00.000Z";
  const paid = {
    ...manual,
    source: "purchase",
    id: "paid",
    sourceRef: "paid",
    capabilities: ["materials"],
    validUntil: null,
  };
  snapshot.grants.push(paid);
  const config = { ...target, club: "club", channel: "channel" };
  const plan = (at = "2025-03-01") =>
    planSnapshot(snapshot, config, Date.parse(at));
  const terms = () =>
    plan()
      .rights.filter((r) => r.transfer)
      .map((r) => [r.kind, r.id, r.expires]);
  assert.deepEqual(terms(), [
    ["club", "club", null],
    ["community", "group", null],
    ["community", "channel", null],
  ]);
  assert.ok(!plan("2024-02-28").rights.some((r) => r.transfer));
  paid.refundedAt = cutover;
  assert.equal(terms().length, 3);
  manual.revokedAt = cutover;
  assert.deepEqual(terms(), []);
  assert.ok(plan().review.includes("participant:reader"));
  manual.revokedAt = null;
  snapshot.transfer.participants = [];
  assert.ok(plan().review.includes("missing:reader"));
});

for (const reasons of [
  ["renewal"],
  ["prepayment"],
  ["renewal", "prepayment"],
]) {
  test(
    "выдача приостановлена по всем причинам сверки – " + reasons.join(", "),
    () => {
      const snapshot = syntheticSnapshot();
      snapshot.transfer = {
        cutover: "2024-01-01T00:00:00.000Z",
        participants: ["reader"],
        term: "lifetime",
      };
      const config = {
        ...target,
        club: "club",
        channel: "channel",
        paymentBlocks: new Map([["student", reasons]]),
      };
      const plan = planSnapshot(snapshot, config, Date.parse("2026-01-01"));
      assert.deepEqual(
        plan.review.filter((reason) => reason.endsWith(":reader")),
        reasons.map((reason) => reason + ":reader"),
      );
      assert.deepEqual(plan.hold, ["reader"]);
      assert.deepEqual(
        plan.rights.map((r) => r.kind),
        ["course", "community"],
      );
    },
  );
}

test("подписи прав на курс различают покупку и ручную выдачу независимо от порядка", () => {
  const snapshot = syntheticSnapshot();
  snapshot.grants.push({
    ...snapshot.grants[0],
    source: "purchase",
    sourceRef: "paid",
    id: "paid",
    capabilities: ["materials"],
  });
  for (const grants of [snapshot.grants, [...snapshot.grants].reverse()]) {
    const { rights } = planSnapshot(
      { ...snapshot, grants },
      target,
      Date.parse("2026-01-01"),
    );
    assert.deepEqual(
      Object.fromEntries(
        rights
          .filter((r) => r.kind === "course")
          .map((r) => [r.source, r.title]),
      ),
      {
        original: "Курс по прежним условиям · Ручная выдача",
        paid: "Курс по прежним условиям · Покупка",
      },
    );
  }
});
