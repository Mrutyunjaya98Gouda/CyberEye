#!/usr/bin/env bash
# Fills the disk of a database while results are being saved. The save must fail as a
# whole, and the same worker must be able to save again once there is space. Needs Docker.
set -euo pipefail
cd "$(dirname "$0")/.."
IMAGE="${POSTGRES_IMAGE:-postgres:17@sha256:00bac32e99d4924150fa2a55aa5ae7ef0cea493b04f9484af55219ca20152a57}"
DB="$(docker run -d --rm --tmpfs /var/lib/postgresql/data:size=110m -e POSTGRES_PASSWORD=test \
  -v "$PWD:/supabase:ro" "$IMAGE" -c min_wal_size=32MB -c max_wal_size=32MB)"
trap 'docker kill "$DB" > /dev/null' EXIT
sql() { docker exec -i "$DB" psql -h 127.0.0.1 -U postgres -qAtX -v ON_ERROR_STOP=1 "$@"; }
until sql -c "SELECT 1" > /dev/null 2>&1; do sleep 0.5; done

for file in tests/supabase_stub.sql migrations/*.sql; do sql -f "/supabase/$file" > /dev/null 2>&1; done
sql > /dev/null << 'SQL'
INSERT INTO public.domains (user_id, name, token, verified_at)
  SELECT id, 'full.test', 'x', now() FROM auth.users LIMIT 1;
INSERT INTO public.scans (user_id, target_domain) SELECT user_id, name FROM public.domains;
CREATE TABLE lease AS SELECT * FROM public.claim_next_scan(3600);
CHECKPOINT;
SQL

save() { # number of findings
  sql -c "SELECT public.complete_scan(scan_id, lease_token, (
    SELECT jsonb_agg(jsonb_build_object('name', n || '.full.test', 'status', 'active',
      'ip_addresses', '[]'::jsonb, 'technologies', '[]'::jsonb, 'wayback_urls', '[]'::jsonb,
      'risk_score', 0, 'is_anomaly', false, 'takeover_vulnerable', false, 'dns_records', '{}'::jsonb))
    FROM generate_series(1, $1) AS n), false, NULL) FROM lease"
}
state() { sql -c "SELECT (SELECT status FROM public.scans), (SELECT count(*) FROM public.subdomains)"; }

docker exec "$DB" sh -c 'dd if=/dev/zero of=/var/lib/postgresql/data/filler bs=64k 2> /dev/null; true'
if output="$(save 50000 2>&1)"; then
  echo "The save did not fail: $output" >&2
  exit 1
fi
[[ "$output" == *"No space left on device"* ]] || { echo "Another error: $output" >&2; exit 1; }
docker exec "$DB" rm /var/lib/postgresql/data/filler
# The server may have restarted to protect the data.
until sql -c "SELECT 1" > /dev/null 2>&1; do sleep 0.5; done
[[ "$(state)" == "running|0" ]] || { echo "Wrong state: $(state)" >&2; exit 1; }
[[ "$(save 100)" == t && "$(state)" == "completed|100" ]] || { echo "Wrong state: $(state)" >&2; exit 1; }
echo "Full disk: passed"
