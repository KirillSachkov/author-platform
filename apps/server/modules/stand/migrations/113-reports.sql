CREATE TABLE stand.check_report (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  report jsonb NOT NULL
);
