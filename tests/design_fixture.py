"""Synthetic facts the product does not let a client write: the past, a provider's answer, a finished review."""

STATEMENTS = {
    "ready-video": """INSERT INTO materials_video_uploads(id,material,block,project,filename,bytes,fingerprint,state,external,embed,init_sent,duration_seconds)
SELECT gen_random_uuid(),id,(b->>'id')::uuid,:'project','video.mp4',1,repeat('a',64),'ready',gen_random_uuid(),'https://kinescope.io/embed/'||gen_random_uuid(),true,:'seconds'
FROM materials_drafts, jsonb_array_elements(blocks) b WHERE id=:'id' AND b->'body'->>'kind'='video'""",
    "published-at": """UPDATE materials_publications SET published_at=:'at' WHERE id=:'id'""",
    "live-at": """UPDATE funnels.live_session SET scheduled_at=:'at' WHERE id=:'id'""",
    "telegram-link": """INSERT INTO identity.telegram_link(account_id,telegram_id,bot) VALUES(:'account',:'telegram','controlled')""",
    "stopped-at": """INSERT INTO learning_positions(account_id,recording,seconds) SELECT :'account',recording,:'seconds' FROM materials_published_videos WHERE material=:'material'""",
    "personal-material": """INSERT INTO access_material_grants(account_id,material_id,received_at) VALUES(:'account',:'material',now()+interval '1 second')""",
    "board-announcements": """UPDATE funnels.announcement SET published=false WHERE id NOT IN (SELECT DISTINCT ON (command->>'title') id FROM funnels.announcement
WHERE command->>'title' IN ('Как выбрать микрофон','Разбор выпусков участников','Свет и кадр') ORDER BY command->>'title', created_at DESC)""",
}
