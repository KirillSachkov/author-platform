ALTER TABLE identity.mail_window ADD COLUMN attempts smallint NOT NULL DEFAULT 0;
ALTER TABLE identity.mail_window ADD COLUMN pending boolean NOT NULL DEFAULT false;
UPDATE identity.mail_window SET attempts = sent;
