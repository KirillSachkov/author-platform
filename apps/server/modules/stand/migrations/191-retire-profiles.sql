-- Verification profiles and year-cycle trials no longer use separate
-- databases. Roles switch inside the stand database.
DROP TABLE stand.profile_space;
DROP TABLE stand.trial_run;
