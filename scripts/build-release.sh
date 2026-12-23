#!/usr/bin/env bash
# Builds the files of a release into release/: the website, the server part, a list of
# all packages (SBOM) and checksums. The same commit always gives the same bytes.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION="$(node -p 'require("./package.json").version')"
if [[ "${GITHUB_REF_TYPE:-}" == tag && "$GITHUB_REF_NAME" != "v$VERSION" ]]; then
  echo "The tag $GITHUB_REF_NAME does not match version $VERSION in package.json." >&2
  exit 1
fi
if ! grep -q "VERSION = \"$VERSION\"" supabase/functions/health/*.ts; then
  echo "The health function reports another version than package.json." >&2
  exit 1
fi
npm ci --ignore-scripts --no-audit --no-fund
npm run build
rm -rf release
mkdir release
pack() { # archive, folder, contents...
  local archive="$1" folder="$2"
  shift 2
  tar --sort=name --mtime="@$(git log -1 --format=%ct)" --owner=0 --group=0 --numeric-owner --mode=go+rX,go-w \
    -C "$folder" -cf - "$@" | gzip -n > "release/$archive"
}
# The archive has its own Dockerfile: the second half of ours, with the files already built.
site="$(mktemp -d)"
trap 'rm -rf "$site"' EXIT
cp -r dist deploy docker-compose.yml .env.example LICENSE "$site"
sed -n '/^# Runs as/,$p' Dockerfile | sed 's#^COPY --from=builder /app/dist#COPY dist#' > "$site/Dockerfile"
pack "cybereye-site-$VERSION.tar.gz" "$site" .
git archive --format=tar --prefix="cybereye-server-$VERSION/" HEAD supabase docs LICENSE README.md CHANGELOG.md |
  gzip -n > "release/cybereye-server-$VERSION.tar.gz"
# npm adds the time and a random number, which would make every build different.
npm sbom --omit=dev --sbom-format=cyclonedx |
  node -e 'const b = JSON.parse(require("fs").readFileSync(0)); delete b.serialNumber; delete b.metadata.timestamp;
    console.log(JSON.stringify(b, null, 1))' > "release/cybereye-site-$VERSION.cdx.json"
cp supabase/functions/deno.lock "release/cybereye-server-$VERSION.deno.lock"
(cd release && sha256sum -- * > SHA256SUMS && cat SHA256SUMS)
