ALTER TABLE access_club_periods DROP CONSTRAINT access_club_periods_months_check,
 ADD CHECK (months IN (1,6,12));
