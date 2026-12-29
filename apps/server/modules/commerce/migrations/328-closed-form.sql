-- The form was closed before any payment, so the order was neither declined nor left until its time ran out.
ALTER TABLE commerce_attempts ADD COLUMN closed boolean NOT NULL DEFAULT false;
