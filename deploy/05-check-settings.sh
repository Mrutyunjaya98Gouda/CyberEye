#!/bin/sh
# Stops the container if a setting is missing or could break out of the nginx configuration.
set -eu
if ! printf '%s' "${SUPABASE_URL:-}" | grep -Eqx 'https?://[A-Za-z0-9.-]+(:[0-9]+)?'; then
  echo "Set SUPABASE_URL to the address of the project, such as https://abc.supabase.co, without a path." >&2
  exit 1
fi
if ! printf '%s' "${SUPABASE_PUBLISHABLE_KEY:-}" | grep -Eqx '[A-Za-z0-9._-]+'; then
  echo "Set SUPABASE_PUBLISHABLE_KEY to the public key of the project." >&2
  exit 1
fi
case "$SUPABASE_PUBLISHABLE_KEY" in
  sb_secret_*) echo "This is the secret key. Every visitor could read it. Use the publishable key." >&2; exit 1 ;;
esac
