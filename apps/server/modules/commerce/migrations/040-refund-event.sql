CREATE TRIGGER refund_event AFTER INSERT ON commerce_refunds FOR EACH ROW WHEN(NEW.status='confirmed')
 EXECUTE FUNCTION commerce_money_event('refund.confirmed');
CREATE TRIGGER confirmed_refund_event AFTER UPDATE OF status ON commerce_refunds FOR EACH ROW
 WHEN(NEW.status='confirmed' AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION commerce_money_event('refund.confirmed');
SELECT journal_money('refund.confirmed',connection,external_id,attempt_id,confirmed_at) FROM commerce_refunds WHERE status='confirmed' ORDER BY confirmed_at,attempt_id;
