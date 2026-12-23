CREATE TABLE commerce_prodamus_reviews (
 attempt_id uuid NOT NULL REFERENCES commerce_attempts,
 outcome text NOT NULL CHECK(outcome IN ('refunded','closed')),
 author_id text NOT NULL,
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(attempt_id,outcome)
);
