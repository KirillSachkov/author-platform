ALTER TABLE commerce_support_messages DROP CONSTRAINT commerce_support_messages_kind_check;
ALTER TABLE commerce_support_messages ADD CHECK(kind IN
 ('course_sale','club_sale','renewal','link_email','group_reminder','delivery_failure','refund_failure'));
CREATE UNIQUE INDEX commerce_support_interventions ON commerce_support_messages(kind,target)
 WHERE kind IN ('delivery_failure','refund_failure');

CREATE FUNCTION commerce_owner_refund_failure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO commerce_support_messages(order_id,kind,target)
 SELECT a.order_id,'refund_failure',NEW.request_id FROM commerce_attempts a WHERE a.id=NEW.attempt_id
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER commerce_owner_refund_failure AFTER INSERT OR UPDATE OF status ON commerce_refunds
 FOR EACH ROW WHEN(NEW.status='failed') EXECUTE FUNCTION commerce_owner_refund_failure();
