-- The bot greets a person in a group once, however often they leave and return.
CREATE TABLE community_greetings (
 bot text NOT NULL, chat text NOT NULL, person text NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sending','delivered','rejected','unknown','skipped')),
 attempts int NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 retry_after timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(bot,chat,person)
);
CREATE INDEX community_greetings_due ON community_greetings(retry_after) WHERE state='pending';
-- Everyone admitted before this release is in the group already.
INSERT INTO community_greetings(bot,chat,person,state)
SELECT DISTINCT r.bot,i.chat,r.person,'skipped' FROM community_join_requests r
JOIN community_invitations i USING(digest) WHERE r.approved AND r.person=i.person;
-- When Telegram confirmed the entry. It stays after the person has left.
ALTER TABLE community_join_requests ADD COLUMN entered_at timestamptz;
