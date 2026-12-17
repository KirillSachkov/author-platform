-- Telegram buyers may add a first verified email.
ALTER TABLE identity.contact_change ALTER COLUMN old_email DROP NOT NULL;
ALTER TABLE identity.contact_change ADD CONSTRAINT existing_method
  CHECK (old_email IS NOT NULL OR (current_method='telegram' AND kind='email' AND old_telegram IS NOT NULL));
