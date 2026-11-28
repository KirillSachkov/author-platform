UPDATE commerce_club_renewals r SET stage='deferred'
FROM commerce_attempts a,commerce_club_consents s
WHERE r.attempt_id=a.id AND s.parent_attempt=r.parent_attempt AND s.state='active'
  AND r.stage='closed' AND a.status='pending' AND a.external_id IS NOT NULL
  AND activity.changed_other_club_purchase(r.xmin,s.account_id,a.order_id)
  AND NOT EXISTS(SELECT FROM platform_migrations m WHERE m.xmin=r.xmin)
  AND NOT EXISTS(SELECT FROM commerce_payments p WHERE p.attempt_id=a.id)
  AND NOT EXISTS(SELECT FROM commerce_refunds f WHERE f.attempt_id=a.id);
