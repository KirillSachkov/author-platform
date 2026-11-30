-- Suppression occurs before transport. Preserve that attempt and allow another
-- when the learner selects the reminder again within its delivery window.
ALTER TABLE funnels.delivery
  DROP CONSTRAINT delivery_event_id_event_notice_recipient_account_key;

CREATE UNIQUE INDEX live_notice_delivery ON funnels.delivery(event_id,event_notice,recipient_account)
  WHERE event_id IS NOT NULL AND (event_notice <> 'reminder' OR state <> 'suppressed');
