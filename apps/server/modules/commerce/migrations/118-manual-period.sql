CREATE TABLE commerce_grant_batches (
 request_key uuid PRIMARY KEY, digest text NOT NULL, actor text NOT NULL,
 reason text NOT NULL, issued jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE commerce_manual_bases ADD COLUMN batch uuid REFERENCES commerce_grant_batches DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE commerce_grant_batches ADD COLUMN starts_at timestamptz NOT NULL;
ALTER TABLE commerce_manual_bases ADD COLUMN revoked_by text;
CREATE INDEX commerce_manual_account ON commerce_manual_bases(account_id);
CREATE INDEX commerce_grant_recipient ON commerce_grant_batches USING gin(issued jsonb_path_ops);
