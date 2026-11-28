CREATE SCHEMA activity;
CREATE TABLE activity.position (singleton boolean PRIMARY KEY CHECK(singleton), last_cursor bigint NOT NULL);
INSERT INTO activity.position VALUES(true,0);
CREATE TABLE activity.event (
 cursor bigint PRIMARY KEY, id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 kind text NOT NULL, fact_key text NOT NULL, occurred_at timestamptz NOT NULL,
 objects jsonb NOT NULL, UNIQUE(kind,fact_key)
);
CREATE TABLE activity.contact (
 bot text NOT NULL, person text NOT NULL, id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(), PRIMARY KEY(bot,person)
);

CREATE FUNCTION activity.contact_ref(bot_id text, person_id text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE ref uuid;
BEGIN
 INSERT INTO activity.contact(bot,person) VALUES(bot_id,person_id) ON CONFLICT DO NOTHING;
 SELECT id INTO STRICT ref FROM activity.contact WHERE bot=bot_id AND person=person_id;
 RETURN ref;
END $$;

-- Serialize position allocation through commit. A reader never advances past an uncommitted fact.
CREATE FUNCTION activity.append(event_kind text, natural_key text, facts jsonb, fact_time timestamptz DEFAULT clock_timestamp())
RETURNS void LANGUAGE plpgsql AS $$
DECLARE position bigint;
BEGIN
 UPDATE activity.position SET last_cursor=last_cursor+1 RETURNING last_cursor INTO STRICT position;
 INSERT INTO activity.event(cursor,kind,fact_key,objects,occurred_at)
 VALUES(position,event_kind,natural_key,jsonb_strip_nulls(facts),fact_time)
 ON CONFLICT(kind,fact_key) DO NOTHING;
END $$;
