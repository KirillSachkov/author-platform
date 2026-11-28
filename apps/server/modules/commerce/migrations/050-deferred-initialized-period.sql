-- Before deferred was introduced, a term change closed unsent initialized
-- jobs in the transaction updating a different purchase of the same account.
-- A pending provider id alone says nothing about a past dispatch.
UPDATE commerce_club_renewals r SET stage='deferred'
FROM commerce_attempts a,commerce_club_consents s
WHERE r.attempt_id=a.id AND s.parent_attempt=r.parent_attempt
  AND r.stage='closed' AND s.state='active' AND a.status='pending' AND a.external_id IS NOT NULL
  AND EXISTS(SELECT FROM commerce_purchases p JOIN commerce_orders o ON o.id=p.order_id
    WHERE o.account_id=s.account_id AND o.id<>a.order_id AND p.xmin=r.xmin)
  AND NOT EXISTS(SELECT FROM commerce_payments p WHERE p.attempt_id=a.id)
  AND NOT EXISTS(SELECT FROM commerce_refunds f WHERE f.attempt_id=a.id);
