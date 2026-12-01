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
    "order": """INSERT INTO commerce_orders(id,account_id,email,offer_id,title,amount,currency,parts)
SELECT :'id'::uuid,:'account',:'email',id,title,amount,currency,parts FROM commerce_offers WHERE id=:'offer'""",
    "order-attempt": """INSERT INTO commerce_attempts(order_id,connection,method,external_id,status,payment_url)
VALUES(:'order','test','one-time',:'external',:'status','https://bank.example.test/form')""",
    "order-paid": """INSERT INTO commerce_purchases(order_id,mail_state) VALUES(:'order','sent')""",
    "order-refunded": """INSERT INTO commerce_purchases(order_id,revoked_at,mail_state) VALUES(:'order',now(),'sent')""",
    "order-of": """SELECT id FROM commerce_orders WHERE account_id=:'account' AND offer_id=:'offer'""",
    "club-consent": """WITH attempt AS (INSERT INTO commerce_attempts(id,order_id,connection,method,external_id,status)
VALUES(:'id',:'order','tbank','recurring','design-consent','paid') RETURNING id)
INSERT INTO commerce_club_consents(parent_attempt,account_id,terminal,amount,agreed_date,state,next_due)
SELECT id,:'account','design',600000,current_date,'active',now()+interval '1 month' FROM attempt""",
    "club-ended": """UPDATE access_purchase_rights SET expires_at=now()-interval '1 day' WHERE account_id=:'account' AND (kind='club' OR target_id='00000000-0000-4000-8000-000000000040')""",
}
