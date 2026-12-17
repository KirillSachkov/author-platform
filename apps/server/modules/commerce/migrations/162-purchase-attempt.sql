-- The first confirmation to create a purchase owns its agreement. Concurrent
-- transactions may commit in a different order than their start timestamps.
-- Legacy purchases have no recorded agreement and must stay unassigned.
ALTER TABLE commerce_purchases
    ADD COLUMN paid_attempt uuid REFERENCES commerce_attempts(id);
