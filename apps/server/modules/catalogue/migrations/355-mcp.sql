-- Separate from one-time selections and author grants. Store only digests.
CREATE TABLE catalogue_library_connections (
  id text PRIMARY KEY,
  account_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','pending','approved','active')),
  device_hash text UNIQUE,
  code_hash text,
  token_hash text UNIQUE,
  attempts integer NOT NULL DEFAULT 0,
  polls integer NOT NULL DEFAULT 0
);
CREATE INDEX catalogue_library_connection_owner ON catalogue_library_connections(account_id);
CREATE INDEX catalogue_library_connection_expiry ON catalogue_library_connections(expires_at);
