-- The contract holds the list of terms on sale. The table only keeps a real one: a gift has no
-- months and lasts for its days.
ALTER TABLE access_club_periods
 DROP CONSTRAINT access_club_periods_check,
 ADD CONSTRAINT access_club_periods_term CHECK (months>0 OR (months=0 AND gift_days>0));
