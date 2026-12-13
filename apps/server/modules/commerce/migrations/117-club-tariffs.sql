-- Keep offers immutable for orders and already agreed renewals.
CREATE TABLE commerce_retired_tariffs (
 offer_id uuid PRIMARY KEY REFERENCES commerce_offers
);
CREATE TABLE commerce_tariffs (
 offer_id uuid PRIMARY KEY REFERENCES commerce_offers,
 command jsonb NOT NULL,
 author_id text NOT NULL,
 published_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE commerce_club_consents
 DROP CONSTRAINT commerce_club_consents_mode_check,
 ADD CHECK(mode IN ('monthly-card','recurring-card')),
 ADD COLUMN months integer NOT NULL DEFAULT 1 CHECK(months IN (1,6,12)),
 ADD COLUMN regular_amount integer CHECK(regular_amount>0),
 ADD COLUMN discounted_remaining integer CHECK(discounted_remaining>=0);

ALTER TABLE commerce_club_consents ADD COLUMN current_tariff uuid REFERENCES commerce_tariffs;
CREATE TABLE commerce_tariff_notices (
 parent_attempt uuid NOT NULL REFERENCES commerce_club_consents,
 offer_id uuid NOT NULL REFERENCES commerce_tariffs,
 notified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 accepted_at timestamptz,
 agreed_due timestamptz,
 PRIMARY KEY(parent_attempt,offer_id)
);
