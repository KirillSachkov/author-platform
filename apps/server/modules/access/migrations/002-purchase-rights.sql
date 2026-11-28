CREATE TABLE access_purchase_rights (
 purchase_id uuid NOT NULL, account_id text NOT NULL, kind text NOT NULL,
 target_id uuid NOT NULL, expires_at timestamptz, PRIMARY KEY(purchase_id,kind,target_id)
);
