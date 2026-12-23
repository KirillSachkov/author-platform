-- The state of an order is computed from its attempts and payments.
CREATE INDEX commerce_attempts_by_order ON commerce_attempts(order_id,created_at DESC);
CREATE INDEX commerce_payments_by_attempt ON commerce_payments(attempt_id);
