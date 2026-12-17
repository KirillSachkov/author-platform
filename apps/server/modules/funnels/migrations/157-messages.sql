-- Recover the versions already published before draft history was introduced.
CREATE TABLE funnels.draft_history (
 slug text NOT NULL REFERENCES funnels.draft, revision integer NOT NULL,
 content jsonb NOT NULL, PRIMARY KEY(slug,revision)
);
INSERT INTO funnels.draft_history SELECT slug,revision,content FROM funnels.draft;
INSERT INTO funnels.draft_history SELECT slug,revision,content FROM funnels.version ON CONFLICT DO NOTHING;
CREATE FUNCTION funnels.remember_draft() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO funnels.draft_history VALUES(NEW.slug,NEW.revision,NEW.content);
 RETURN NEW;
END $$;
CREATE TRIGGER remember_draft AFTER INSERT OR UPDATE ON funnels.draft
 FOR EACH ROW EXECUTE FUNCTION funnels.remember_draft();

CREATE TABLE funnels.asset (
 id uuid PRIMARY KEY, bot text NOT NULL, data jsonb NOT NULL,
 uploaded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX asset_by_digest ON funnels.asset(bot,(data->>'sha256'),(data->>'kind'),(data->>'name'));

CREATE TABLE funnels.message (
 id uuid NOT NULL, revision integer NOT NULL CHECK(revision>0), bot text NOT NULL,
 draft jsonb NOT NULL, author text NOT NULL, saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 cancelled_at timestamptz, PRIMARY KEY(id,revision)
);
CREATE INDEX message_by_bot ON funnels.message(bot,id,revision DESC);
CREATE TABLE funnels.approval (
 token uuid PRIMARY KEY, id uuid NOT NULL, revision integer NOT NULL,
 actor text NOT NULL, summary jsonb NOT NULL, audience text[] NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), invalidated_at timestamptz,
 FOREIGN KEY(id,revision) REFERENCES funnels.message(id,revision)
);
CREATE INDEX approval_by_message ON funnels.approval(id,revision);
CREATE TABLE funnels.message_dispatch (
 operation_id uuid PRIMARY KEY REFERENCES funnels.operation,
 id uuid NOT NULL, revision integer NOT NULL, actor text NOT NULL,
 approval uuid UNIQUE REFERENCES funnels.approval, target text NOT NULL,
 FOREIGN KEY(id,revision) REFERENCES funnels.message(id,revision)
);
CREATE UNIQUE INDEX one_confirmed_message ON funnels.message_dispatch(id,revision) WHERE approval IS NOT NULL;

ALTER TABLE funnels.delivery ALTER COLUMN contact_id DROP NOT NULL,
 ADD COLUMN channel_id text,
 ADD CONSTRAINT one_delivery_destination CHECK (
   (channel_id IS NULL AND contact_id IS NOT NULL) OR
   (channel_id IS NOT NULL AND channel_id ~ '^-100[1-9][0-9]{0,12}$' AND contact_id IS NULL
      AND kind='broadcast' AND operation_id IS NOT NULL)
 );
CREATE UNIQUE INDEX one_message_per_recipient ON funnels.delivery(operation_id,contact_id)
 WHERE operation_id IS NOT NULL AND kind='broadcast' AND contact_id IS NOT NULL;
CREATE UNIQUE INDEX one_message_per_channel ON funnels.delivery(operation_id)
 WHERE channel_id IS NOT NULL;

-- Trials and channel posts never contribute to a student's activity.
CREATE OR REPLACE FUNCTION funnels.record_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.channel_id IS NULL AND NOT EXISTS (
   SELECT FROM funnels.operation WHERE id=NEW.operation_id AND action='test'
 ) THEN
   PERFORM funnels.journal_delivery(NEW);
 END IF;
 RETURN NEW;
END $$;
-- Reject the former direct command even during a rolling API upgrade.
ALTER TABLE funnels.operation ADD CONSTRAINT broadcast_needs_confirmation
 CHECK (action<>'broadcast' OR (request->>'action' IS NOT DISTINCT FROM 'confirm' AND request ? 'approval')) NOT VALID;

-- Legacy trials do not have an authenticated sender. Only newly bound trials can be delivered.
ALTER TABLE funnels.operation ADD COLUMN trial_author text;

-- Free-form course and club news has the same review boundary as a post.
-- Publication and event templates do not carry an author delivery request.
CREATE TABLE funnels.news_review (
 id uuid PRIMARY KEY, actor text NOT NULL, bot text NOT NULL,
 summary jsonb NOT NULL, audience jsonb NOT NULL, accepted_at timestamptz
);
ALTER TABLE funnels.announcement ADD CONSTRAINT news_needs_confirmation
 CHECK (command->>'notify' IS DISTINCT FROM 'true' OR
        (command->>'confirmed' IS NOT DISTINCT FROM 'true' AND command ? 'approval')) NOT VALID;
