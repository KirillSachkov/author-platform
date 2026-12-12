ALTER TABLE access_purchase_rights ADD COLUMN starts_at timestamptz NOT NULL DEFAULT '-infinity';
CREATE OR REPLACE FUNCTION access_independent_course_sources(subject text, course uuid, visited timestamptz)
RETURNS TABLE(purchase uuid) LANGUAGE sql STABLE AS $$
 SELECT purchase_id FROM access_purchase_rights
 WHERE account_id=$1 AND kind='course' AND target_id=$2 AND starts_at<=$3
   AND (expires_at IS NULL OR expires_at>$3) AND (revoked_at IS NULL OR revoked_at>$3)
 UNION ALL SELECT NULL::uuid FROM access_course_grants
 WHERE account_id=$1 AND course_id=$2 AND (expires_at IS NULL OR expires_at>$3)
$$;
ALTER TABLE access_club_periods
 DROP CONSTRAINT access_club_periods_months_check,
 ADD COLUMN gift_days integer NOT NULL DEFAULT 0,
 ADD COLUMN granted_at timestamptz,
 ADD CHECK(months IN (1,6,12) OR (months=0 AND gift_days>0));
