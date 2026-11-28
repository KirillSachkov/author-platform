-- A direct visit listed the courses granted to the reader at that instant.
-- Without an independent purchase, only the club could have supplied that grant.
CREATE FUNCTION access_has_independent_course(subject text, course uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS (SELECT FROM access_purchase_rights
                WHERE account_id=$1 AND kind='course' AND target_id=$2
                UNION ALL SELECT FROM access_course_grants WHERE account_id=$1 AND course_id=$2)
$$;
