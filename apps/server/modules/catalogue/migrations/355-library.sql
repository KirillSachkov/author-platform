-- A release changes the pointer, never the edition. Revision also invalidates
-- selections across a withdrawal or a switch away and back to the same version.
CREATE TABLE catalogue_library_editions (
  id text NOT NULL,
  version text NOT NULL,
  bundle jsonb NOT NULL,
  PRIMARY KEY (id, version),
  CHECK (bundle->>'id'=id AND bundle->>'version'=version AND bundle->>'access'='club')
);
CREATE TABLE catalogue_library_titles (
  id text PRIMARY KEY,
  active text,
  revision integer NOT NULL DEFAULT 0,
  FOREIGN KEY (id, active) REFERENCES catalogue_library_editions(id, version)
);
