INSERT INTO activity.club_course_start(subject,course,started_at)
SELECT w.subject,w.course,min(e.occurred_at)
FROM access_club_visit_windows() w
JOIN activity.event e ON e.kind='lesson.opened' AND e.objects->>'account'=w.subject
 AND e.occurred_at>=w.joined AND e.occurred_at<w.cutoff
 AND e.objects->'targets' @> jsonb_build_array(jsonb_build_object('kind','course','id',w.course))
WHERE NOT EXISTS (
 SELECT FROM access_independent_course_sources(w.subject,w.course,e.occurred_at) source
 WHERE NOT EXISTS (SELECT FROM activity.event payment WHERE payment.kind='purchase.confirmed'
   AND payment.fact_key=source.purchase::text AND payment.occurred_at>e.occurred_at)
)
GROUP BY w.subject,w.course
ON CONFLICT(subject,course) DO UPDATE
SET started_at=least(activity.club_course_start.started_at,excluded.started_at);
