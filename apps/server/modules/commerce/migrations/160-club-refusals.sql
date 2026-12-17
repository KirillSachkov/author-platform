ALTER TABLE commerce_club_consents ADD COLUMN card_key text CHECK (card_key ~ '^[0-9a-f]{64}$');
ALTER TABLE commerce_club_consents ADD COLUMN last_four text CHECK (last_four ~ '^[0-9]{4}$');
CREATE TABLE commerce_card_refusals (
  parent_attempt uuid PRIMARY KEY REFERENCES commerce_club_consents,
  refused_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  source text NOT NULL CHECK (source IN ('cabinet','email')),
  author_id text,
  CHECK ((source='email')=(author_id IS NOT NULL))
);

-- A refusal may precede the signed bank notice. Follow its original consent
-- when the binding arrives, including re-use of a card on another mandate.
-- If either card cannot be identified, do not infer a different card from a
-- different RebillId on the same account. A one-time payment stays possible.
-- During a merge evaluate the same policy for the prospective owner
-- before either account or any of its stored mandates is moved.
CREATE FUNCTION commerce_refused_at(candidate commerce_club_consents, other_account text DEFAULT NULL)
RETURNS timestamptz LANGUAGE sql STABLE AS $$
 SELECT min(r.refused_at) FROM commerce_card_refusals r
 JOIN commerce_club_consents previous USING(parent_attempt)
 WHERE previous.parent_attempt=candidate.parent_attempt OR
   (previous.terminal=candidate.terminal AND (
     previous.rebill_id=candidate.rebill_id OR previous.card_key=candidate.card_key OR
     ((previous.account_id=candidate.account_id OR previous.account_id=other_account)
        AND (previous.card_key IS NULL OR candidate.card_key IS NULL)
        AND candidate.rebill_id IS NOT NULL)))
$$;

CREATE TABLE commerce_refund_requests (
  number integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL UNIQUE REFERENCES commerce_purchases(order_id),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
