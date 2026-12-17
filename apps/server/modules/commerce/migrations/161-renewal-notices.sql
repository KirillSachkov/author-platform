-- Persist one attempt for this schedule before contacting either provider.
CREATE TABLE commerce_renewal_notices (
 id uuid PRIMARY KEY,
 parent_attempt uuid NOT NULL REFERENCES commerce_club_consents,
 due timestamptz NOT NULL,
 amount integer NOT NULL CHECK(amount>0),
 channel text NOT NULL CHECK(channel IN ('telegram','email','cabinet')),
 message text NOT NULL,
 outcome text NOT NULL DEFAULT 'unknown' CHECK(outcome IN ('delivered','unknown','rejected')),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(parent_attempt,due,amount)
);
CREATE INDEX commerce_upcoming_charge ON commerce_club_consents(next_due) WHERE state='active';
