CREATE TABLE catalogue_library_selections (
  selection_id text PRIMARY KEY,
  account_id text NOT NULL,
  id text NOT NULL,
  version text NOT NULL,
  revision integer NOT NULL,
  choice jsonb NOT NULL,
  mode text NOT NULL,
  sha256 text NOT NULL,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (id, version) REFERENCES catalogue_library_editions(id, version)
);
CREATE INDEX catalogue_library_expiry ON catalogue_library_selections(expires_at);
CREATE INDEX catalogue_library_owner ON catalogue_library_selections(account_id);
