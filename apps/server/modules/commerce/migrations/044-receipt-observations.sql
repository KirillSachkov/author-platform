ALTER TABLE commerce_receipt_documents DROP CONSTRAINT commerce_receipt_documents_status_check;
ALTER TABLE commerce_receipt_documents ADD CHECK(status IN ('issued','unavailable','unknown'));
-- The aggregate from 042 identifies no individual outcome. A fresh notice can resolve it.
UPDATE commerce_receipt_documents d SET status='unknown'
 FROM platform_migrations m WHERE m.name='commerce/migrations/043-document-state.sql' AND d.xmin=m.xmin;

CREATE TABLE commerce_receipt_links (
 connection text NOT NULL, external_id text NOT NULL, kind text NOT NULL, receipt_url text NOT NULL,
 status text NOT NULL CHECK(status IN ('issued','unavailable','unknown')), updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(connection,external_id,kind,receipt_url),
 FOREIGN KEY(connection,external_id,kind) REFERENCES commerce_receipts
);
INSERT INTO commerce_receipt_links
 SELECT r.connection,r.external_id,r.kind,r.receipt_url,'unknown',r.updated_at FROM commerce_receipts r
 WHERE r.receipt_url IS NOT NULL AND NOT EXISTS(SELECT FROM commerce_receipt_documents d
 WHERE (r.connection,r.external_id,r.kind,r.receipt_url)=(d.connection,d.external_id,d.kind,d.receipt_url));

CREATE OR REPLACE VIEW commerce_support_receipts AS
 SELECT r.connection,r.external_id,r.attempt_id,r.kind,coalesce(d.status,r.status) AS status,d.receipt_id,
 d.receipt_url, coalesce(d.updated_at,r.updated_at) AS updated_at
 FROM commerce_receipts r LEFT JOIN (
 SELECT connection,external_id,kind,status,receipt_id,receipt_url,updated_at FROM commerce_receipt_documents
 UNION ALL SELECT connection,external_id,kind,status,NULL,receipt_url,updated_at FROM commerce_receipt_links
 ) d USING(connection,external_id,kind);
