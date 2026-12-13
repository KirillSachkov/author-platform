-- Move only registrations made before a confirmed binding. Never copy a cabinet
-- registration to a new cabinet on relink, or broaden either existing consent.
CREATE FUNCTION funnels.bind_workshop(bot_id text, person text, cabinet text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE guest text := 'bot:' || person;
BEGIN
 DELETE FROM funnels.workshop_ticket WHERE bot=bot_id AND contact_id=person;
 IF cabinet IS NULL THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('workshop:'||cabinet,0));
 WITH previous AS (
   DELETE FROM funnels.workshop_registration WHERE subject=guest RETURNING *
 )
 INSERT INTO funnels.workshop_registration AS r(slug,subject,choice,notices,marketing,registered_at)
 SELECT slug,cabinet,choice,notices,marketing,registered_at FROM previous
 ON CONFLICT(slug,subject) DO UPDATE SET notices=r.notices AND excluded.notices,
   marketing=r.marketing AND excluded.marketing;
 WITH previous AS (
   DELETE FROM funnels.workshop_waitlist WHERE subject=guest RETURNING *
 )
 INSERT INTO funnels.workshop_waitlist AS q(subject,notices,marketing,joined_at)
 SELECT cabinet,notices,marketing,joined_at FROM previous
 ON CONFLICT(subject) DO UPDATE SET notices=q.notices AND excluded.notices,
   marketing=q.marketing AND excluded.marketing;
 WITH previous AS (
   DELETE FROM funnels.workshop_notice WHERE subject=guest RETURNING *
 )
 INSERT INTO funnels.workshop_notice(id,slug,subject,kind,occurrence,state,channel)
 SELECT id,slug,cabinet,kind,occurrence,state,channel FROM previous ON CONFLICT DO NOTHING;
END $$;
