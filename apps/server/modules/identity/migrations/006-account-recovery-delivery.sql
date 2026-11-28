ALTER TABLE identity.account_recovery ADD COLUMN delivered_at timestamptz;
-- Previously, only challenges already accepted by SMTP were written.
UPDATE identity.account_recovery SET delivered_at = clock_timestamp();
