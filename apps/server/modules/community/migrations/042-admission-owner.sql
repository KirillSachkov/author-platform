-- An approval dispatch is an ownership basis even when its acknowledgement was lost.
ALTER TABLE community_join_requests ADD COLUMN managed_by text, ADD COLUMN managed_target uuid;
UPDATE community_join_requests r SET managed_by=i.account_id,managed_target=i.target
 FROM community_invitations i WHERE i.digest=r.digest AND r.approved AND NOT r.released AND r.person=i.person;
