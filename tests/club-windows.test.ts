import assert from "node:assert/strict";
import { test } from "node:test";
import { enrollmentNotice } from "../apps/web/enrollment-page.js";
import {
  waitlistNotice,
  clubWindowsCommand,
  windowMessage,
} from "../packages/contracts/club-windows.js";
import {
  clockOf,
  decideEnrollment,
  messageBody,
  messageTime,
  modeBetween,
  nextChange,
  readMoment,
  type SalesWindow,
} from "../apps/server/modules/commerce/enrollment.js";

const hour = 3_600_000;
const start = Date.parse("2030-03-10T09:00:00Z");
const window = (values: Partial<SalesWindow> = {}): SalesWindow => ({
  id: "first",
  title: "Весна",
  mode: "open",
  starts: start,
  ends: start + 48 * hour,
  early: null,
  after: "waitlist",
  ...values,
});
const plan = (windows: SalesWindow[], since = 0) => ({
  revision: 1,
  mode: "closed" as const,
  window: null,
  since,
  windows,
});
const mode = (
  settings: ReturnType<typeof plan>,
  now: number,
  waitingSince?: number,
) => decideEnrollment(settings, now, true, false, waitingSince);

await test("two windows in a row open and close by themselves, each with its own mode after the end", () => {
  const settings = plan([
    window(),
    window({
      id: "second",
      starts: start + 72 * hour,
      ends: start + 96 * hour,
      after: "closed",
    }),
  ]);
  assert.equal(mode(settings, start - 1), "closed");
  assert.equal(mode(settings, start), "open");
  assert.equal(mode(settings, start + 48 * hour - 1), "open");
  assert.equal(mode(settings, start + 48 * hour), "waitlist");
  assert.equal(mode(settings, start + 72 * hour), "open");
  assert.equal(mode(settings, start + 96 * hour), "closed");
  assert.deepEqual(nextChange(settings, start), {
    at: start + 48 * hour,
    mode: "waitlist",
  });
  assert.equal(nextChange(settings, start + 97 * hour), undefined);
});

await test("a decision of the author outlives the windows that ended before it", () => {
  const settings = plan([window()], start + 60 * hour);
  assert.equal(modeBetween(settings, start + 61 * hour), "closed");
});

await test("early access opens only to those who waited when it began", () => {
  const early = start - 24 * hour;
  const settings = plan([window({ early })]);
  const during = early + hour;
  assert.equal(mode(settings, early - 1, early - hour), "closed");
  assert.equal(mode(settings, during, early - hour), "open");
  assert.equal(mode(settings, during, early), "open");
  assert.equal(mode(settings, during, early + 1), "closed");
  assert.equal(mode(settings, during), "closed");
  assert.equal(mode(settings, start), "open");
  // The permission of the owner still decides.
  assert.equal(
    decideEnrollment(settings, during, false, false, early - hour),
    "closed",
  );
});

await test("a message follows its window and is dropped when its moment has passed", () => {
  const at = (from: "early" | "start" | "end", minutes: number) => ({
    when: { from, minutes },
  });
  const early = start - 24 * hour;
  assert.deepEqual(messageTime(at("start", -60), window()), {
    at: start - hour,
    until: start,
  });
  assert.deepEqual(messageTime(at("start", -60), window({ early })), {
    at: start - hour,
    until: start,
  });
  assert.deepEqual(messageTime(at("early", -60), window({ early })), {
    at: early - hour,
    until: early,
  });
  assert.deepEqual(messageTime(at("start", 0), window()), {
    at: start,
    until: start + 48 * hour,
  });
  assert.deepEqual(
    messageTime(at("end", -120), window({ ends: start + 5 * hour })),
    { at: start + 3 * hour, until: start + 5 * hour },
  );
  assert.equal(messageTime(at("early", 0), window()), null);
  // Two hours before the end of a window of one hour is before its start.
  assert.equal(
    messageTime(at("end", -120), window({ ends: start + hour })),
    null,
  );
  assert.equal(messageTime(at("end", 0), window()), null);
});

await test("the time of the author becomes one instant, a skipped or repeated hour none", () => {
  assert.equal(
    readMoment("2030-03-10T12:00", "Europe/Moscow"),
    Date.parse("2030-03-10T09:00:00Z"),
  );
  assert.equal(
    readMoment("2030-03-10T12:00+05:00", "Europe/Moscow"),
    Date.parse("2030-03-10T07:00:00Z"),
  );
  assert.equal(
    readMoment("2030-07-01T12:00", "America/New_York"),
    Date.parse("2030-07-01T16:00:00Z"),
  );
  assert.equal(readMoment("2030-03-10T02:30", "America/New_York"), null);
  assert.equal(readMoment("2030-11-03T01:30", "America/New_York"), null);
  assert.deepEqual(clockOf(start, "Europe/Moscow"), {
    utc: "2030-03-10T09:00:00.000Z",
    local: "2030-03-10 12:00",
  });
});

await test("dates in a text are those of the window in the zone of the author", () => {
  assert.equal(
    messageBody("До {end}. {name}", window(), "Europe/Moscow"),
    "До 12 марта в 12:00 GMT+3. {name}",
  );
});

await test("a command cannot open payment, skip the revision or send without confirmation", () => {
  const ok = (value: unknown) => clubWindowsCommand.safeParse(value).success;
  const id = "8c5a4d0e-3b57-4d35-9a0e-0d7f5b0f1c11";
  assert.ok(ok({ action: "open", revision: 1 }));
  assert.ok(!ok({ action: "open", revision: 1, after: "closed" }));
  assert.ok(!ok({ action: "open" }));
  assert.ok(!ok({ action: "open", revision: 1, authorized: true }));
  const until = (endsAt: string) =>
    ok({ action: "open", revision: 1, endsAt, preview: true });
  assert.ok(until("2028-02-29T12:00") && until("2030-03-01T00:30+05:00"));
  assert.ok(!until("2030-02-30T12:00") && !until("2030-02-28T24:00"));
  assert.ok(!ok({ action: "close", revision: 1, mode: "open" }));
  assert.ok(!ok({ action: "setTimeZone", revision: 1, timeZone: "Moscow" }));
  const confirm = {
    action: "confirmMessages",
    window: id,
    expectedRevision: 1,
    token: id,
  };
  assert.ok(!ok(confirm));
  assert.ok(ok({ ...confirm, confirmed: true }));
  const message = {
    key: "opening",
    enabled: true,
    when: { from: "start", minutes: 0 },
    text: "Открыто до {end}",
    button: { label: "Открыть клуб" },
  };
  const save = {
    action: "saveMessages",
    window: id,
    expectedRevision: 0,
    messages: [message],
  };
  assert.ok(ok(save));
  assert.ok(!ok({ ...save, messages: [message, message] }));
  assert.ok(
    !windowMessage.safeParse({ ...message, format: "rich", text: "<b>" })
      .success,
  );
});

await test("the site tells about the messages and turns them on again after /stop", () => {
  const view = { revision: 4, mode: "waitlist", waiting: false } as const;
  const join = enrollmentNotice(view);
  assert.ok(join.includes(waitlistNotice.site));
  assert.match(join, /data-club-waitlist="join" [^>]*data-notices="1"/);
  const silent = enrollmentNotice({ ...view, waiting: true, notices: false });
  assert.match(silent, /Получать сообщения/);
  assert.match(silent, /data-club-waitlist="leave"/);
  const agreed = enrollmentNotice({ ...view, waiting: true, notices: true });
  assert.doesNotMatch(agreed, /data-club-waitlist="join"/);
  assert.match(agreed, /бот напишет в Telegram, привязанный/);
});
