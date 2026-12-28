import type { ClubWindowsCommand } from "../../../../../packages/contracts/club-windows.js";
import type { WaitlistPerson } from "../../../../../packages/contracts/club-windows.js";
import { shownState } from "./window-messages.js";
import { Refusal } from "../enrollment.js";
import { windowRows } from "./club-windows.js";
import type { Connection } from "./enrollment.js";

/** The people who waited when a window, or its early access, began, and what became of them.
 *  A buyer began the payment while the window was open, even if the bank confirmed it later.
 *  A personal link sells without the window, so its purchases are not the result of one. */
export async function windowStatistics(
  c: Connection,
  { window: id }: Extract<ClubWindowsCommand, { action: "statistics" }>,
) {
  const windows = await windowRows(c, id);
  if (id && !windows.length) throw new Refusal(404, "window_not_found");
  const { rows } = await c.query<{
    window: string;
    waited: number;
    received: number;
    opened: number;
    bought: number;
    boughtAll: number;
  }>(
    `SELECT w.id AS window,l.waited,n.received,n.opened,b.bought,b."boughtAll"
     FROM (SELECT *,least(coalesce(early_at,starts_at),clock_timestamp()) AS began FROM commerce_club_windows WHERE id=ANY($1::uuid[])) w
     CROSS JOIN LATERAL (SELECT count(*)::int AS waited,array_agg(subject) AS people FROM (
       SELECT account_id AS subject FROM commerce_club_waitlist WHERE joined_at<=w.began
       UNION SELECT subject FROM commerce_club_waitlist_past WHERE joined_at<=w.began AND left_at>w.began) p) l
     CROSS JOIN LATERAL (SELECT count(DISTINCT subject) FILTER(WHERE state='delivered')::int AS received,
       count(DISTINCT subject) FILTER(WHERE opened_at IS NOT NULL)::int AS opened
       FROM commerce_club_notices WHERE window_id=w.id AND subject NOT LIKE 'trial:%') n
     CROSS JOIN LATERAL (SELECT count(DISTINCT o.account_id)::int AS "boughtAll",
       count(DISTINCT o.account_id) FILTER(WHERE o.account_id=ANY(l.people))::int AS bought
       FROM commerce_purchases p JOIN commerce_orders o ON o.id=p.order_id JOIN commerce_attempts a ON a.id=p.paid_attempt
       WHERE p.revoked_at IS NULL AND a.method<>'card-renewal' AND o.parts @> '[{"kind":"club"}]'
         AND NOT EXISTS(SELECT FROM commerce_personal_links l WHERE l.offer_id=o.offer_id)
         AND a.created_at>=w.began AND a.created_at<w.ends_at) b`,
    [windows.map(({ row }) => row.id)],
  );
  const facts = new Map(rows.map((row) => [row.window, row]));
  return {
    windows: windows.map(({ row, status }) => ({
      ...facts.get(row.id)!,
      title: row.title,
      status,
    })),
  };
}

type Notice = WaitlistPerson["messages"][number];
/** Everyone in the list, and those who left it, each with the messages of the windows. */
export async function waitlistPeople(c: Connection): Promise<WaitlistPerson[]> {
  const { rows } = await c.query<
    Omit<WaitlistPerson, "joinedAt" | "leftAt"> & {
      joinedAt: Date;
      leftAt: Date | null;
      messages: (Omit<Notice, "at"> & { at: string | null })[];
    }
  >(
    `SELECT p.*,EXISTS(SELECT FROM commerce_purchases b JOIN commerce_orders o ON o.id=b.order_id
        WHERE o.account_id=p.subject AND b.revoked_at IS NULL AND b.paid_at>=p."joinedAt" AND o.parts @> '[{"kind":"club"}]') AS bought,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('window',w.title,'message',n.message,'state',
          ${shownState},
          'opened',n.opened_at IS NOT NULL,'at',n.settled_at) ORDER BY n.claimed_at),'[]')
        FROM commerce_club_notices n JOIN commerce_club_windows w ON w.id=n.window_id WHERE n.subject=p.subject) AS messages
     FROM (SELECT account_id AS subject,source,via,joined_at AS "joinedAt",
          stopped_at IS NOT NULL AS stopped,
          NULL::timestamptz AS "leftAt"
        FROM commerce_club_waitlist
       UNION ALL SELECT * FROM (SELECT DISTINCT ON(subject) subject,source,via,joined_at,false,left_at FROM commerce_club_waitlist_past o
          WHERE NOT EXISTS(SELECT FROM commerce_club_waitlist q WHERE q.account_id=o.subject) ORDER BY subject,left_at DESC) past) p
     ORDER BY "leftAt" DESC NULLS FIRST,"joinedAt" DESC`,
  );
  return rows.map((row) => ({
    ...row,
    joinedAt: row.joinedAt.toISOString(),
    leftAt: row.leftAt?.toISOString() ?? null,
    messages: row.messages.map((m) => ({
      ...m,
      at: m.at && new Date(m.at).toISOString(),
    })),
  }));
}

/** Those who wait and have not sent /stop: the segment of broadcasts and funnels. */
export async function reachableSubjects(c: Connection) {
  const { rows } = await c.query<{ subject: string }>(
    `SELECT account_id AS subject FROM commerce_club_waitlist WHERE stopped_at IS NULL`,
  );
  return new Set(rows.map((row) => row.subject));
}
export async function inWaitlist(c: Connection, subject: string) {
  const { rowCount } = await c.query(
    "SELECT FROM commerce_club_waitlist WHERE account_id=$1",
    [subject],
  );
  return !!rowCount;
}
