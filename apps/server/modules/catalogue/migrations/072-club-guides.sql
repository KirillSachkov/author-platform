CREATE TABLE catalogue_club_guides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('collection','navigation')),
  scope uuid REFERENCES catalogue_programmes(id),
  CHECK (scope IS NULL OR kind='navigation'),
  version integer NOT NULL DEFAULT 1,
  draft jsonb NOT NULL,
  published jsonb
);

CREATE TABLE catalogue_club_categories (material_id uuid PRIMARY KEY, category text NOT NULL);
