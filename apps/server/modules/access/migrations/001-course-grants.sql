CREATE TABLE access_course_grants (
 account_id text NOT NULL,
 course_id uuid NOT NULL,
 expires_at timestamptz,
 PRIMARY KEY (account_id,course_id)
);
