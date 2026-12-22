import { test } from "node:test";
import assert from "node:assert/strict";
import { programmeCommand } from "../packages/contracts/programmes.js";

await test("an author schedules one course or club session with a zoned time and a private meeting link", () => {
  const operation = {
    action: "schedule",
    id: "10000000-0000-4000-8000-000000000001",
    title: "Встреча редакторов",
    at: "2027-04-04T17:00:00Z",
    link: "https://meet.example/room",
    audience: { club: true },
  };
  const accepts = (fields: Record<string, unknown>) =>
    programmeCommand.safeParse({
      action: "live",
      command: { ...operation, ...fields },
    }).success;
  assert.equal(accepts({}), true);
  assert.equal(
    accepts({ audience: { club: true, courseId: operation.id } }),
    false,
  );
  assert.equal(accepts({ at: "2027-04-04T17:00" }), false);
  assert.equal(accepts({ link: "javascript:alert(1)" }), false);
});

import { posterTile } from "../apps/web/event-tile.js";
import { shortDate } from "../apps/web/cabinet-shell.js";
import { nextSession } from "../apps/web/live-parts.js";
import type { LiveItem } from "../packages/contracts/live.js";
await test("Home links to the nearest available session, including after a schedule change", () => {
  const base: LiveItem = {
    id: "10000000-0000-4000-8000-000000000001",
    courseId: null,
    at: "2027-01-03T10:00:00Z",
    version: 1,
    started: false,
    announced: false,
    title: "Следующий эфир",
    link: "https://meet.example/first",
    materials: [],
    remind: false,
  };
  const items = [
    { ...base, at: "2027-01-01T10:00:00Z", title: "Прошедший эфир" },
    base,
    {
      ...base,
      id: "10000000-0000-4000-8000-000000000002",
      at: "2027-01-04T10:00:00Z",
      title: "Второй эфир",
    },
  ];
  const next = nextSession(items, Date.parse("2027-01-02T10:00:00Z"));
  assert(next);
  const html = posterTile(next);
  assert.match(html, /Следующий эфир/);
  assert.doesNotMatch(html, /Прошедший эфир|Второй эфир|meet.example/);
});
await test("a short date names the year only when it is not the current one", () => {
  assert.equal(shortDate("2024-05-05T10:00:00Z"), "5 мая 2024");
  assert.equal(shortDate("2024-03-05T10:00:00Z"), "5 мар 2024");
  assert.doesNotMatch(shortDate(new Date().toISOString()), /\d{4}/);
});
