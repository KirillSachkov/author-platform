-- The 042 reader's conditional upsert locked an inferred row even when its
-- earlier timestamp won. The visit and that row lock share a transaction.
-- Replace the inference with the date of the actual club-authorized read.
UPDATE activity.club_course_start s SET started_at=e.occurred_at
FROM activity.event e, platform_migrations m
WHERE m.name='activity/migrations/042-club-course-start.sql' AND s.xmin=m.xmin
  AND s.xmax=e.xmin AND e.kind='lesson.opened' AND e.objects->>'account'=s.subject
  AND (e.objects->>'course'=s.course::text OR
       e.objects->'targets' @> jsonb_build_array(jsonb_build_object('kind','course','id',s.course)));
