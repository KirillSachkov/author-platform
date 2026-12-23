import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import { lockCurrentAccount } from "../../identity/index.js";
import { workshopSubject } from "./workshop-token.js";
import { Pool, type PoolClient } from "pg";
import {
  workshopPhase,
  type WorkshopCommand,
  type WorkshopPreferences,
  type WorkshopView,
} from "../../../../../packages/contracts/workshop.js";

const db = guarded(new Pool(poolSettings(3)));
type Workshop = {
  slug: string;
  title: string;
  starts_at: Date;
  ends_at: Date;
  window_hours: number;
  live_url: string;
  replay_url: string | null;
  offer_id: string;
  version: number;
  observed: Date;
};
type Registration = WorkshopPreferences & { choice: "live" | "replay" };
const phase = (row: Workshop): ReturnType<typeof workshopPhase> =>
  workshopPhase(
    row.starts_at.getTime(),
    row.ends_at.getTime(),
    row.window_hours,
    row.observed.getTime(),
  );
async function list(
  c: PoolClient,
  subject: string | undefined,
  author: boolean,
): Promise<WorkshopView> {
  const wait = await c.query<WorkshopPreferences>(
    'SELECT email_backup AS "emailBackup",marketing,notices FROM funnels.workshop_waitlist WHERE subject=$1',
    [subject],
  );
  const events = await c.query<
    Workshop & { registration: Registration | null; registrations: number }
  >(
    `SELECT w.*,clock_timestamp() AS observed,CASE WHEN r.subject IS NOT NULL THEN json_build_object('choice',r.choice,'marketing',r.marketing,'notices',r.notices,'emailBackup',r.email_backup) END AS registration,
 CASE WHEN $2 THEN (SELECT count(*)::int FROM funnels.workshop_registration t WHERE w.slug=t.slug) END AS registrations
 FROM funnels.workshop w LEFT JOIN funnels.workshop_registration r ON w.slug=r.slug AND r.subject=$1
 WHERE $2 OR w.ends_at+w.window_hours*interval '1 hour'>clock_timestamp() ORDER BY w.starts_at,w.slug`,
    [subject, author],
  );
  const items = events.rows.map<WorkshopView["items"][number]>((w) => ({
    slug: w.slug,
    title: w.title,
    version: w.version,
    startsAt: w.starts_at.toISOString(),
    endsAt: w.ends_at.toISOString(),
    closesAt: new Date(
      w.ends_at.getTime() + w.window_hours * 3600000,
    ).toISOString(),
    phase: phase(w),
    recorded: w.replay_url !== null,
    registration: w.registration,
    ...(author ? { registrations: w.registrations } : {}),
  }));
  const result: WorkshopView = {
    items,
    waiting: wait.rows[0] ?? null,
    identity: !subject
      ? "guest"
      : subject.startsWith("bot:")
        ? "telegram"
        : "account",
  };
  if (author)
    result.waitlistSize =
      (
        await c.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM funnels.workshop_waitlist",
        )
      ).rows[0]?.n ?? 0;
  return result;
}
async function apply(
  c: PoolClient,
  subject: string | undefined,
  author: boolean,
  cmd: WorkshopCommand,
  cabinet: boolean,
) {
  const event = (
    kind: string,
    facts: Record<string, string>,
    person?: string,
  ) =>
    c.query("SELECT funnels.workshop_event($1,$2,$3,$4)", [
      kind,
      process.env.TELEGRAM_BOT_ID ?? "controlled",
      person,
      facts,
    ]);
  const ok = { ok: true };
  switch (cmd.action) {
    case "list":
      return list(c, subject, author);
    case "schedule": {
      const created = await c.query(
        `INSERT INTO funnels.workshop(slug,title,starts_at,ends_at,window_hours,live_url,offer_id)
 SELECT $1,$2,$3,$4,$5,$6,$7 WHERE $3::timestamptz>clock_timestamp() ON CONFLICT DO NOTHING`,
        [
          cmd.slug,
          cmd.title,
          cmd.startsAt,
          cmd.endsAt,
          cmd.windowHours,
          cmd.liveUrl,
          cmd.offerId,
        ],
      );
      if (!created.rowCount) return null;
      await event("scheduled", { workshop: cmd.slug });
      return ok;
    }
    case "reschedule": {
      const moved = await c.query(
        `UPDATE funnels.workshop SET starts_at=$3,ends_at=$4,version=version+1
 WHERE slug=$1 AND version=$2 AND starts_at>clock_timestamp() AND $3::timestamptz>clock_timestamp()`,
        [cmd.slug, cmd.version, cmd.startsAt, cmd.endsAt],
      );
      if (!moved.rowCount) return null;
      await event("rescheduled", { workshop: cmd.slug });
      return ok;
    }
    case "record": {
      const recorded = await c.query(
        "UPDATE funnels.workshop SET replay_url=$3,version=version+1 WHERE slug=$1 AND version=$2 AND ends_at<=clock_timestamp() AND ends_at+window_hours*interval '1 hour'>clock_timestamp()",
        [cmd.slug, cmd.version, cmd.replayUrl],
      );
      if (!recorded.rowCount) return null;
      await event("recorded", { workshop: cmd.slug });
      return ok;
    }
  }
  if (
    !subject ||
    (cabinet && !(await lockCurrentAccount(c.query.bind(c), subject)))
  )
    return null;
  await c.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('workshop:'||$1,0))",
    [subject],
  );
  if (cmd.action === "leave") {
    const left = await c.query(
      "DELETE FROM funnels.workshop_waitlist WHERE subject=$1",
      [subject],
    );
    if (left.rowCount) await event("left", {}, subject);
    return ok;
  }
  if (cmd.action === "wait") {
    const values = [subject, cmd.emailBackup, cmd.marketing, cmd.notices];
    const joined = await c.query(
      "INSERT INTO funnels.workshop_waitlist(subject,email_backup,marketing,notices) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
      values,
    );
    if (joined.rowCount) await event("waitlisted", {}, subject);
    else
      await c.query(
        "UPDATE funnels.workshop_waitlist SET email_backup=CASE WHEN $5 THEN $2 ELSE email_backup END,marketing=$3,notices=$4 WHERE subject=$1",
        [...values, cabinet],
      );
    return ok;
  }
  const w = (
    await c.query<Workshop>(
      "SELECT *,clock_timestamp() AS observed FROM funnels.workshop WHERE slug=$1 FOR SHARE",
      [cmd.slug],
    )
  ).rows[0];
  if (!w || phase(w) === "closed") return null;
  const current = (
    await c.query<{ choice: string }>(
      "SELECT choice FROM funnels.workshop_registration WHERE subject=$1 AND slug=$2",
      [subject, w.slug],
    )
  ).rows[0];
  if (cmd.action === "register") {
    if (
      phase(w) === "offer" &&
      cmd.choice === "live" &&
      current?.choice !== "live"
    )
      return null;
    const saved = await c.query(
      `INSERT INTO funnels.workshop_registration AS r(subject,slug,choice,email_backup,marketing,notices)
 VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(subject,slug) DO UPDATE SET choice=$3,email_backup=CASE WHEN $7 THEN $4 ELSE r.email_backup END,marketing=$5,notices=$6
 WHERE (r.choice,r.email_backup,r.marketing,r.notices) IS DISTINCT FROM ($3,CASE WHEN $7 THEN $4 ELSE r.email_backup END,$5,$6)`,
      [
        subject,
        w.slug,
        cmd.choice,
        cmd.emailBackup,
        cmd.marketing,
        cmd.notices,
        cabinet,
      ],
    );
    if (!current)
      await c.query("DELETE FROM funnels.workshop_waitlist WHERE subject=$1", [
        subject,
      ]);
    if (saved.rowCount)
      await event(
        current ? "changed" : "registered",
        { workshop: w.slug, choice: cmd.choice },
        subject,
      );
    return ok;
  }
  if (!current) return null;
  const target = cmd.target;
  if (phase(w) !== (target === "live" ? "live" : "offer")) return null;
  const url =
    target === "live"
      ? w.live_url
      : target === "replay"
        ? w.replay_url
        : "/offers/" + w.offer_id;
  if (!url) return null;
  await event(
    target + "_clicked",
    {
      workshop: w.slug,
      choice: current.choice,
      ...(target === "offer" ? { offer: w.offer_id } : {}),
    },
    subject,
  );
  return { url };
}

export async function runWorkshop(
  subject: string | undefined,
  author: boolean,
  cmd: WorkshopCommand,
) {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    const visitor =
      subject ??
      ("token" in cmd && cmd.token
        ? await workshopSubject(c, cmd.token)
        : undefined);
    const result =
      !visitor && cmd.action !== "list"
        ? undefined
        : await apply(c, visitor, author, cmd, Boolean(subject));
    if (!subject && visitor && result && "identity" in result)
      result.identity = "telegram";
    await c.query("COMMIT");
    return result;
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally {
    c.release();
  }
}

import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";

// Binding Telegram normally moves guest registrations. An offline import
// must never adopt that decision or erase it when removing an unused buyer.
export async function inspectWorkshop(
  query: TransactionQuery,
  account: string,
  bot: string,
  person: string | null,
) {
  const guest = person ? "bot:" + person : null;
  const { rows } = await query<{ guest: boolean; local: boolean }>(
    `
     WITH claims AS (
       SELECT subject FROM funnels.workshop_registration WHERE subject IN ($1,$2)
       UNION ALL SELECT subject FROM funnels.workshop_waitlist WHERE subject IN ($1,$2)
       UNION ALL SELECT subject FROM funnels.workshop_notice WHERE subject IN ($1,$2)
     )
     SELECT EXISTS(SELECT FROM claims WHERE subject=$1) AS local,
       EXISTS(SELECT FROM claims WHERE subject=$2)
       OR EXISTS(SELECT FROM funnels.workshop_ticket WHERE bot=$3 AND contact_id=$4 AND expires_at>now()) AS guest`,
    [account, guest, bot, person],
  );
  return rows[0]!;
}
