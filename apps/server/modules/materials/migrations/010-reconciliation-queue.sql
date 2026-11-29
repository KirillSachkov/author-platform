CREATE VIEW materials_recovery_queue(kind,id,state) AS
SELECT 'video',id,state FROM materials_video_uploads WHERE NOT deleted AND (state <> 'ready' OR deleting);
