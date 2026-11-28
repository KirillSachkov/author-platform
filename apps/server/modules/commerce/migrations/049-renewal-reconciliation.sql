ALTER TABLE commerce_attempts ADD COLUMN discovered text[] NOT NULL DEFAULT '{}';
ALTER TABLE commerce_club_renewals DROP CONSTRAINT commerce_club_renewals_stage_check,
 ADD CHECK(stage IN ('created','initializing','charging','closed','deferred'));
-- Any charge requires an external id before its marker can be claimed.
UPDATE commerce_club_renewals r SET stage='deferred'
FROM commerce_attempts a,commerce_club_consents s
WHERE r.attempt_id=a.id AND r.parent_attempt=s.parent_attempt AND s.state='active'
 AND r.stage='closed' AND a.external_id IS NULL AND a.status='unknown';
-- Existing installations already have immutable evidence of additional bank ids.
WITH known AS (
 SELECT attempt_id,external_id FROM commerce_payments
 UNION SELECT attempt_id,external_id FROM commerce_refunds WHERE attempt_id IS NOT NULL
) UPDATE commerce_attempts a SET discovered=ids.references
FROM (SELECT attempt_id,array_agg(external_id) AS references FROM known GROUP BY attempt_id) ids
WHERE a.id=ids.attempt_id;

-- Older workers could close a dispatched operation on a sibling confirmation.
-- Reconcile the original id before letting that consent create another charge.
UPDATE commerce_club_renewals r SET stage='charging'
FROM commerce_attempts a WHERE a.id=r.attempt_id AND r.stage='closed' AND a.external_id IS NOT NULL
 AND EXISTS (SELECT FROM commerce_payments p WHERE p.attempt_id=a.id AND p.external_id<>a.external_id)
 AND NOT EXISTS (SELECT FROM commerce_payments p WHERE p.attempt_id=a.id AND p.external_id=a.external_id);
UPDATE commerce_attempts a SET checked_at='epoch',recheck_order=true
FROM commerce_club_renewals r WHERE r.attempt_id=a.id AND r.stage='charging';
