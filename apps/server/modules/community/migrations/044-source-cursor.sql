CREATE TABLE community_source_cursor (
 bot text NOT NULL, chat text NOT NULL, person text NOT NULL,
 occurred_at bigint NOT NULL, update_id bigint NOT NULL,
 PRIMARY KEY(bot,chat,person)
);
