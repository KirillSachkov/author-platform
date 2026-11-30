CREATE TABLE learning_course_completions (
 account_id text NOT NULL,
 course uuid NOT NULL,
 completed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 materials uuid[] NOT NULL,
 PRIMARY KEY (account_id,course)
);
