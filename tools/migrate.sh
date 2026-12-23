#!/bin/sh
set -eu
# psql executes each migration and its ledger entry in one transaction.
for file in /source/apps/server/modules/*/migrations/*.sql; do
  name=${file#/source/apps/server/modules/}
  psql -X --set=VERBOSITY=verbose --set=ON_ERROR_STOP=1 --set=name="$name" --set=file="$file" <<'SQL'
BEGIN;
SELECT pg_advisory_xact_lock(270023);
CREATE TABLE IF NOT EXISTS platform_migrations (name text PRIMARY KEY);
SELECT NOT EXISTS (SELECT FROM platform_migrations WHERE name = :'name') AS pending \gset
\if :pending
\i :file
INSERT INTO platform_migrations VALUES (:'name');
\endif
COMMIT;
SQL
done
# The application signs in as platform_app: it changes rows, and nothing else. The owner of the
# tables stays a superuser for migrations and copies. APP_PASSWORD creates the role. Without it
# an installation that has no such role keeps working as before.
[ -n "${APP_PASSWORD:-}" ] || unset APP_PASSWORD
psql -X --set=ON_ERROR_STOP=1 <<'SQL'
\getenv password APP_PASSWORD
BEGIN;
SELECT pg_advisory_xact_lock(270023);
\if :{?password}
-- A refused statement would otherwise put the password into the server log.
SET LOCAL log_min_error_statement = panic;
SELECT NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'platform_app') AS absent \gset
\if :absent
CREATE ROLE platform_app LOGIN;
\endif
ALTER ROLE platform_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'password';
\endif
SELECT EXISTS (SELECT FROM pg_roles WHERE rolname = 'platform_app') AS present \gset
\if :present
SELECT format('GRANT USAGE ON SCHEMA %1$I TO platform_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %1$I TO platform_app;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA %1$I TO platform_app;', nspname)
  FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' \gexec
REVOKE INSERT, UPDATE, DELETE ON platform_migrations FROM platform_app;
\endif
COMMIT;
SQL
