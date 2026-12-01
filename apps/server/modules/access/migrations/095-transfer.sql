ALTER TABLE access_purchase_rights ADD COLUMN migration_title text;
CREATE INDEX access_transferred_account ON access_purchase_rights(account_id)
 WHERE migration_title IS NOT NULL;
