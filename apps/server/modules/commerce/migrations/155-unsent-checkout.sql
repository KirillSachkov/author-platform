-- Keep a proven absence of Init distinct from the customer's cancellation.
ALTER TABLE commerce_club_consents ADD COLUMN checkout_aborted boolean NOT NULL DEFAULT false;
