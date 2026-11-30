CREATE TABLE access_material_grants (
  account_id text NOT NULL,
  material_id uuid NOT NULL,
  expires_at timestamptz,
  PRIMARY KEY (account_id, material_id)
);
