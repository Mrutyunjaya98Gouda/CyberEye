#!/bin/sh
# Stops the container if a setting is missing or could break out of the nginx configuration.
set -eu
# "grep" looks at each line alone, so one good line would let any other line through.
matches() { # value, pattern
  [ "$(printf '%s' "$1" | wc -l)" -eq 0 ] && printf '%s' "$1" | grep -Eqx "$2"
}
if ! matches "${SUPABASE_URL:-}" 'https?://[A-Za-z0-9.-]+(:[0-9]+)?'; then
  echo "Set SUPABASE_URL to the address of the project, such as https://abc.supabase.co, without a path." >&2
  exit 1
fi
if ! matches "${SUPABASE_PUBLISHABLE_KEY:-}" '[A-Za-z0-9._-]+'; then
  echo "Set SUPABASE_PUBLISHABLE_KEY to the public key of the project." >&2
  exit 1
fi
# An older key is a signed token (JWT) that names its role.
payload="$(printf '%s' "$SUPABASE_PUBLISHABLE_KEY" | cut -s -d. -f2 | tr '_-' '/+')"
while [ $((${#payload} % 4)) -ne 0 ]; do payload="$payload="; done
claims="$(printf '%s' "$payload" | base64 -d 2> /dev/null || true)"
case "$SUPABASE_PUBLISHABLE_KEY $claims" in
  sb_secret_* | *service_role*)
    echo "This is the secret key. Every visitor could read it. Use the publishable key." >&2
    exit 1
    ;;
esac
