-- An unavailable product must not block delivery to the next buyer.
ALTER TABLE commerce_purchases ADD COLUMN issue_after timestamptz NOT NULL DEFAULT '-infinity';
