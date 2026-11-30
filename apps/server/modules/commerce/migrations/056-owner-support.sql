CREATE TABLE commerce_manual_bases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_key uuid NOT NULL UNIQUE,
 account_id text NOT NULL, offer_id uuid NOT NULL, title text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz
);
CREATE TABLE commerce_owner_preferences (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), sales boolean NOT NULL, renewals boolean NOT NULL
);
INSERT INTO commerce_owner_preferences(sales,renewals) VALUES (true,true);
CREATE TABLE commerce_support_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES commerce_orders,
 kind text NOT NULL CHECK(kind IN ('course_sale','club_sale','renewal','link_email','group_reminder')),
 target uuid, state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','delivered','rejected','unknown','skipped')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX commerce_one_owner_purchase_notice ON commerce_support_messages(order_id)
 WHERE kind IN ('course_sale','club_sale','renewal');
CREATE INDEX commerce_support_pending ON commerce_support_messages(created_at) WHERE state='pending';
CREATE FUNCTION commerce_owner_purchase_notice() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sale commerce_orders; notice text; enabled boolean;
BEGIN
 SELECT * INTO STRICT sale FROM commerce_orders WHERE id=NEW.order_id;
 IF sale.parts @> '[{"kind":"club"}]' THEN
   IF EXISTS(SELECT FROM commerce_club_renewals r JOIN commerce_attempts a ON a.id=r.attempt_id WHERE a.order_id=sale.id)
     OR EXISTS(SELECT FROM commerce_purchases p JOIN commerce_orders o ON o.id=p.order_id
       WHERE o.account_id=sale.account_id AND p.order_id<>sale.id AND o.parts @> '[{"kind":"club"}]') THEN notice:='renewal';
   ELSE notice:='club_sale'; END IF;
 ELSE notice:='course_sale'; END IF;
 SELECT CASE WHEN notice='renewal' THEN renewals ELSE sales END INTO enabled FROM commerce_owner_preferences;
 IF enabled THEN INSERT INTO commerce_support_messages(order_id,kind) VALUES(sale.id,notice); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER commerce_owner_purchase_notice AFTER INSERT ON commerce_purchases
 FOR EACH ROW EXECUTE FUNCTION commerce_owner_purchase_notice();
