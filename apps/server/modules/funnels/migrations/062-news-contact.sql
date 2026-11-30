ALTER TABLE funnels.delivery
  DROP CONSTRAINT delivery_check,
  ADD CONSTRAINT news_account_requires_announcement CHECK (recipient_account IS NULL OR announcement_id IS NOT NULL),
  ADD UNIQUE (announcement_id, bot, contact_id);
