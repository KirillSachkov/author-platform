ALTER TABLE access_purchase_rights ADD COLUMN migration_title text, ADD COLUMN cohort_cutover timestamptz;
CREATE INDEX access_transferred_account ON access_purchase_rights(account_id)
 WHERE kind='club' AND cohort_cutover IS NOT NULL;
ALTER TABLE access_club_periods ADD COLUMN included_until timestamptz;

-- Read once per entitlement query, including the final check under the admission lock.
CREATE FUNCTION access_term_now() RETURNS timestamptz
LANGUAGE sql VOLATILE AS $$ SELECT clock_timestamp() $$;
