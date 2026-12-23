#!/usr/bin/env bash
# Starts or stops everything that the end-to-end tests need, on this computer:
# a local Supabase, the functions in Supabase's own runtime, the web container,
# and the lab that stands in for the internet. Needs Docker, openssl, psql and "npm ci --prefix tools".
#
#   e2e/stack.sh up      starts it and writes e2e/.output/stack.env
#   e2e/stack.sh down    stops it and deletes its data
#
# WEB_IMAGE uses an image that exists already instead of building one.
set -euo pipefail
cd "$(dirname "$0")/.."
SUPABASE="${SUPABASE:-tools/node_modules/.bin/supabase}"
export SUPABASE_TELEMETRY_DISABLED=1
OUT="$PWD/e2e/.output"
RUNTIME=supabase_edge_runtime_cybereye   # the name that the local gateway expects
RUNTIME_IMAGE=supabase/edge-runtime:v1.83.0
NODE_IMAGE=node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400

down() {
  docker rm -f "$RUNTIME" cybereye_lab cybereye_web > /dev/null 2>&1 || true
  docker network rm cybereye_lab > /dev/null 2>&1 || true
  docker volume rm cybereye_packages > /dev/null 2>&1 || true
}
if [[ "${1:-}" == down ]]; then
  down
  $SUPABASE stop --no-backup
  exit
fi

mkdir -p "$OUT/certs"
down
$SUPABASE start -x studio,imgproxy,logflare,vector,realtime,storage-api,postgres-meta,edge-runtime,supavisor > /dev/null
$SUPABASE status -o env > "$OUT/stack.env" 2> /dev/null
value() { node --env-file="$OUT/stack.env" -p "process.env.$1"; }

# A certificate authority that only the runtime of this test trusts.
(
  cd "$OUT/certs"
  openssl req -x509 -newkey rsa:2048 -nodes -days 7 -keyout ca.key -out ca.crt -subj "/CN=CyberEye lab" 2> /dev/null
  openssl req -newkey rsa:2048 -nodes -keyout lab.key -out lab.csr -subj "/CN=lab" 2> /dev/null
  printf 'subjectAltName=DNS:dns.google,DNS:cloudflare-dns.com,DNS:crt.sh,DNS:web.archive.org,DNS:shop.test,DNS:*.shop.test,DNS:victim.test' > san
  openssl x509 -req -in lab.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 7 -extfile san -out lab.crt 2> /dev/null
  chmod 644 lab.key
)

# The packages of the functions are loaded now, so that the running functions
# need nothing from the internet.
for entry in supabase/functions/*/index.ts; do
  docker run --rm --network host -e HTTPS_PROXY -e DENO_CERT=/ca.crt \
    -v "${EXTRA_CA:-/etc/ssl/certs/ca-certificates.crt}:/ca.crt:ro" \
    -v cybereye_packages:/root/.cache/deno -v "$PWD/supabase/functions:/functions:ro" \
    "$RUNTIME_IMAGE" bundle --quiet --entrypoint "/functions/$(basename "$(dirname "$entry")")/index.ts" --output /tmp/unused
done

# CyberEye refuses private addresses, so the lab uses public ones that lead
# nowhere: the network is internal, and Docker lets nothing out of it.
docker network create --internal --subnet 11.77.0.0/24 cybereye_lab > /dev/null
docker run -d --name cybereye_lab -p 127.0.0.1:8099:8099 \
  -v "$PWD/e2e/lab:/lab:ro" -v "$OUT/certs:/certs:ro" "$NODE_IMAGE" node /lab/server.mjs > /dev/null
docker network connect --ip 11.77.0.10 cybereye_lab cybereye_lab
# More addresses for a domain with many servers, because a scan spares a crowded address.
docker exec --privileged cybereye_lab sh -c \
  'dev=$(ip -o addr | awk "/11.77.0.10\//{print \$2}"); for i in $(seq 100 119); do ip addr add "11.77.0.$i/24" dev "$dev"; done'

WORKER_SECRET="$(openssl rand -hex 32)"
# The code is the code that is shipped. Only the four service names lead to the lab.
docker create --name "$RUNTIME" --network supabase_network_cybereye \
  --add-host dns.google:11.77.0.10 --add-host cloudflare-dns.com:11.77.0.10 \
  --add-host crt.sh:11.77.0.10 --add-host web.archive.org:11.77.0.10 \
  -v "$PWD/supabase/functions:/functions:ro" -v "$PWD/e2e/runtime:/main:ro" \
  -v cybereye_packages:/root/.cache/deno \
  -v "$OUT/certs/ca.crt:/etc/ssl/certs/ca-certificates.crt:ro" -e DENO_TLS_CA_STORE=system \
  -e SUPABASE_URL=http://supabase_kong_cybereye:8000 \
  -e SUPABASE_ANON_KEY="$(value ANON_KEY)" -e SUPABASE_SERVICE_ROLE_KEY="$(value SERVICE_ROLE_KEY)" \
  -e WORKER_SECRET="$WORKER_SECRET" \
  "$RUNTIME_IMAGE" start -p 8081 --main-service /main > /dev/null
docker network connect cybereye_lab "$RUNTIME"
docker start "$RUNTIME" > /dev/null

psql "$(value DB_URL)" -q -v ON_ERROR_STOP=1 -v secret="$WORKER_SECRET" > /dev/null << 'SQL'
DELETE FROM vault.secrets WHERE name IN ('cybereye_worker_url', 'cybereye_worker_secret');
SELECT vault.create_secret('http://supabase_kong_cybereye:8000/functions/v1/scan-worker', 'cybereye_worker_url');
SELECT vault.create_secret(:'secret', 'cybereye_worker_secret');
SQL

if [[ -z "${WEB_IMAGE:-}" ]]; then
  WEB_IMAGE=cybereye:e2e
  docker build -q ${BUILD_ARGS:-} -t "$WEB_IMAGE" . > /dev/null
fi
docker run -d --name cybereye_web -p 127.0.0.1:8080:8080 --read-only --tmpfs /tmp \
  --tmpfs /etc/nginx/conf.d:uid=101 --cap-drop ALL \
  -e SUPABASE_URL="$(value API_URL)" -e SUPABASE_PUBLISHABLE_KEY="$(value PUBLISHABLE_KEY)" \
  "$WEB_IMAGE" > /dev/null

for url in http://127.0.0.1:8080/healthz http://127.0.0.1:54321/functions/v1/health; do
  curl -fsS -o /dev/null --retry 30 --retry-delay 1 --retry-all-errors "$url"
done
echo "Ready: http://127.0.0.1:8080"
