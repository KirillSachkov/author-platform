-- One source series per installation. Store keyed digests, not copies of
-- the private export. The source remains with the operator for rollback.
CREATE TABLE transfer_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  seed uuid NOT NULL DEFAULT gen_random_uuid(),
  series uuid,
  revision integer NOT NULL DEFAULT 0,
  boundary text,
  digest text,
  inventory jsonb NOT NULL DEFAULT '[]',
  as_of timestamptz,
  reversed boolean NOT NULL DEFAULT false
);
INSERT INTO transfer_state DEFAULT VALUES;
CREATE TABLE transfer_history (
  revision integer NOT NULL,
  reversed boolean NOT NULL,
  confirmation text NOT NULL,
  counts jsonb NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (revision, reversed)
);
CREATE TABLE transfer_ledger (
  id text PRIMARY KEY,
  handle jsonb NOT NULL,
  digest text NOT NULL,
  stamp text NOT NULL
);
CREATE TABLE transfer_alias (
  slug text PRIMARY KEY,
  material uuid NOT NULL
);
