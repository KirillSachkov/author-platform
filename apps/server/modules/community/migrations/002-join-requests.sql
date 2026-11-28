CREATE TABLE community_join_requests (
 bot text NOT NULL, update_id bigint NOT NULL, digest text NOT NULL REFERENCES community_invitations,
 person text NOT NULL, retry_after timestamptz NOT NULL DEFAULT now(), finished boolean NOT NULL DEFAULT false,
 PRIMARY KEY(bot,update_id)
);
