#!/usr/bin/env bash
# Compares the takeover checks of CyberEye with nuclei and baddns. See README.md.
#
#   NUCLEI=path/to/nuclei TEMPLATES=path/to/nuclei-templates BADDNS=path/to/site-packages \
#     benchmark/run.sh
#
# Everything runs in a Docker network without a way out, so no tool can reach the internet.
# Needs Docker, openssl, Deno, and Python 3 with PyYAML.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${NUCLEI:?}" "${TEMPLATES:?}" "${BADDNS:?}"
OUT="$PWD/benchmark/.output"
PYTHON_IMAGE="${PYTHON_IMAGE:-python:3.13-slim}"   # the version that BADDNS was installed with
NODE_IMAGE=node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
LAB=11.77.0.10

cleanup() {
  docker rm -f cybereye_bench > /dev/null 2>&1 || true
  docker network rm cybereye_bench cybereye_bench_pages > /dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup
rm -rf "$OUT"
mkdir -p "$OUT"
PYTHONPATH="$BADDNS" "${PYTHON:-python3}" benchmark/cases.py "$TEMPLATES" "$BADDNS/baddns/signatures" "$OUT/cases.json" | tee "$OUT/cases.log"
node -p 'JSON.parse(require("fs").readFileSync(0)).cases.map((c) => c.name).join("\n")' < "$OUT/cases.json" > "$OUT/targets.txt"
echo "$LAB" > "$OUT/resolvers.txt"
echo "nameserver $LAB" > "$OUT/resolv.conf"
(
  cd "$OUT"
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -keyout ca.key -out ca.crt -subj "/CN=benchmark" 2> /dev/null
  openssl req -newkey rsa:2048 -nodes -keyout lab.key -out lab.csr -subj "/CN=lab" 2> /dev/null
  printf 'subjectAltName=DNS:dns.google,DNS:cloudflare-dns.com,DNS:crt.sh,DNS:web.archive.org,DNS:*.bench.test' > san
  openssl x509 -req -in lab.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 2 -extfile san -out lab.crt 2> /dev/null
  chmod 644 lab.key
)
(cd supabase/functions && deno bundle --quiet --platform deno -o "$OUT/cybereye.js" ../../benchmark/cybereye.ts)

docker network create --internal --subnet 11.77.0.0/24 cybereye_bench > /dev/null
# The second one holds the address that GitHub Pages uses for domains without an alias.
docker network create --internal --subnet 185.199.108.0/24 cybereye_bench_pages > /dev/null
docker run -d --name cybereye_bench --network cybereye_bench --ip "$LAB" \
  -v "$PWD/benchmark/lab.mjs:/lab.mjs:ro" -v "$OUT:/data:ro" "$NODE_IMAGE" node /lab.mjs > /dev/null
docker network connect --ip 185.199.108.153 cybereye_bench_pages cybereye_bench

tool() { # name, then arguments for docker run
  local name="$1" start
  shift
  start=$(date +%s.%N)
  docker run --rm --network cybereye_bench --network cybereye_bench_pages -v "$OUT/resolv.conf:/etc/resolv.conf:ro" -v "$OUT:/data" "$@" \
    > "$OUT/$name.txt" 2> "$OUT/$name.log" || echo "$name ended with an error, see $OUT/$name.log"
  echo "$start $(date +%s.%N)" > "$OUT/$name.time"
  docker exec cybereye_bench wget -qO- http://127.0.0.1/lab-requests > "$OUT/$name.requests"
}

tool cybereye --add-host "dns.google:$LAB" --add-host "cloudflare-dns.com:$LAB" --add-host "crt.sh:$LAB" \
  --add-host "web.archive.org:$LAB" -e DENO_CERT=/data/ca.crt -v "${DENO:-$(command -v deno)}:/deno:ro" \
  "$PYTHON_IMAGE" /deno run --allow-net --allow-env /data/cybereye.js
tool nuclei -v "$NUCLEI:/nuclei:ro" -v "$TEMPLATES:/templates:ro" "$PYTHON_IMAGE" /nuclei \
  -l /data/targets.txt -t /templates/http/takeovers -t /templates/dns/azure-takeover-detection.yaml \
  -t /templates/dns/elasticbeanstalk-takeover.yaml -exclude-id godaddy-parked-domain \
  -r /data/resolvers.txt -disable-update-check -no-interactsh -jsonl -silent
tool baddns -v "$BADDNS:/packages:ro" -e PYTHONPATH=/packages "$PYTHON_IMAGE" \
  sh -c "xargs -P 8 -I{} timeout 60 python -m baddns.cli -s -m CNAME -n $LAB {} < /data/targets.txt"

node benchmark/score.mjs "$OUT"
