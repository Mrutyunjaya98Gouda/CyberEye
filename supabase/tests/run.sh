#!/usr/bin/env bash
# Applies every migration to an empty database and checks the access rules.
# Uses the server that the PG* variables point to. Drops and recreates cybereye_test.
set -euo pipefail
cd "$(dirname "$0")/.."
psql -q -d postgres -c 'DROP DATABASE IF EXISTS cybereye_test' -c 'CREATE DATABASE cybereye_test'
for role in anon authenticated service_role; do psql -q -d postgres -c "DROP ROLE IF EXISTS $role"; done
run() { psql -q -X -v ON_ERROR_STOP=1 -d cybereye_test -f "$1"; }
run tests/supabase_stub.sql
for migration in migrations/*.sql; do
  if [[ -n "${STOP_BEFORE:-}" && "$migration" == *"$STOP_BEFORE"* ]]; then break; fi
  run "$migration"
done
run tests/access_rules.sql > /dev/null
echo "Access rules: all checks passed"
