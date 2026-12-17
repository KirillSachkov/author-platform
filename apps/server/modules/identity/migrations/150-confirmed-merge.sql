-- An approval belongs to the browser session that requested it. Older
-- challenges without a session cannot authorize combining two accounts.
ALTER TABLE identity.contact_change
  DROP CONSTRAINT contact_change_stage_check,
  ADD CHECK (stage IN ('current','next','review','done','merged','cancelled','conflict')),
  ADD COLUMN session_id text,
  ADD COLUMN target_id text,
  ADD COLUMN target_version integer,
  ADD COLUMN next_telegram text,
  ADD COLUMN confirmation uuid,
  ADD COLUMN preview jsonb,
  ADD COLUMN facts_hash text,
  ADD CHECK (stage <> 'review' OR (session_id IS NOT NULL AND confirmation IS NOT NULL
              AND preview IS NOT NULL AND target_id IS NOT NULL AND target_version IS NOT NULL));

-- First private /start pins the same owner even if the contact changes
-- between the chat, the review and the final button.
ALTER TABLE identity.telegram_attempt
  ADD COLUMN target_id text,
  ADD COLUMN target_version integer;

CREATE TABLE identity.account_merge (
  source_id text PRIMARY KEY REFERENCES identity."user"(id),
  destination_id text NOT NULL REFERENCES identity."user"(id),
  change_id uuid NOT NULL UNIQUE,
  merged_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (source_id <> destination_id)
);
