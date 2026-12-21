import type { PoolClient } from "pg";

// Keep retries from inflating the audience. Never return personalised delivery bodies.
export async function broadcastReport(db: PoolClient, bot: string) {
  return (
    await db.query<Record<string, unknown>>(
      `
WITH batches AS (
 SELECT operation_id,announcement_id,event_id,event_notice,
 min(due_at) AS at,bool_or(channel_id IS NOT NULL) AS channel,
 count(distinct coalesce(contact_id,channel_id))::int AS total,
 count(distinct coalesce(contact_id,channel_id)) FILTER(WHERE state='delivered')::int AS delivered,
 count(*) FILTER(WHERE state IN ('sending','pending'))::int AS pending,
 count(*) FILTER(WHERE state='suppressed')::int AS suppressed,
 count(*) FILTER(WHERE state='unknown')::int AS unknown,
 count(*) FILTER(WHERE state='rejected')::int AS rejected
 FROM funnels.delivery WHERE bot=$1 AND kind='broadcast'
 GROUP BY operation_id,announcement_id,event_id,event_notice
)
SELECT b.at,b.channel,b.total,b.delivered,b.pending,b.suppressed,b.unknown,b.rejected,
 coalesce(m.draft->>'title',a.command->>'title',l.title,'Рассылка') AS title,
 left(coalesce(m.draft->'body'->>'text',a.command->>'text',
 CASE b.event_notice WHEN 'announce' THEN 'Анонс эфира' WHEN 'start' THEN 'Начало эфира'
 WHEN 'reminder' THEN 'Напоминание об эфире' END,
 o.request->>'text',''),300) AS preview
FROM batches b
LEFT JOIN funnels.operation o ON o.id=b.operation_id AND o.bot=$1
LEFT JOIN funnels.message_dispatch x ON x.operation_id=o.id
LEFT JOIN funnels.message m ON m.id=x.id AND m.revision=x.revision AND m.bot=$1
LEFT JOIN funnels.announcement a ON a.id=b.announcement_id
LEFT JOIN funnels.live_session l ON l.id=b.event_id
WHERE o.action='broadcast' OR a.id IS NOT NULL OR l.id IS NOT NULL
ORDER BY b.at DESC`,
      [bot],
    )
  ).rows;
}
