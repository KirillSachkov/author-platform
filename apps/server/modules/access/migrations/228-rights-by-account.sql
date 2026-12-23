-- Rights are read by account several times on every page of a signed-in reader.
CREATE INDEX access_rights_by_account ON access_purchase_rights(account_id,kind);
