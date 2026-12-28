import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { EnrollmentMode } from "../../../../../packages/contracts/club-enrollment.js";
import type {
  ClubWindow,
  ClubWindowsCommand,
  ClubWindowsState,
} from "../../../../../packages/contracts/club-windows.js";
import {
  clockOf,
  earlyNow,
  modeAt,
  modeBetween,
  nextChange,
  readMoment,
  scheduleWindow,
  windowNow,
  Refusal,
  type Actor,
  type SalesWindow,
} from "../enrollment.js";
import {
  modeFor,
  readPlan,
  salesAuthorized,
  salesWindow,
  type Connection,
  type StoredPlan,
  type WindowRow,
} from "./enrollment.js";
import { messagePlans, messagesView } from "./window-messages.js";

type Change = Extract<
  ClubWindowsCommand,
  {
    action:
      | "open"
      | "close"
      | "schedule"
      | "change"
      | "cancel"
      | "disableWindows"
      | "setTimeZone"
      | "setInvitation";
  }
>;

function statusOf(row: WindowRow, now: number): ClubWindow["status"] {
  if (row.cancelled_at) return "cancelled";
  const w = salesWindow(row);
  if (w.ends <= now) return "ended";
  if (w.starts <= now) return "open";
  return w.early !== null && w.early <= now ? "early" : "planned";
}
export async function windowRows(c: Connection, id?: string) {
  // Everything ahead and the recent past. The past is there for its statistics.
  const { rows } = await c.query<WindowRow>(
    `SELECT * FROM (SELECT * FROM commerce_club_windows WHERE $1::uuid IS NULL OR id=$1
       ORDER BY (cancelled_at IS NULL AND ends_at>clock_timestamp()) DESC,starts_at DESC LIMIT 50) w
     ORDER BY starts_at,created_at`,
    [id ?? null],
  );
  const now = Date.now();
  return rows.map((row) => ({ row, status: statusOf(row, now) }));
}

function paymentState(mode: EnrollmentMode) {
  const authorized = salesAuthorized();
  const open = authorized && mode === "open";
  return {
    authorized,
    open,
    explanation: !authorized
      ? "Оплата клуба запрещена установкой: на сервере не включено разрешение владельца CLUB_SALES_AUTHORIZED. Окно не откроет оплату и сообщения не уйдут, пока владелец не включит его при выкладке."
      : open
        ? "Оплата открыта для всех."
        : "Разрешение владельца есть. Оплата откроется, когда набор будет открыт.",
  };
}

export async function windowsState(c: Connection): Promise<ClubWindowsState> {
  const plan = await readPlan(c);
  const now = Date.now();
  const clock = (at: number) => clockOf(at, plan.timeZone);
  const next = nextChange(plan, now);
  const effective = modeAt(plan, now);
  const {
    rows: [list],
  } = await c.query<ClubWindowsState["list"]>(
    `SELECT count(*)::int AS waiting,
      count(*) FILTER(WHERE consented_at IS NOT NULL AND stopped_at IS NULL)::int AS agreed,
      count(*) FILTER(WHERE consented_at IS NULL AND stopped_at IS NULL)::int AS "withoutConsent",
      count(*) FILTER(WHERE stopped_at IS NOT NULL)::int AS stopped
     FROM commerce_club_waitlist`,
  );
  const windows = await windowRows(c);
  const plans = await messagePlans(
    c,
    windows.map(({ row }) => row.id),
  );
  const views = windows.map(({ row, status }) => {
    const w = salesWindow(row);
    const saved = plans.get(row.id);
    return {
      id: w.id,
      title: w.title,
      mode: w.mode,
      status,
      startsAt: clock(w.starts),
      endsAt: clock(w.ends),
      earlyAt: w.early === null ? null : clock(w.early),
      after: w.after,
      messages: saved ? messagesView(saved, w, plan.timeZone) : null,
    };
  });
  const single = scheduleWindow(plan, scheduleId(plan.revision));
  if (single && single.ends > now)
    views.push({
      id: single.id,
      title: single.title,
      mode: single.mode,
      status: single.starts <= now ? "open" : "planned",
      startsAt: clock(single.starts),
      endsAt: clock(single.ends),
      earlyAt: null,
      after: single.after,
      messages: null,
    });
  return {
    revision: plan.revision,
    timeZone: plan.timeZone,
    now: clock(now),
    mode: modeBetween(plan, now),
    effective: modeFor(plan, false),
    next: next ? { at: clock(next.at), mode: next.mode } : null,
    payment: paymentState(effective),
    invitation: plan.invitation,
    list: list!,
    windows: views,
  };
}

/** The first change turns the old schedule into a window with this address. */
function scheduleId(revision: number) {
  const hex = createHash("sha256")
    .update("enrollment:" + revision)
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const span = (w: SalesWindow) => [w.early ?? w.starts, w.ends] as const;
const overlap = (a: SalesWindow, b: SalesWindow) =>
  span(a)[0] < span(b)[1] && span(b)[0] < span(a)[1];

async function insertWindow(c: Connection, w: SalesWindow, author: string) {
  await c.query(
    `INSERT INTO commerce_club_windows(id,title,mode,starts_at,ends_at,early_at,after_mode,author_id)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      w.id,
      w.title,
      w.mode,
      new Date(w.starts),
      new Date(w.ends),
      w.early === null ? null : new Date(w.early),
      w.after,
      author,
    ],
  );
}
async function saveWindow(c: Connection, w: SalesWindow) {
  await c.query(
    `UPDATE commerce_club_windows SET title=$2,mode=$3,starts_at=$4,ends_at=$5,early_at=$6,after_mode=$7
     WHERE id=$1`,
    [
      w.id,
      w.title,
      w.mode,
      new Date(w.starts),
      new Date(w.ends),
      w.early === null ? null : new Date(w.early),
      w.after,
    ],
  );
}
async function cancelWindow(c: Connection, id: string) {
  await c.query(
    "UPDATE commerce_club_windows SET cancelled_at=clock_timestamp() WHERE id=$1",
    [id],
  );
}
/** Ends a running window now. One that began this very moment never was. */
async function endWindow(c: Connection, w: SalesWindow, now: number) {
  if (w.starts < now) await saveWindow(c, { ...w, ends: now });
  else await cancelWindow(c, w.id);
}

/** Stores the schedule of the first release as a window. The caller holds the plan and clears
 *  the schedule. After a return from the previous release windows may exist too: they stay. */
async function adoptSchedule(
  c: Connection,
  plan: StoredPlan,
  now: number,
  author: string,
) {
  const window = scheduleWindow(plan, scheduleId(plan.revision));
  const live = plan.windows.filter((w) => w.ends > now);
  if (!window || window.ends <= now || live.some((w) => overlap(w, window)))
    return live;
  const {
    rows: [past],
  } = await c.query<{ ended: Date | null }>(
    "SELECT max(ends_at) AS ended FROM commerce_club_windows WHERE cancelled_at IS NULL AND ends_at<=$1",
    [new Date(now)],
  );
  window.starts = Math.max(window.starts, past?.ended?.getTime() ?? 0);
  await insertWindow(c, window, author);
  return [...live, window];
}
/** Messages need a stored window, so the first draft for the old schedule stores it. */
export async function adoptScheduleFor(
  c: PoolClient,
  id: string,
  author: string,
) {
  const seen = await readPlan(c);
  if (!seen.window || scheduleId(seen.revision) !== id) return;
  const plan = await readPlan(c, "UPDATE");
  if (plan.revision !== seen.revision) return;
  const now = Date.now();
  const base = modeBetween(plan, now);
  await adoptSchedule(c, plan, now, author);
  await c.query(
    `UPDATE commerce_club_enrollment SET revision=revision+1,mode=$1,schedule=NULL,changed_at=$2 WHERE singleton`,
    [base, new Date(now)],
  );
}

export async function changeWindows(
  c: PoolClient,
  command: Change,
  actor: Actor,
) {
  // The windows first: a delivery holds its window while it checks it. Then the plan, which
  // a payment holds while the bank opens it.
  await c.query(
    "SELECT id FROM commerce_club_windows WHERE cancelled_at IS NULL AND ends_at>clock_timestamp() ORDER BY id FOR UPDATE",
  );
  const plan = await readPlan(c, "UPDATE");
  if (plan.revision !== command.revision)
    throw new Refusal(409, "stale_revision");
  const now = Date.now();
  let base = modeBetween(plan, now);
  const live = await adoptSchedule(c, plan, now, actor.accountId);
  const current = { ...plan, window: null, windows: live };
  const active = windowNow(current, now);
  let { timeZone, invitation } = plan;

  const moment = (value: string) => {
    const at = readMoment(value, timeZone);
    if (at === null) throw new Refusal(400, "ambiguous_local_time");
    return at;
  };
  /** "Early access from now" arrives as a minute that has already begun. */
  const earlyMoment = (value: string | null) =>
    value === null ? null : Math.max(moment(value), now);
  /** A moment that has seconds is shown to the minute. Sent back as shown, it is the same. */
  const unchanged = (value: string, stored: number | null) =>
    stored !== null &&
    [stored, stored - (stored % 60_000)].includes(moment(value));
  const found = (id: string) => {
    const window = live.find((w) => w.id === id);
    if (!window) throw new Refusal(404, "window_not_found");
    return window;
  };
  const check = (next: SalesWindow) => {
    if (next.ends <= Math.max(now, next.starts))
      throw new Refusal(400, "invalid_window_end");
    if (next.early !== null && next.early >= next.starts)
      throw new Refusal(400, "invalid_early_access");
    if (live.some((w) => w.id !== next.id && overlap(w, next)))
      throw new Refusal(409, "windows_overlap");
  };
  const mayMove = async (ids: string[]) => {
    if (actor.send) return;
    for (const { approved_at } of (await messagePlans(c, ids)).values())
      if (approved_at) throw new Refusal(403, "permission_required");
  };
  /** A confirmed plan follows the window, so moving it moves a delivery. */
  const move = async (before: SalesWindow, next: SalesWindow) => {
    check(next);
    const moved =
      before.starts !== next.starts ||
      before.ends !== next.ends ||
      before.early !== next.early;
    if (moved) await mayMove([before.id]);
    await saveWindow(c, next);
  };

  switch (command.action) {
    case "open": {
      const { window: id, endsAt } = command;
      const ends = endsAt === undefined ? undefined : moment(endsAt);
      if (id !== undefined) {
        const window = found(id);
        if (window.starts <= now) throw new Refusal(409, "window_started");
        if (active) throw new Refusal(409, "window_active");
        base = command.after ?? window.after;
        await move(window, {
          ...window,
          mode: "open",
          title: command.title ?? window.title,
          starts: now,
          ends: ends ?? window.ends,
          early:
            window.early !== null && window.early < now ? window.early : null,
          after: base,
        });
      } else if (ends !== undefined) {
        if (active?.mode === "open") throw new Refusal(409, "window_active");
        if (active) {
          await endWindow(c, active, now);
          live.splice(live.indexOf(active), 1);
        }
        // Written down at once: the previous release would otherwise sell after the end.
        base = command.after ?? "waitlist";
        const window: SalesWindow = {
          id: randomUUID(),
          title: command.title ?? "Окно продаж",
          mode: "open",
          starts: now,
          ends,
          early: null,
          after: base,
        };
        check(window);
        await insertWindow(c, window, actor.accountId);
      } else {
        if (active) await endWindow(c, active, now);
        base = "open";
      }
      break;
    }
    case "close": {
      if (active) await endWindow(c, active, now);
      const early = earlyNow(current, now);
      if (early) await saveWindow(c, { ...early, early: null });
      base = command.mode;
      break;
    }
    case "schedule": {
      const window: SalesWindow = {
        id: randomUUID(),
        title: command.title,
        mode: "open",
        starts: moment(command.startsAt),
        ends: moment(command.endsAt),
        early: earlyMoment(command.earlyAt),
        after: command.after,
      };
      if (window.starts <= now) throw new Refusal(400, "start_in_past");
      check(window);
      await insertWindow(c, window, actor.accountId);
      break;
    }
    case "change": {
      const window = found(command.window);
      const next: SalesWindow = {
        ...window,
        title: command.title ?? window.title,
        after: command.after ?? window.after,
        starts:
          command.startsAt === undefined ||
          unchanged(command.startsAt, window.starts)
            ? window.starts
            : moment(command.startsAt),
        ends:
          command.endsAt === undefined ? window.ends : moment(command.endsAt),
        early:
          command.earlyAt === undefined ||
          (command.earlyAt && unchanged(command.earlyAt, window.early))
            ? window.early
            : earlyMoment(command.earlyAt),
      };
      if (next.starts !== window.starts || next.early !== window.early) {
        if (window.starts <= now) throw new Refusal(409, "window_started");
        if (next.starts <= now) throw new Refusal(400, "start_in_past");
      }
      await move(window, next);
      break;
    }
    case "cancel": {
      const window = found(command.window);
      if (window.starts <= now) throw new Refusal(409, "window_started");
      await cancelWindow(c, window.id);
      break;
    }
    case "disableWindows":
      for (const window of live)
        if (window === active) await endWindow(c, window, now);
        else await cancelWindow(c, window.id);
      base = command.mode;
      break;
    case "setTimeZone":
      // The dates in confirmed texts would change.
      await mayMove(live.map((w) => w.id));
      ({ timeZone } = command);
      break;
    case "setInvitation":
      invitation = command.text;
  }
  // The mode between the windows is written down, so the previous release reads the same.
  await c.query(
    `UPDATE commerce_club_enrollment SET revision=revision+1,mode=$1,schedule=NULL,
      time_zone=$2,invitation=$3,author_id=$4,changed_at=$5 WHERE singleton`,
    [base, timeZone, invitation, actor.accountId, new Date(now)],
  );
  return windowsState(c);
}
