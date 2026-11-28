CREATE TABLE community_invitations (
 digest text PRIMARY KEY, bot text NOT NULL, chat text NOT NULL, person text NOT NULL,
 account_id text NOT NULL, target uuid NOT NULL, expires timestamptz NOT NULL,
 requested boolean NOT NULL DEFAULT false
);
CREATE INDEX community_invite_recipient ON community_invitations(bot,chat,person,account_id,expires);
