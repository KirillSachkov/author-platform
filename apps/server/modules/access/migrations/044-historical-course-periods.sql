CREATE FUNCTION access_independent_course_sources(subject text, course uuid, visited timestamptz)
RETURNS TABLE(purchase uuid) LANGUAGE sql STABLE AS $$
 SELECT purchase_id FROM access_purchase_rights
 WHERE account_id=$1 AND kind='course' AND target_id=$2
   AND (expires_at IS NULL OR expires_at>$3) AND (revoked_at IS NULL OR revoked_at>$3)
 UNION ALL SELECT NULL::uuid FROM access_course_grants
 WHERE account_id=$1 AND course_id=$2 AND (expires_at IS NULL OR expires_at>$3)
$$;
