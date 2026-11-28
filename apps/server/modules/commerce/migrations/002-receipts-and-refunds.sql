ALTER TABLE commerce_purchases ADD COLUMN revoked_at timestamptz;

CREATE TABLE commerce_refunds (
 connection text NOT NULL, external_id text NOT NULL,
 attempt_id uuid NOT NULL REFERENCES commerce_attempts,
 status text NOT NULL CHECK(status IN ('pending','confirmed','failed')),
 request_id uuid NOT NULL DEFAULT gen_random_uuid(),
 requested_at timestamptz, confirmed_at timestamptz, checked_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(connection,external_id)
);

CREATE TABLE commerce_receipts (
 connection text NOT NULL, external_id text NOT NULL,
 attempt_id uuid NOT NULL REFERENCES commerce_attempts,
 kind text NOT NULL CHECK(kind IN ('payment','refund')),
 status text NOT NULL CHECK(status IN ('pending','issued','unavailable')),
 receipt_id text, receipt_url text, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(connection,external_id,kind)
);

INSERT INTO commerce_receipts(connection,external_id,attempt_id,kind,status,updated_at)
 SELECT connection,external_id,attempt_id,'payment','pending',confirmed_at FROM commerce_payments;
