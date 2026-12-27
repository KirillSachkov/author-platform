CREATE TABLE catalogue_resources (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 version integer NOT NULL DEFAULT 1,
 draft jsonb NOT NULL,
 published jsonb,
 published_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
