CREATE TABLE community_invitations (
 digest text PRIMARY KEY, bot text NOT NULL, chat text NOT NULL, person text NOT NULL,
 account_id text NOT NULL, target uuid NOT NULL, expires timestamptz NOT NULL
);
CREATE INDEX community_invite_recipient ON community_invitations(bot,chat,person,account_id,expires);
CREATE TABLE community_join_requests (
 bot text NOT NULL, update_id bigint NOT NULL, digest text NOT NULL REFERENCES community_invitations,
 person text NOT NULL, retry_after timestamptz NOT NULL DEFAULT now(), finished boolean NOT NULL DEFAULT false,
 PRIMARY KEY(bot,update_id)
);
