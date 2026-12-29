-- The bank closed the form unpaid because its time ran out, not because a card was declined.
ALTER TABLE commerce_attempts ADD COLUMN expired boolean NOT NULL DEFAULT false;
