CREATE TABLE funnels.announcement (
  id uuid PRIMARY KEY,
  course_id uuid,
  command jsonb NOT NULL,
  published boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX announcement_feed ON funnels.announcement(course_id,created_at DESC) WHERE published;
CREATE TABLE funnels.news_preference (
  account_id text PRIMARY KEY, enabled boolean NOT NULL
);
ALTER TABLE funnels.delivery
  ADD COLUMN announcement_id uuid REFERENCES funnels.announcement(id),
  ADD COLUMN recipient_account text,
  ADD CHECK ((announcement_id IS NULL) = (recipient_account IS NULL)),
  ADD UNIQUE(announcement_id,recipient_account);
