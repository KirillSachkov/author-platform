-- Before privacy tracking, releasing a replacement erased the former publication binding.
-- A ready recording in a previously published material may therefore have had a public embed.
UPDATE materials_video_uploads u
SET embed_privacy_state='closing', embed_privacy_request=u.material
WHERE u.embed_privacy_state='original' AND u.state='ready'
  AND u.external IS NOT NULL AND u.embed IS NOT NULL
  AND NOT u.encrypted AND NOT u.deleting AND NOT u.deleted
  AND EXISTS (SELECT 1 FROM materials_publications e WHERE e.id=u.material)
  AND NOT EXISTS (
    SELECT 1 FROM materials_published_videos p
    JOIN materials_publications e ON e.id=p.material
    JOIN materials_video_uploads bound ON bound.id=p.recording
    WHERE e.open AND bound.external=u.external
  );
