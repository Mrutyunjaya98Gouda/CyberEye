# Takeover benchmark

Compares CyberEye with nuclei and baddns. The results and what they do not show are in [docs/COMPARISON.md](../docs/COMPARISON.md).

`cases.py` reads the rules of the other two tools and makes one name for each: the alias leads to the service, and the page holds the texts that the rule looks for. Rules that need more than an alias are left out and listed. The other cases are at the end of that file. `lab.mjs` answers for all of them, inside a Docker network without a way out.

You need Docker, `openssl`, `npm ci --prefix tools`, Go, and Python 3.13. Then:

```bash
CGO_ENABLED=0 go install github.com/projectdiscovery/nuclei/v3/cmd/nuclei@v3.11.1
python3.13 -m pip install --target /tmp/baddns baddns==2.5.0
curl -fL -o /tmp/templates.zip https://proxy.golang.org/github.com/projectdiscovery/nuclei-templates/@v/v10.5.0+incompatible.zip
unzip -q /tmp/templates.zip -d /tmp/templates

DENO="$PWD/tools/node_modules/deno/deno" NUCLEI="$(go env GOPATH)/bin/nuclei" BADDNS=/tmp/baddns PYTHON=python3.13 \
TEMPLATES="/tmp/templates/github.com/projectdiscovery/nuclei-templates@v10.5.0+incompatible" \
  benchmark/run.sh
```

It takes about a minute. The load test of the queue is separate: `npx playwright test load` with the stack of the end-to-end tests.
