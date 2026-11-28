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

CREATE FUNCTION journal_money(kind text, connection_name text, external_ref text, attempt uuid, confirmed timestamptz)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE sale commerce_orders; payment text;
BEGIN
 SELECT o.* INTO STRICT sale FROM commerce_orders o JOIN commerce_attempts a ON a.order_id=o.id WHERE a.id=attempt;
 payment := encode(sha256(convert_to(jsonb_build_array(connection_name,external_ref)::text,'UTF8')),'hex');
 PERFORM activity.append(kind,payment,jsonb_build_object('account',sale.account_id,'order',sale.id,'offer',sale.offer_id,
   'payment',payment,'attempt',attempt,'amount',sale.amount,'currency',sale.currency),confirmed);
END $$;
CREATE FUNCTION commerce_money_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM journal_money(TG_ARGV[0],NEW.connection,NEW.external_id,NEW.attempt_id,NEW.confirmed_at);
 RETURN NEW;
END $$;
CREATE TRIGGER payment_event AFTER INSERT ON commerce_payments FOR EACH ROW EXECUTE FUNCTION commerce_money_event('payment.confirmed');

CREATE FUNCTION journal_purchase(purchase commerce_purchases, issued boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE sale commerce_orders; facts jsonb;
BEGIN
 SELECT * INTO STRICT sale FROM commerce_orders WHERE id=purchase.order_id;
 facts := jsonb_build_object('account',sale.account_id,'order',sale.id,'offer',sale.offer_id);
 IF issued THEN
   PERFORM activity.append('access.issued',sale.id::text,facts);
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
SELECT journal_purchase(p,true) FROM commerce_purchases p WHERE issued ORDER BY paid_at,order_id;
