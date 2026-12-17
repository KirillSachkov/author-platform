-- No default edition. The operator must supply the reviewed documents for
-- the specific plans. Neither existing contracts nor bank facts are rewritten.
CREATE TABLE commerce_club_editions (
  edition integer PRIMARY KEY CHECK(edition>0),
  document jsonb NOT NULL,
  author_id text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((document->>'edition')::integer=edition)
);

-- A read of the catalogue alone is not evidence of display. The client
-- acknowledges the specific presentation before submitting the order.
CREATE TABLE commerce_club_presentations (
  id uuid PRIMARY KEY,
  account_id text NOT NULL,
  order_id uuid REFERENCES commerce_orders,
  edition integer NOT NULL REFERENCES commerce_club_editions,
  snapshot jsonb NOT NULL,
  basis timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  shown_at timestamptz,
  CHECK ((snapshot->>'id')::uuid=id AND (snapshot->>'edition')::integer=edition)
);
CREATE INDEX commerce_club_presentations_buyer ON commerce_club_presentations (account_id,created_at);

-- A subsequent payment is independently identified by commerce_payments.
-- A pending, failed or revoked attempt never proves payment.
CREATE TABLE commerce_club_agreements (
  presentation_id uuid PRIMARY KEY REFERENCES commerce_club_presentations,
  attempt_id uuid UNIQUE REFERENCES commerce_attempts,
  parent_attempt uuid REFERENCES commerce_club_consents,
  proposal uuid REFERENCES commerce_tariffs(offer_id),
  action text NOT NULL CHECK(action IN ('accept','pay')),
  consent jsonb,
  acted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (parent_attempt,proposal),
  CHECK ((attempt_id IS NOT NULL AND parent_attempt IS NULL AND proposal IS NULL) OR
         (attempt_id IS NULL AND parent_attempt IS NOT NULL AND proposal IS NOT NULL AND consent IS NOT NULL))
);
