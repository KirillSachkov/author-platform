-- A verified Telegram link can be the only remaining contact on a buyer.
ALTER TABLE identity.account_recovery ALTER COLUMN old_email DROP NOT NULL;
ALTER TABLE identity.account_recovery ADD CHECK (old_email IS NOT NULL OR telegram_links <> '{}'::jsonb);
