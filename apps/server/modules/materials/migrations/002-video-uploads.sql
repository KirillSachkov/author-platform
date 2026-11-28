CREATE TABLE materials_video_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  material uuid NOT NULL REFERENCES materials_drafts(id),
  block uuid NOT NULL,
  project uuid NOT NULL,
  filename text NOT NULL,
  bytes bigint NOT NULL CHECK (bytes > 0),
  fingerprint text NOT NULL,
  state text NOT NULL DEFAULT 'unknown',
  external uuid,
  endpoint text,
  embed text,
  version integer NOT NULL DEFAULT 1,
  UNIQUE(material, block),
  UNIQUE(project, external)
);
