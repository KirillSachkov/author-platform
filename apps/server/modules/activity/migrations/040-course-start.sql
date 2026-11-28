CREATE INDEX activity_course_starts ON activity.event ((objects->>'account'),(objects->>'course'),occurred_at) WHERE kind='lesson.opened';
CREATE FUNCTION activity.course_started_before(subject text, course uuid, cutoff timestamptz) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT FROM activity.event WHERE kind='lesson.opened' AND objects->>'account'=subject AND objects->>'course'=course::text AND occurred_at<cutoff)
$$;
