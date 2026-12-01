-- Operators associate an approved edition with a specific offer. Existing offers
-- and purchases deliberately start with no associated terms or acceptance.
CREATE TABLE commerce_offer_editions (
 offer_id uuid NOT NULL REFERENCES commerce_offers, edition integer NOT NULL CHECK (edition > 0),
 terms jsonb NOT NULL, PRIMARY KEY (offer_id, edition)
);

CREATE TABLE commerce_purchase_acceptances (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES commerce_orders,
 token text NOT NULL, snapshot jsonb NOT NULL, accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 action text NOT NULL DEFAULT 'checkout-checkbox', UNIQUE (order_id, token), UNIQUE (order_id,id)
);
ALTER TABLE commerce_attempts ADD COLUMN acceptance_id uuid,
 ADD FOREIGN KEY (order_id,acceptance_id) REFERENCES commerce_purchase_acceptances(order_id,id);
