-- A membership and its selection share a single observation time. For a bot
-- admission this query starts after the account lock has been acquired.
CREATE OR REPLACE FUNCTION access_term_now() RETURNS timestamptz
LANGUAGE sql STABLE AS $$ SELECT statement_timestamp() $$;
