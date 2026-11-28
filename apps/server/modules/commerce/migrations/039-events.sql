CREATE FUNCTION commerce_targets(parts jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('kind',part->>'kind','id',part->>'id') ORDER BY ord),'[]'::jsonb)
 FROM jsonb_array_elements(parts) WITH ORDINALITY AS item(part,ord);
$$;
CREATE FUNCTION journal_checkout(sale commerce_orders) RETURNS void LANGUAGE sql AS $$
 SELECT activity.append('checkout.started',sale.id::text,
   jsonb_build_object('account',sale.account_id,'order',sale.id,'offer',sale.offer_id),sale.created_at);
$$;
CREATE FUNCTION checkout_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM journal_checkout(NEW);
 RETURN NEW;
END $$;
CREATE TRIGGER checkout_event AFTER INSERT ON commerce_orders FOR EACH ROW EXECUTE FUNCTION checkout_event();

CREATE TABLE commerce_payment_refs (
 connection text NOT NULL, external_id text NOT NULL, id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(), PRIMARY KEY(connection,external_id)
);
CREATE FUNCTION journal_money(kind text, connection_name text, external_ref text, attempt uuid, confirmed timestamptz)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE sale commerce_orders; payment uuid;
BEGIN
 SELECT o.* INTO STRICT sale FROM commerce_orders o JOIN commerce_attempts a ON a.order_id=o.id WHERE a.id=attempt;
 INSERT INTO commerce_payment_refs(connection,external_id) VALUES(connection_name,external_ref) ON CONFLICT DO NOTHING;
 SELECT id INTO STRICT payment FROM commerce_payment_refs WHERE connection=connection_name AND external_id=external_ref;
 PERFORM activity.append(kind,payment::text,jsonb_build_object('account',sale.account_id,'order',sale.id,'offer',sale.offer_id,
   'payment',payment,'attempt',attempt,'amount',sale.amount,'currency',sale.currency),confirmed);
END $$;
CREATE FUNCTION commerce_money_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM journal_money(TG_ARGV[0],NEW.connection,NEW.external_id,NEW.attempt_id,NEW.confirmed_at);
 RETURN NEW;
END $$;
CREATE TRIGGER payment_event AFTER INSERT ON commerce_payments FOR EACH ROW EXECUTE FUNCTION commerce_money_event('payment.confirmed');

CREATE FUNCTION journal_purchase(purchase commerce_purchases, issued boolean, snapshot boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$
DECLARE sale commerce_orders; facts jsonb;
BEGIN
 SELECT * INTO STRICT sale FROM commerce_orders WHERE id=purchase.order_id;
 facts := jsonb_build_object('account',sale.account_id,'order',sale.id,'offer',sale.offer_id,'targets',commerce_targets(sale.parts));
 IF issued THEN
   PERFORM activity.append(CASE WHEN snapshot THEN 'access.issued_observed' ELSE 'access.issued' END,sale.id::text,facts);
 ELSE
   PERFORM activity.append('purchase.confirmed',sale.id::text,facts || jsonb_build_object('amount',sale.amount,'currency',sale.currency),purchase.paid_at);
   PERFORM activity.append('access.pending',sale.id::text,facts,purchase.paid_at);
 END IF;
END $$;
CREATE FUNCTION commerce_purchase_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM journal_purchase(NEW,TG_OP='UPDATE');
 RETURN NEW;
END $$;
CREATE TRIGGER purchase_event AFTER INSERT ON commerce_purchases FOR EACH ROW EXECUTE FUNCTION commerce_purchase_event();
CREATE TRIGGER issuance_event AFTER UPDATE OF issued ON commerce_purchases FOR EACH ROW WHEN(NEW.issued AND NOT OLD.issued) EXECUTE FUNCTION commerce_purchase_event();

SELECT journal_checkout(o) FROM commerce_orders o ORDER BY created_at,id;
SELECT journal_money('payment.confirmed',connection,external_id,attempt_id,confirmed_at) FROM commerce_payments ORDER BY confirmed_at,attempt_id;
SELECT journal_purchase(p,false) FROM commerce_purchases p ORDER BY paid_at,order_id;
SELECT journal_purchase(p,true,true) FROM commerce_purchases p WHERE issued ORDER BY paid_at,order_id;
