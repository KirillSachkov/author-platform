-- Non-null while delivery has been attempted and membership has not yet been observed.
ALTER TABLE community_join_requests ADD COLUMN settle_after timestamptz;
UPDATE community_join_requests r SET settle_after=now()+interval '45 seconds'
 WHERE managed_by IS NOT NULL AND NOT released AND NOT EXISTS (
 SELECT FROM community_membership_observations o WHERE o.account_id=r.managed_by AND o.target=r.managed_target
 AND o.contact=activity.contact_ref(r.bot,r.person) AND o.member);
