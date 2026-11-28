-- Journal facts are append-only. Later mail and receipt bookkeeping does not
-- replace this witness to the transaction that moved a club term.
CREATE FUNCTION activity.changed_other_club_purchase(change xid, subject text, original uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT FROM activity.event e WHERE e.xmin=$1
   AND e.kind IN ('purchase.confirmed','access.revoked','access.restored')
   AND e.objects->>'account'=$2 AND e.objects->>'order'<>$3::text
   AND e.objects->'targets' @> '[{"kind":"club"}]')
$$;
