-- The buyer asked to close the unpaid form of this attempt. Whatever the bank returns after that is a refund the platform itself asked for.
ALTER TABLE commerce_attempts ADD COLUMN close_requested_at timestamptz;
