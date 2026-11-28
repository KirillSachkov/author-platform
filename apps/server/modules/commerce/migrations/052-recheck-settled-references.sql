-- Revisit intermediate installations where a sibling's outcome hid the primary
-- form, or the parent consent remained pending after a full bank refund.
UPDATE commerce_attempts a
SET recheck_order=true, checked_at='epoch'
WHERE a.connection='tbank' AND (
    (a.status IN ('paid','refunded') AND EXISTS (
        SELECT FROM commerce_club_renewals r WHERE r.attempt_id=a.id
        AND r.stage IN ('created','initializing','charging') AND cardinality(a.discovered)>1))
    OR (a.status='refunded' AND EXISTS (
        SELECT FROM commerce_club_consents s WHERE s.parent_attempt=a.id AND s.state='pending'))
    OR (a.status='failed' AND EXISTS (SELECT FROM commerce_payments p WHERE p.attempt_id=a.id))
);
