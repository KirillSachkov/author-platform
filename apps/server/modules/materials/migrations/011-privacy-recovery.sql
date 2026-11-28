CREATE VIEW materials_pending_embed_privacy AS
SELECT * FROM materials_video_uploads WHERE embed_privacy_state IN ('closing','opening');

CREATE OR REPLACE VIEW materials_recovery_queue(kind,id,state) AS
SELECT 'video',id,CASE WHEN deleting THEN 'deleting' ELSE state END
FROM materials_video_uploads WHERE NOT deleted AND (state <> 'ready' OR deleting)
UNION ALL
SELECT 'video-privacy',id,embed_privacy_state FROM materials_pending_embed_privacy;
