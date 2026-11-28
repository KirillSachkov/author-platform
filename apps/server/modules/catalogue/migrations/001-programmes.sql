CREATE TABLE catalogue_programmes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 title text NOT NULL,
 version integer NOT NULL DEFAULT 1,
 entries jsonb NOT NULL DEFAULT '[]',
 published jsonb
);
