ALTER TABLE materials_video_uploads
  ADD COLUMN variant boolean NOT NULL DEFAULT false,
  ADD COLUMN delete_requested boolean NOT NULL DEFAULT false,
  ADD COLUMN encrypted_at_init boolean NOT NULL DEFAULT false;
