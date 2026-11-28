CREATE TABLE activity.club_course_start (
 subject text NOT NULL, course uuid NOT NULL, started_at timestamptz NOT NULL,
 PRIMARY KEY(subject,course)
);

INSERT INTO activity.club_course_start(subject,course,started_at)
SELECT w.subject,w.course,min(e.occurred_at)
FROM access_club_visit_windows() w
JOIN activity.event e ON e.kind='lesson.opened' AND e.objects->>'account'=w.subject
 AND e.occurred_at>=w.joined AND e.occurred_at<w.cutoff
 AND (e.objects->>'course'=w.course::text OR
      e.objects->'targets' @> jsonb_build_array(jsonb_build_object('kind','course','id',w.course)))
GROUP BY w.subject,w.course;

CREATE OR REPLACE FUNCTION activity.course_started_before(subject text, course uuid, cutoff timestamptz)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT FROM activity.club_course_start s
               WHERE s.subject=$1 AND s.course=$2 AND s.started_at<$3)
$$;
