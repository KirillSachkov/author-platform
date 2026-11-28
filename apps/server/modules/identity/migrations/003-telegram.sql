CREATE TABLE identity.telegram_link (
  account_id text PRIMARY KEY REFERENCES identity."user"(id) ON DELETE CASCADE,
  telegram_id text NOT NULL UNIQUE,
  bot text NOT NULL
);
CREATE TABLE identity.telegram_attempt (
  id uuid PRIMARY KEY,
  purpose text NOT NULL CHECK (purpose IN ('login','link')),
  account_id text REFERENCES identity."user"(id) ON DELETE CASCADE,
  bot text NOT NULL,
  secret_hash text NOT NULL,
  start_hash text NOT NULL UNIQUE,
  telegram_id text,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','consumed','cancelled','conflict')),
  expires timestamptz NOT NULL DEFAULT (now() + interval '5 minutes')
);
CREATE INDEX telegram_attempt_expiry ON identity.telegram_attempt(expires);
CREATE TABLE identity.telegram_receipt (
  bot text NOT NULL, update_id bigint NOT NULL, reply jsonb, delivered boolean NOT NULL DEFAULT false, received timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(bot,update_id)
);
