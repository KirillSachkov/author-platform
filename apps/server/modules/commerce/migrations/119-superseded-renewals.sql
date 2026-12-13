-- An unsent reservation can outlive the agreed price. Keep its immutable
-- order and original date without occupying the date of the new order.
ALTER TABLE commerce_club_renewals
 DROP CONSTRAINT commerce_club_renewals_pkey,
 DROP CONSTRAINT commerce_club_renewals_attempt_id_key;
ALTER TABLE commerce_club_renewals
 ADD PRIMARY KEY(attempt_id),
 ALTER COLUMN due DROP NOT NULL,
 ADD UNIQUE(parent_attempt,due),
 ADD COLUMN superseded_due timestamptz,
 ADD CHECK ((due IS NOT NULL AND superseded_due IS NULL)
         OR (stage='closed' AND due IS NULL AND superseded_due IS NOT NULL));
