CREATE TABLE catalogue_library_requests (
  request_id text PRIMARY KEY,
  selection_id text NOT NULL REFERENCES catalogue_library_selections ON DELETE CASCADE,
  secret_hash text NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  polls integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','denied','cancelled','used'))
);
CREATE INDEX catalogue_library_selection_requests ON catalogue_library_requests(selection_id);
