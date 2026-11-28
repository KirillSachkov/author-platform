ALTER TABLE materials_video_uploads DROP CONSTRAINT materials_video_uploads_material_block_key,
  ADD COLUMN attached boolean NOT NULL DEFAULT true,
  ADD COLUMN encrypted boolean NOT NULL DEFAULT false,
  ADD COLUMN deleting boolean NOT NULL DEFAULT false,
  ADD COLUMN deleted boolean NOT NULL DEFAULT false,
  ADD COLUMN replaces uuid REFERENCES materials_video_uploads(id);
CREATE UNIQUE INDEX materials_video_current ON materials_video_uploads(material,block) WHERE attached;
CREATE TABLE materials_published_videos (
  material uuid NOT NULL REFERENCES materials_publications(id),
  block uuid NOT NULL,
  recording uuid NOT NULL REFERENCES materials_video_uploads(id),
  PRIMARY KEY(material,block)
);
-- Previous publications contained captions only. Explicit publication binds playable media.
