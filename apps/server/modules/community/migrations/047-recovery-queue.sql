CREATE VIEW community_open_requests AS
SELECT * FROM community_join_requests WHERE NOT finished;

CREATE VIEW community_managed_reviews AS
SELECT * FROM community_join_requests
WHERE managed_by IS NOT NULL AND finished AND approved AND settle_after IS NULL AND NOT released;

CREATE VIEW community_recovery_queue(kind,id,state) AS
SELECT 'community-request',bot || ':' || update_id,
  CASE WHEN approved THEN 'awaiting-membership'
       WHEN settle_after IS NOT NULL THEN 'approval-unconfirmed'
       ELSE 'pending' END
FROM community_open_requests
UNION ALL
SELECT 'community-membership',r.bot || ':' || r.update_id,'review'
FROM community_managed_reviews r JOIN community_invitations i USING(digest,person)
UNION ALL
SELECT 'community-membership',bot || ':' || update_id,'approval-unconfirmed'
FROM community_join_requests WHERE finished AND NOT released AND settle_after IS NOT NULL AND managed_by IS NOT NULL;
