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
