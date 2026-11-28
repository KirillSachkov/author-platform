ALTER TABLE materials_drafts ADD COLUMN version integer NOT NULL DEFAULT 1;
CREATE TABLE materials_publications (
 id uuid PRIMARY KEY REFERENCES materials_drafts(id),
 version integer NOT NULL,
 open boolean NOT NULL DEFAULT false,
 title text NOT NULL,
 blocks jsonb NOT NULL
);
