CREATE INDEX community_managed_admissions_due ON community_join_requests(bot,retry_after,update_id)
 WHERE finished AND approved AND settle_after IS NULL AND NOT released AND managed_by IS NOT NULL;
