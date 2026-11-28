import { Pool } from "pg";
import { randomUUID } from "node:crypto";
const db = new Pool({ allowExitOnIdle: true });

export async function recordVisit(
  type: "programme.opened" | "lesson.opened" | "offer.opened",
  objects: Record<string, string | null | { kind: "course"; id: string }[]>,
) {
  await db.query("SELECT activity.append($1,$2,$3)", [
    type,
    randomUUID(),
    objects,
  ]);
}

export async function readEvents(after: string, limit: number) {
  const { rows } = await db.query<{
    cursor: string;
    id: string;
    type: string;
    occurredAt: Date;
    objects: Record<string, unknown>;
  }>(
    'SELECT cursor,id,kind AS type,occurred_at AS "occurredAt",objects FROM activity.event WHERE cursor>$1 ORDER BY cursor LIMIT $2',
    [after, limit],
  );
  return {
    events: rows.map(({ id, type, occurredAt, objects }) => ({
      id,
      type,
      version: 1,
      occurredAt,
      objects,
    })),
    nextCursor: rows.at(-1)?.cursor ?? after,
  };
}
