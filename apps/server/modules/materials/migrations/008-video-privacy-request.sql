ALTER TABLE materials_video_uploads ADD COLUMN embed_privacy_request uuid REFERENCES materials_drafts(id);
