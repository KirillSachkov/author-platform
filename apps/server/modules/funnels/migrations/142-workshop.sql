CREATE TABLE funnels.workshop (
 slug text PRIMARY KEY, title text NOT NULL,
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
 window_hours integer NOT NULL DEFAULT 72 CHECK(window_hours BETWEEN 1 AND 8760),
 live_url text NOT NULL, replay_url text, offer_id uuid NOT NULL,
 version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE funnels.workshop_waitlist (
 subject text PRIMARY KEY, email_backup boolean NOT NULL DEFAULT false, marketing boolean NOT NULL DEFAULT false,
 notices boolean NOT NULL DEFAULT true, joined_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE funnels.workshop_registration (
 slug text REFERENCES funnels.workshop(slug), subject text, choice text NOT NULL CHECK(choice IN ('live','replay')),
 email_backup boolean NOT NULL DEFAULT false, marketing boolean NOT NULL DEFAULT false,
 notices boolean NOT NULL DEFAULT true, registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(slug,subject)
);
CREATE INDEX workshop_registration_subject ON funnels.workshop_registration(subject);

CREATE FUNCTION funnels.workshop_event(kind text, bot text, subject text, facts jsonb)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF subject LIKE 'bot:%' THEN
   facts := facts || jsonb_build_object('contact', activity.contact_ref(bot,substr(subject,5)));
 ELSIF subject IS NOT NULL THEN
   facts := facts || jsonb_build_object('account',subject);
 END IF;
 PERFORM activity.append('workshop.'||kind,gen_random_uuid()::text,facts);
END $$;
