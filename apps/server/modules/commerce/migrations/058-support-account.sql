ALTER TABLE commerce_support_messages ADD COLUMN account_id text;
ALTER TABLE commerce_support_messages ALTER COLUMN order_id DROP NOT NULL;
ALTER TABLE commerce_support_messages ADD CHECK(
 order_id IS NOT NULL OR (account_id IS NOT NULL AND kind IN ('link_email','group_reminder','delivery_failure'))
);
CREATE INDEX commerce_support_messages_account ON commerce_support_messages(account_id,created_at)
 WHERE account_id IS NOT NULL;
