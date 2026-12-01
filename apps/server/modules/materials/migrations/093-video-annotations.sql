ALTER TABLE materials_video_uploads
  ADD COLUMN annotations jsonb,
  ADD COLUMN annotation_version integer NOT NULL DEFAULT 1;
ALTER TABLE materials_published_videos ADD COLUMN annotations jsonb;
