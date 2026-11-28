CREATE TABLE commerce_receipt_documents (
 connection text NOT NULL, external_id text NOT NULL, kind text NOT NULL,
 receipt_id text NOT NULL, receipt_url text, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(connection,external_id,kind,receipt_id),
 FOREIGN KEY(connection,external_id,kind) REFERENCES commerce_receipts
);
INSERT INTO commerce_receipt_documents SELECT connection,external_id,kind,receipt_id,receipt_url,updated_at
 FROM commerce_receipts WHERE receipt_id IS NOT NULL;
CREATE VIEW commerce_support_receipts AS
 SELECT r.connection,r.external_id,r.attempt_id,r.kind,r.status,d.receipt_id,
 CASE WHEN d.receipt_id IS NULL THEN r.receipt_url ELSE d.receipt_url END AS receipt_url,
 coalesce(d.updated_at,r.updated_at) AS updated_at
 FROM commerce_receipts r LEFT JOIN commerce_receipt_documents d USING(connection,external_id,kind);
