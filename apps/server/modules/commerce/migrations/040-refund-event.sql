CREATE TRIGGER refund_event AFTER INSERT ON commerce_refunds FOR EACH ROW WHEN(NEW.status='confirmed')
 EXECUTE FUNCTION commerce_money_event('refund.confirmed');
CREATE TRIGGER confirmed_refund_event AFTER UPDATE OF status ON commerce_refunds FOR EACH ROW
 WHEN(NEW.status='confirmed' AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION commerce_money_event('refund.confirmed');
CREATE FUNCTION commerce_access_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sale commerce_orders;
BEGIN
 SELECT * INTO STRICT sale FROM commerce_orders WHERE id=NEW.order_id;
 PERFORM activity.append(CASE WHEN NEW.revoked_at IS NOT NULL THEN 'access.revoked' WHEN NEW.issued THEN 'access.restored' ELSE 'access.pending' END,
    gen_random_uuid()::text,jsonb_build_object('order',sale.id,'account',sale.account_id,'offer',sale.offer_id,'targets',commerce_targets(sale.parts)));
 RETURN NEW;
END $$;
CREATE TRIGGER purchase_access_change AFTER UPDATE OF revoked_at ON commerce_purchases FOR EACH ROW
 WHEN ((NEW.revoked_at IS NULL) <> (OLD.revoked_at IS NULL)) EXECUTE FUNCTION commerce_access_change();
SELECT activity.append('access.revoked',o.id::text,jsonb_build_object('order',o.id,'account',o.account_id,'offer',o.offer_id,'targets',commerce_targets(o.parts)),p.revoked_at)
 FROM commerce_orders o JOIN commerce_purchases p ON p.order_id=o.id WHERE p.revoked_at IS NOT NULL ORDER BY p.revoked_at,o.id;
SELECT journal_money('refund.confirmed',connection,external_id,attempt_id,confirmed_at) FROM commerce_refunds WHERE status='confirmed' ORDER BY confirmed_at,attempt_id;
