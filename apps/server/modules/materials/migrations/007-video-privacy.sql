-- Release leftover recording bindings from edits made before type transitions detached them.
UPDATE materials_video_uploads u SET attached=false,variant=false
FROM materials_drafts d
WHERE d.id=u.material AND (u.attached OR u.variant) AND NOT EXISTS (
  SELECT 1 FROM jsonb_array_elements(d.blocks) b
  WHERE b->>'id'=u.block::text AND (b->'body'->>'kind'='video' OR
    EXISTS (SELECT 1 FROM jsonb_array_elements(b->'alternatives') v WHERE v->>'kind'='video'))
);

ALTER TABLE materials_video_uploads
  ADD COLUMN embed_privacy_state text NOT NULL DEFAULT 'original'
    CHECK (embed_privacy_state IN ('original','closing','closed','opening')),
  ADD COLUMN embed_privacy_before jsonb;

-- Reconcile older local closures on the next author review as well.
UPDATE materials_video_uploads u SET embed_privacy_state='closing'
WHERE NOT u.encrypted AND EXISTS (
  SELECT 1 FROM materials_published_videos p JOIN materials_publications e ON e.id=p.material
  WHERE p.recording=u.id AND NOT e.open
) AND NOT EXISTS (
  SELECT 1 FROM materials_published_videos p JOIN materials_publications e ON e.id=p.material
  JOIN materials_video_uploads other ON other.id=p.recording
  WHERE other.external=u.external AND e.open
);
