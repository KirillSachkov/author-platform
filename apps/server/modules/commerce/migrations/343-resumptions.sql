-- Only an explicit stop of a live mandate is reversible. Older stops
-- cannot be distinguished from conflicting bank notifications.
ALTER TABLE commerce_club_consents ADD COLUMN buyer_paused boolean NOT NULL DEFAULT false;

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
