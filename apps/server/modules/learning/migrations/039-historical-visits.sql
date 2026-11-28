-- Before the journal, the learning module retained the latest visit for each course lesson.
SELECT activity.append('lesson.opened',gen_random_uuid()::text,
 jsonb_build_object('account',account_id,'course',course,'lesson',material),visited_at)
 FROM learning_course_visits ORDER BY visited_at,account_id,course,material;
