CREATE TABLE materials_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  blocks jsonb NOT NULL DEFAULT '[]'
);
