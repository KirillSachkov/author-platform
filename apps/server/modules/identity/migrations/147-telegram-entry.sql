ALTER TABLE identity."user" ALTER COLUMN email DROP NOT NULL;
ALTER TABLE identity."user" ADD CONSTRAINT verified_email_present
  CHECK (NOT "emailVerified" OR email IS NOT NULL);

-- Existing attempts are bound to an address. Never turn a failed lookup
-- from an older client into permission to register a different account.
ALTER TABLE identity.telegram_attempt
  ADD COLUMN identify_by_bot boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT bot_entry_only CHECK (NOT identify_by_bot OR purpose='login');
