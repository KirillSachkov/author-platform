-- Historical selections had only the latest archive timestamp.
CREATE FUNCTION access_club_visit_windows()
RETURNS TABLE(subject text, course uuid, joined timestamptz, cutoff timestamptz)
LANGUAGE sql STABLE AS $$
 SELECT p.account_id, s.target_id, p.paid_at,
        least(r.expires_at, r.revoked_at, s.archived_at)
 FROM access_club_periods p
 JOIN access_purchase_rights r ON r.purchase_id=p.purchase_id AND r.kind='club'
 CROSS JOIN access_club_selection s
 WHERE s.kind='course'
$$;
