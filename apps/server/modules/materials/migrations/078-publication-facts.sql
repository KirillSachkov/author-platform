-- The date of earlier publications was not recorded and stays unknown.
ALTER TABLE materials_publications ADD COLUMN published_at timestamptz;
ALTER TABLE materials_publications ALTER COLUMN published_at SET DEFAULT now();
ALTER TABLE materials_video_uploads ADD COLUMN duration_seconds integer CHECK (duration_seconds > 0);
