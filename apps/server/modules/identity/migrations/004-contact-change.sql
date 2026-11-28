ALTER TABLE identity.telegram_attempt DROP CONSTRAINT telegram_attempt_purpose_check;
ALTER TABLE identity.telegram_attempt ADD CHECK (purpose IN ('login','link','change-current','change-next'));

CREATE TABLE identity.contact_change (
  id uuid PRIMARY KEY,
  account_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  bot text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('email','telegram','unlink')),
  current_method text NOT NULL CHECK (current_method IN ('email','telegram')),
  old_email text NOT NULL,
  old_telegram text,
  new_email text,
  stage text NOT NULL DEFAULT 'current' CHECK (stage IN ('current','next','done','cancelled','conflict')),
  otp_hash text,
  failures integer NOT NULL DEFAULT 0,
  telegram_attempt uuid,
  expires timestamptz NOT NULL DEFAULT (now() + interval '5 minutes')
);
CREATE INDEX contact_change_expiry ON identity.contact_change(expires);

CREATE TABLE identity.membership_reconciliation (
  change_id uuid PRIMARY KEY,
  account_id text NOT NULL REFERENCES identity."user"(id),
  bot text NOT NULL,
  previous_telegram text NOT NULL,
  next_telegram text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE identity.contact_notification (
  change_id uuid PRIMARY KEY,
  recipient text NOT NULL,
  retry_after timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE identity."user" ADD COLUMN contact_version integer NOT NULL DEFAULT 0;
ALTER TABLE identity.contact_change ADD COLUMN initial_version integer NOT NULL;
ALTER TABLE identity.telegram_attempt ADD COLUMN contact_version integer NOT NULL DEFAULT 0;
