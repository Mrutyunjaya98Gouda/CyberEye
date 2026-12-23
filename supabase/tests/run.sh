#!/usr/bin/env bash
# Checks the access rules and the queue, an upgrade with existing data, the way back
# to the version before, and a backup that is restored. Uses the server that the PG* variables point to.
# Drops and recreates cybereye_test, cybereye_restored and cybereye_before.
set -euo pipefail
cd "$(dirname "$0")/.."
psql -q -d postgres -c 'DROP DATABASE IF EXISTS cybereye_test' -c 'DROP DATABASE IF EXISTS cybereye_restored' \
  -c 'DROP DATABASE IF EXISTS cybereye_before' -c 'CREATE DATABASE cybereye_before' \
  -c 'CREATE DATABASE cybereye_test' -c 'CREATE DATABASE cybereye_restored'
for role in anon authenticated service_role; do psql -q -d postgres -c "DROP ROLE IF EXISTS $role"; done
run() { psql -q -X -v ON_ERROR_STOP=1 -d "$1" -f "$2" > /dev/null; }

run cybereye_test tests/supabase_stub.sql
for migration in migrations/*.sql; do
  if [[ "$migration" == *20261223120000* ]]; then
    run cybereye_test tests/upgrade_before.sql
    pg_dump -d cybereye_test > "${TMPDIR:-/tmp}/cybereye_before.sql"
  fi
  run cybereye_test "$migration"
done
pg_dump -d cybereye_test > "${TMPDIR:-/tmp}/cybereye_backup.sql"
run cybereye_test tests/upgrade_after.sql
echo "Upgrade with existing data: passed"
run cybereye_test tests/access_rules.sql
echo "Access rules and queue: passed"

# The backup must bring back the data and every rule.
run cybereye_restored "${TMPDIR:-/tmp}/cybereye_backup.sql"
run cybereye_restored tests/upgrade_after.sql
run cybereye_restored tests/access_rules.sql
echo "Backup and restore: passed"

# Going back means restoring the backup from before the upgrade.
run cybereye_before "${TMPDIR:-/tmp}/cybereye_before.sql"
old="$(psql -d cybereye_before -qAtX -c "SELECT (SELECT count(*) FROM public.scans),
  (SELECT count(*) FROM public.subdomains), to_regproc('public.claim_scan') IS NOT NULL")"
[[ "$old" == "2|1|t" ]] || { echo "Wrong state after going back: $old" >&2; exit 1; }
echo "Rollback: passed"
