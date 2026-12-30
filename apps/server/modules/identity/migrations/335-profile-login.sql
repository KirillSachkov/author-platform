-- Consumed approvals outlive their sessions (eight days versus seven).
ALTER TABLE identity.telegram_attempt ADD COLUMN login_name text;
ALTER TABLE identity.session ADD COLUMN "telegramAttempt" uuid;
