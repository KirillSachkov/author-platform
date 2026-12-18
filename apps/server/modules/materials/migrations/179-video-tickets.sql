CREATE TABLE materials_video_tickets (
  digest bytea PRIMARY KEY CHECK (octet_length(digest) = 32),
  account text NOT NULL,
  session_id text NOT NULL,
  course uuid,
  draft boolean NOT NULL,
  material uuid NOT NULL,
  block uuid NOT NULL,
  generation integer NOT NULL,
  recording uuid NOT NULL REFERENCES materials_video_uploads(id) ON DELETE CASCADE,
  external uuid NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '60 seconds'),
  callbacks smallint NOT NULL DEFAULT 0 CHECK (callbacks BETWEEN 0 AND 2)
);
CREATE INDEX materials_video_tickets_expiry ON materials_video_tickets(expires_at);
