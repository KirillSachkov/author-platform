-- One bank customer namespace per parent attempt, never shared across mandates.
-- A null key identifies legacy attempts that can only bind via signed evidence.
ALTER TABLE commerce_attempts ADD COLUMN binding_customer uuid
  CHECK (binding_customer IS NULL OR (method='card-parent' AND connection='tbank'));
CREATE UNIQUE INDEX commerce_binding_customer ON commerce_attempts(binding_customer)
  WHERE binding_customer IS NOT NULL;
