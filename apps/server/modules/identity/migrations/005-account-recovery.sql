CREATE TABLE identity.account_recovery (
  id uuid PRIMARY KEY,
  author_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  idempotency_key uuid NOT NULL,
  account_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  old_email text NOT NULL,
  new_email text NOT NULL,
  contact_version integer NOT NULL,
  telegram_links jsonb NOT NULL,
  code_hash text NOT NULL,
  failures integer NOT NULL DEFAULT 0,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','done','conflict')),
  expires timestamptz NOT NULL,
  UNIQUE (author_id, idempotency_key)
);
