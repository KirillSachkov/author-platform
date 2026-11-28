ALTER TABLE commerce_receipt_documents ADD COLUMN status text CHECK(status IN ('issued','unavailable'));
UPDATE commerce_receipt_documents d SET status=r.status,
 receipt_url=coalesce(d.receipt_url,CASE WHEN d.receipt_id=r.receipt_id THEN r.receipt_url END)
 FROM commerce_receipts r WHERE (d.connection,d.external_id,d.kind)=(r.connection,r.external_id,r.kind);
ALTER TABLE commerce_receipt_documents ALTER COLUMN status SET NOT NULL;
CREATE OR REPLACE VIEW commerce_support_receipts AS
 SELECT r.connection,r.external_id,r.attempt_id,r.kind,coalesce(d.status,r.status) AS status,d.receipt_id,
 CASE WHEN d.receipt_id IS NULL THEN r.receipt_url ELSE d.receipt_url END AS receipt_url,
 coalesce(d.updated_at,r.updated_at) AS updated_at
 FROM commerce_receipts r LEFT JOIN commerce_receipt_documents d USING(connection,external_id,kind);
