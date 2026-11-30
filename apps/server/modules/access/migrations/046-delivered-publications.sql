CREATE TABLE access_publication_deliveries (
  id uuid PRIMARY KEY,
  token uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
  bot text NOT NULL,
  recipient text NOT NULL,
  source text NOT NULL,
  material_id uuid NOT NULL,
  days integer CHECK (days > 0),
  renewable boolean NOT NULL,
  existing_grant uuid REFERENCES access_publication_deliveries(id),
  grant_id uuid REFERENCES access_publication_deliveries(id),
  received_at timestamptz,
  expires_at timestamptz
);
CREATE INDEX access_publication_by_source ON access_publication_deliveries
  (bot, recipient, source, material_id, received_at DESC) WHERE received_at IS NOT NULL;

ALTER TABLE access_material_grants ADD COLUMN received_at timestamptz NOT NULL DEFAULT now();
