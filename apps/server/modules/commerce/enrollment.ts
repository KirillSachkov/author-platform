import type {
  ClubEnrollmentPlan,
  EnrollmentMode,
} from "../../../../packages/contracts/club-enrollment.js";
import type { WindowMessage } from "../../../../packages/contracts/club-windows.js";
import { telegramLink } from "../../../../packages/contracts/telegram-format.js";

export interface SalesWindow {
  id: string;
  title: string;
  mode: EnrollmentMode;
  starts: number;
  ends: number;
  early: number | null;
  after: EnrollmentMode;
}
/** The single schedule of the first release and the windows that replace it. */
export type EnrollmentPlan = ClubEnrollmentPlan & {
  since?: number;
  windows?: SalesWindow[];
};

/** The schedule of the first release as the window it is. */
export function scheduleWindow(
  { window: single, mode }: ClubEnrollmentPlan,
  id: string,
): SalesWindow | undefined {
  if (!single) return undefined;
  return {
    id,
    title: "Расписание",
    mode: single.mode,
    starts: Date.parse(single.startsAt),
    ends: Date.parse(single.endsAt),
    early: null,
    after: mode,
  };
}
export function windowsOf(plan: EnrollmentPlan): SalesWindow[] {
  const { windows = [] } = plan;
  const single = scheduleWindow(plan, "");
  return single ? [...windows, single] : windows;
}

/** The mode between windows. The last window that ended decides, until the author does. */
export function modeBetween(plan: EnrollmentPlan, now: number) {
  const last = windowsOf(plan)
    .filter((w) => w.ends <= now && w.ends > (plan.since ?? 0))
    .sort((a, b) => b.ends - a.ends)[0];
  return last?.after ?? plan.mode;
}

export const windowNow = (plan: EnrollmentPlan, now: number) =>
  windowsOf(plan).find((w) => w.starts <= now && now < w.ends);
export const earlyNow = (plan: EnrollmentPlan, now: number) =>
  windowsOf(plan).find(
    (w) => w.early !== null && w.early <= now && now < w.starts,
  );

export function modeAt(
  plan: EnrollmentPlan,
  now: number,
  waitingSince: number | null = null,
): EnrollmentMode {
  const current = windowNow(plan, now);
  if (current) return current.mode;
  // Early access rewards those who waited. Joining after it began gives none.
  const early = earlyNow(plan, now);
  if (early && waitingSince !== null && waitingSince <= early.early!)
    return early.mode;
  return modeBetween(plan, now);
}

/** The next moment when the mode for everyone changes by itself. */
export function nextChange(plan: EnrollmentPlan, now: number) {
  const current = modeAt(plan, now);
  return windowsOf(plan)
    .flatMap((w) => [w.starts, w.ends])
    .filter((t) => t > now)
    .sort((a, b) => a - b)
    .map((at) => ({ at, mode: modeAt(plan, at) }))
    .find(({ mode }) => mode !== current);
}

// The release operator permits payments separately from the author's schedule.
export function decideEnrollment(
  plan: EnrollmentPlan,
  now: number,
  authorized: boolean,
  member: boolean,
  waitingSince: number | null = null,
): EnrollmentMode {
  if (member) return authorized ? "open" : "closed";
  const mode = modeAt(plan, now, waitingSince);
  return mode === "open" && !authorized ? "closed" : mode;
}

/** The moment of a message, and the last one when it still makes sense: a word about a coming
 *  opening is of no use after it, and any other after the end. */
export function messageTime(
  { when }: Pick<WindowMessage, "when">,
  window: Pick<SalesWindow, "starts" | "ends" | "early">,
) {
  const { starts, ends, early } = window;
  const from = { early, start: starts, end: ends }[when.from];
  if (from === null) return null;
  const at = from + when.minutes * 60_000;
  // A shortened window leaves no time for a word about its end: it would come before the start.
  if (when.from === "end" && at < starts) return null;
  const until =
    at >= starts ? ends : early !== null && at < early ? early : starts;
  return at < ends ? { at, until } : null;
}

const clocks = new Map<string, Intl.DateTimeFormat>();
/** The wall clock of a time zone, written as if it were UTC. */
function wall(at: number, timeZone: string) {
  let format = clocks.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    clocks.set(timeZone, format);
  }
  const part = Object.fromEntries(
    format.formatToParts(at).map(({ type, value }) => [type, Number(value)]),
  );
  return (
    Date.UTC(
      part.year!,
      part.month! - 1,
      part.day,
      part.hour,
      part.minute,
      part.second,
    ) +
    (((at % 1000) + 1000) % 1000)
  );
}
/** Reads an instant, or a local time in the zone. A local time that the clocks skip or show
 *  twice names no single instant. */
export function readMoment(value: string, timeZone: string) {
  if (/(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return Date.parse(value);
  const local = Date.parse(value + "Z");
  const day = 86_400_000;
  const found = new Set(
    [local - day, local + day]
      .map((near) => local - (wall(near, timeZone) - near))
      .filter((at) => wall(at, timeZone) === local),
  );
  return found.size === 1 ? [...found][0]! : null;
}
export const clockOf = (at: number, timeZone: string) => ({
  utc: new Date(at).toISOString(),
  local: new Date(wall(at, timeZone))
    .toISOString()
    .slice(0, 16)
    .replace("T", " "),
});

export const spokenDate = (at: number, timeZone: string) =>
  new Intl.DateTimeFormat("ru-RU", {
    timeZone,
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(at);

/** Dates in a text follow the window when it moves. */
export function messageBody(
  text: string,
  window: Pick<SalesWindow, "starts" | "ends" | "early">,
  timeZone: string,
) {
  const dates = {
    start: window.starts,
    end: window.ends,
    early: window.early ?? window.starts,
  };
  return text.replace(/\{(start|end|early)\}/g, (_, name: keyof typeof dates) =>
    spokenDate(dates[name], timeZone),
  );
}

export function siteLink(path: string, query: Record<string, string> = {}) {
  const url = new URL(
    path,
    process.env.RECOVERY_PUBLIC_ORIGIN ||
      process.env.BETTER_AUTH_URL ||
      "http://localhost",
  );
  for (const [name, value] of Object.entries(query))
    url.searchParams.set(name, value);
  return url.href;
}
const escaped = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
/** Telegram takes only https in a button. A local stand has none, so there the link is text. */
export function linkedMessage(
  text: string,
  link: { label: string; url: string } | undefined,
  format?: "rich",
) {
  const usable = link && telegramLink(link.url);
  const line = link && !usable ? link.label + ": " + link.url : "";
  return {
    text: line ? text + "\n\n" + (format ? escaped(line) : line) : text,
    ...(format ? { format } : {}),
    ...(usable ? { buttons: [link] } : {}),
  };
}

/** A refusal the agent can act on. It ends the transaction. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}
export interface Actor {
  accountId: string;
  /** May start, or move, a delivery that the author has confirmed. */
  send: boolean;
}

/** Who gets a message: those who were in the list, with a consent, by this moment. Early access
 *  is for those who were there when it began. */
export function sinceOf(
  { when }: Pick<WindowMessage, "when">,
  { early }: Pick<SalesWindow, "early">,
  at: number,
) {
  return when.from === "early" ? Math.min(at, early!) : at;
}

export interface WaitlistPlace {
  mode: EnrollmentMode;
  member: boolean;
  waiting: boolean;
  /** Waits and has not sent /stop. */
  notices: boolean;
  invitation: string | null;
}
export type WaitlistStep =
  | { action: "show" }
  | { action: "leave" }
  | { action: "stop" }
  | { action: "resume" }
  | { action: "join"; edition: number; source: string | null };
