-- Keep each display and the prior cancellation even after a later stop.
CREATE TABLE commerce_resumptions (
  id uuid PRIMARY KEY,
  account_id text NOT NULL,
  parent_attempt uuid NOT NULL REFERENCES commerce_club_consents,
  snapshot jsonb NOT NULL,
  shown_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  accepted_at timestamptz CHECK (accepted_at >= shown_at)
);
CREATE INDEX commerce_resumptions_parent ON commerce_resumptions(parent_attempt);
