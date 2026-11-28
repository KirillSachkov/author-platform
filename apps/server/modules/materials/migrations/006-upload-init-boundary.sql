-- Earlier unknown attempts may already exist at the provider.
ALTER TABLE materials_video_uploads ADD COLUMN init_sent boolean NOT NULL DEFAULT true;
ALTER TABLE materials_video_uploads ALTER COLUMN init_sent SET DEFAULT false;
