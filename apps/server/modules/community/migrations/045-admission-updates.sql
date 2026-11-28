CREATE TABLE community_received_updates (
 bot text NOT NULL, update_id bigint NOT NULL, PRIMARY KEY(bot,update_id)
);
INSERT INTO community_received_updates(bot,update_id)
 SELECT bot,update_id FROM community_join_requests
 UNION SELECT bot,update_id FROM community_source_cursor;
