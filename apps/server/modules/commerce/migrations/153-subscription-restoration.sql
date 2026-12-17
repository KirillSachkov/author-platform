-- Only the original buyer can open a fresh form on the previously agreed
-- schedule. A past recovery order must never turn into a public checkout.
ALTER TABLE commerce_orders ADD COLUMN restore_parent uuid REFERENCES commerce_club_consents(parent_attempt);
CREATE INDEX commerce_restored_orders ON commerce_orders(restore_parent) WHERE restore_parent IS NOT NULL;
