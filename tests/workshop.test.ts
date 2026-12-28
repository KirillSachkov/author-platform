import { test } from "node:test";
import assert from "node:assert/strict";
import {
  workshopCommand,
  workshopPhase,
} from "../packages/contracts/workshop.js";

await test("each workshop intake closes exactly 72 hours after the meeting unless configured otherwise", () => {
  const schedule = {
    action: "schedule",
    slug: "april",
    title: "Практика",
    startsAt: "2028-04-04T17:00:00Z",
    endsAt: "2028-04-04T18:00:00Z",
    liveUrl: "https://meet.example/open",
    offerId: "10000000-0000-4000-8000-000000000001",
  };
  const cmd = workshopCommand.parse(schedule);
  assert(cmd.action === "schedule");
  const phase = (now: string, hours = cmd.windowHours) =>
    workshopPhase(
      Date.parse(cmd.startsAt),
      Date.parse(cmd.endsAt),
      hours,
      Date.parse(now),
    );
  assert.equal(phase("2028-04-04T16:59:59Z"), "upcoming");
  assert.equal(phase("2028-04-04T17:00:00Z"), "live");
  assert.equal(phase("2028-04-04T18:00:00Z"), "offer");
  assert.equal(phase("2028-04-07T17:59:59.999Z"), "offer");
  assert.equal(phase("2028-04-07T18:00:00Z"), "closed");
  assert.equal(phase("2028-04-05T18:00:00Z", 24), "closed");
  for (const bad of [
    { windowHours: 0 },
    { liveUrl: "javascript:void(0)" },
    { endsAt: schedule.startsAt },
    { seats: 1 },
  ])
    assert(!workshopCommand.safeParse({ ...schedule, ...bad }).success);
});
import { handleWorkshop } from "../apps/server/modules/funnels/index.js";
await test("anonymous visitors cannot create an intake, register someone else or retrieve links", async () => {
  const submit = (body: unknown) =>
    handleWorkshop(
      new Request("http://localhost/api/v1/workshop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  assert.equal((await submit({ action: "wait" })).status, 401);
  assert.equal(
    (
      await submit({
        action: "register",
        slug: "april",
        choice: "live",
        subject: "other",
      })
    ).status,
    400,
  );
  assert.equal(
    (await submit({ action: "open", slug: "april", target: "offer" })).status,
    401,
  );
  assert.equal(
    (
      await submit({
        action: "record",
        slug: "april",
        version: 1,
        replayUrl: "https://meet.example/open",
      })
    ).status,
    401,
  );
});
import { workshopContent } from "../apps/web/workshop-content.js";
import { learningDestination } from "../apps/web/entry-route.js";
await test("public page returns after sign-in and offers the waitlist without anything to tick", () => {
  assert.equal(learningDestination("/workshop"), "/workshop");
  const empty = { items: [], waiting: false };
  assert.match(
    workshopContent({ ...empty, identity: "guest" }),
    /returnTo=%2Fworkshop/,
  );
  const mail = workshopContent({
    ...empty,
    identity: "account",
    canEmailBackup: true,
  });
  const bot = workshopContent({ ...empty, identity: "telegram" });
  assert.match(mail, /Встать в лист ожидания/);
  assert.match(mail, /письмо/);
  assert.doesNotMatch(bot, /письмо/);
  const item = {
    slug: "april",
    title: "Разбор",
    version: 1,
    startsAt: "2027-04-01T10:00:00.000Z",
    endsAt: "2027-04-01T11:00:00.000Z",
    closesAt: "2027-04-04T11:00:00.000Z",
    phase: "upcoming" as const,
    recorded: false,
    registration: null,
  };
  const open = workshopContent({
    items: [item],
    waiting: false,
    identity: "account",
    canEmailBackup: true,
  });
  const joined = workshopContent({
    items: [{ ...item, registration: { choice: "live" } }],
    waiting: false,
    identity: "account",
  });
  const late = workshopContent({
    items: [{ ...item, phase: "offer" }],
    waiting: false,
    identity: "telegram",
  });
  assert.match(open, /О переносе, начале и записи.*предложении клуба.*\/stop/);
  assert.doesNotMatch(late, /перенос|начале|письмо/);
  assert.doesNotMatch(mail, /предложени/);
  assert.match(joined, /value="leave">Отменить участие/);
  const waiting = { waiting: true, identity: "account" as const };
  const early = workshopContent({ ...waiting, items: [] });
  const opened = workshopContent({ ...waiting, items: [item] });
  assert.match(early, /Напишем, когда откроется запись/);
  assert.doesNotMatch(early, /Оставь заявку/);
  assert.match(opened, /Дата уже открыта/);
  assert.doesNotMatch(opened, /Напишем, когда/);
  for (const page of [mail, bot, open, joined, late])
    assert.doesNotMatch(page, /type="checkbox"/);
});

import { json, startWebFixture } from "./web-auth.fixture.js";
await test("the workshop proxy rejects non-boolean backup availability", async (t) => {
  const web = await startWebFixture((_req, res) =>
    json(res, 200, {
      items: [],
      waiting: false,
      identity: "account",
      canEmailBackup: "false",
    }),
  );
  t.after(web.close);
  const response = await fetch(web.url + "/api/v1/workshop", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: web.url },
    body: JSON.stringify({ action: "list" }),
  });
  assert.equal(response.status, 502);
});

await test("recording links reject malformed input and normalize HTTPS before publication", () => {
  const cmd = { action: "record", slug: "demo", version: 1 };
  assert.equal(
    workshopCommand.safeParse({ ...cmd, replayUrl: "x" }).success,
    false,
  );
  const parsed = workshopCommand.parse({
    ...cmd,
    replayUrl: "HTTPs://video.example/demo",
  });
  assert(parsed.action === "record");
  assert.equal(parsed.replayUrl, "https://video.example/demo");
});
