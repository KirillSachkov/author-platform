-- Intermediate releases could finalize a signed refusal before looking for
-- other payments on the bank order. Preserve its identity for the normal queue.
UPDATE commerce_attempts SET recheck_order=true, checked_at='epoch'
WHERE connection='tbank' AND status='failed' AND NOT recheck_order
  AND (external_id IS NOT NULL OR cardinality(discovered)>0);
