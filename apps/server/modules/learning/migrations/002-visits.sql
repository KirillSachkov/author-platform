ALTER TABLE learning_lessons ADD COLUMN visit uuid, ADD COLUMN last_course uuid;
CREATE TABLE learning_course_visits (
 account_id text NOT NULL, course uuid NOT NULL, material uuid NOT NULL,
 visited_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(account_id,course,material)
);
