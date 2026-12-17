-- Agreement events use the actual instant. The disposable testing profile
-- moves those events together with its own calendar of purchases.
CREATE FUNCTION commerce_agreement_now() RETURNS timestamptz
LANGUAGE sql VOLATILE AS $$ SELECT clock_timestamp() $$;

ALTER TABLE commerce_club_presentations ALTER COLUMN created_at SET DEFAULT commerce_agreement_now();
ALTER TABLE commerce_club_agreements ALTER COLUMN acted_at SET DEFAULT commerce_agreement_now();
