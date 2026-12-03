#!/usr/bin/env bash
# Saves the Google sign-in client secret on the server, typed by the owner (3 Dec 2026). Run it from the PC:
#
#   ssh -t -i $HOME\.ssh\mwuk_oracle opc@<server> "sudo bash /srv/mwuk/app/deploy/oracle/set-google-secret.sh"
#
# The secret is typed hidden and goes only into /etc/mwuk/mwuk.local.env (this server's own settings, never in
# git), beside GOOGLE_CLIENT_ID and SITE_URL. The site then restarts so it reads it (a few seconds). The
# "Continue with Google" button appears once all three are set (server/socialAuth.js).
set -euo pipefail
F=/etc/mwuk/mwuk.local.env
[ "$(id -u)" = 0 ] || { echo "run it with sudo"; exit 1; }
touch "$F"; chmod 640 "$F"
grep -q '^GOOGLE_CLIENT_ID=' "$F" || echo "Note: GOOGLE_CLIENT_ID is not set in $F yet."
read -rs -p "Google client secret (hidden): " SECRET; echo
SECRET=$(printf '%s' "$SECRET" | tr -d '[:space:]')
[ -n "$SECRET" ] || { echo "Nothing typed; nothing changed."; exit 1; }
sed -i '/^GOOGLE_CLIENT_SECRET=/d' "$F"
printf 'GOOGLE_CLIENT_SECRET=%s\n' "$SECRET" >> "$F"
unset SECRET
echo "Saved. Restarting the site so it reads it..."
systemctl restart mwuk
for i in $(seq 1 24); do
  if curl -s -m 5 http://127.0.0.1:8787/api/auth/providers | grep -q '"google":true'; then echo "Google sign-in is on."; exit 0; fi
  sleep 5
done
echo "The site is back, but Google sign-in is not showing as ready: check GOOGLE_CLIENT_ID and SITE_URL in $F."
