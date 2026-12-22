"""A provider's answer that the product does not let a client write."""

READY_VIDEO = """INSERT INTO materials_video_uploads(id,material,block,project,filename,bytes,fingerprint,state,external,embed,init_sent,duration_seconds)
SELECT gen_random_uuid(),id,(b->>'id')::uuid,:'project','video.mp4',1,repeat('a',64),'ready',gen_random_uuid(),'https://kinescope.io/embed/'||gen_random_uuid(),true,:'seconds'
FROM materials_drafts, jsonb_array_elements(blocks) b WHERE id=:'id' AND b->'body'->>'kind'='video'"""
