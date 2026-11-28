CREATE TABLE identity.telegram_link (
  account_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  telegram_id text NOT NULL,
  bot text NOT NULL,
  PRIMARY KEY(bot,account_id), UNIQUE(bot,telegram_id)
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
  bot text NOT NULL, update_id bigint NOT NULL, reply jsonb, outcome text CHECK (outcome IN ('delivered','rejected')), received timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(bot,update_id)
);
