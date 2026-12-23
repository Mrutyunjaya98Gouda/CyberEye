#!/usr/bin/env bash
# Starts a Supabase on this computer with all of CyberEye's functions, and writes
# .env.local for "npm run dev". Needs Docker and "npm ci --prefix tools".
# Stop it with: npx --prefix tools supabase stop
set -euo pipefail
cd "$(dirname "$0")/.."
SUPABASE="${SUPABASE:-tools/node_modules/.bin/supabase}"
export SUPABASE_TELEMETRY_DISABLED=1

SECRETS=supabase/functions/.env
if [[ ! -f "$SECRETS" ]]; then
  (umask 077 && echo "WORKER_SECRET=$(openssl rand -hex 32)" > "$SECRETS")
fi
"$SUPABASE" start -x studio,imgproxy,logflare,vector,realtime,storage-api,postgres-meta,supavisor > /dev/null
status="$("$SUPABASE" status -o json 2> /dev/null)"
value() { node -p "JSON.parse(process.argv[1]).$1" "$status"; }

cat > .env.local << EOF
VITE_SUPABASE_URL=$(value API_URL)
VITE_SUPABASE_PUBLISHABLE_KEY=$(value PUBLISHABLE_KEY)
EOF

# Lets the scheduler in the database wake the worker.
secret="$(sed -n 's/^WORKER_SECRET=//p' "$SECRETS")"
docker exec -i supabase_db_cybereye psql -U postgres -q -v ON_ERROR_STOP=1 -v secret="$secret" > /dev/null << 'SQL'
DELETE FROM vault.secrets WHERE name IN ('cybereye_worker_url', 'cybereye_worker_secret');
SELECT vault.create_secret('http://supabase_kong_cybereye:8000/functions/v1/scan-worker', 'cybereye_worker_url');
SELECT vault.create_secret(:'secret', 'cybereye_worker_secret');
SQL

echo "Ready. Start the website with: npm run dev"
echo "Mail that CyberEye sends arrives at $(value MAILPIT_URL)"
