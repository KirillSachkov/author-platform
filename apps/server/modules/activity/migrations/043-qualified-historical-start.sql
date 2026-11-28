-- 042 inserted its inferred starts in the same transaction as its ledger entry.
-- Preserve starts recorded by a live lesson read. Rebuild the historical rows
-- only where the event itself identifies the course among the reader's grants.
DELETE FROM activity.club_course_start s
USING platform_migrations m
WHERE m.name='activity/migrations/042-club-course-start.sql' AND s.xmin=m.xmin;

INSERT INTO activity.club_course_start(subject,course,started_at)
SELECT w.subject,w.course,min(e.occurred_at)
FROM access_club_visit_windows() w
JOIN activity.event e ON e.kind='lesson.opened' AND e.objects->>'account'=w.subject
 AND e.occurred_at>=w.joined AND e.occurred_at<w.cutoff
 AND e.objects->'targets' @> jsonb_build_array(jsonb_build_object('kind','course','id',w.course))
WHERE NOT access_has_independent_course(w.subject,w.course)
GROUP BY w.subject,w.course
ON CONFLICT(subject,course) DO UPDATE
SET started_at=least(activity.club_course_start.started_at,excluded.started_at);
