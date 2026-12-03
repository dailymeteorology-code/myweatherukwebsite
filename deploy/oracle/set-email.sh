#!/usr/bin/env bash
# Lets the site send email (sign-up codes, password resets), typed by the owner (3 Dec 2026). Run it from the PC:
#
#   ssh -t -i $HOME\.ssh\mwuk_oracle opc@<server> "sudo bash /srv/mwuk/app/deploy/oracle/set-email.sh"
#
# It asks for the mailbox the site sends from (myweatheruk.com's mail is at IONOS, so an IONOS mailbox such as
# noreply@myweatheruk.com: mail server smtp.ionos.co.uk, port 587) and its password, typed hidden. The settings go
# only into /etc/mwuk/mwuk.local.env (this server's own settings, never in git). Before keeping them it signs in
# and sends a test email (deploy/oracle/test-email.mjs) with the settings exactly as the site will read them; if
# that fails, the old settings are put back and nothing restarts. If it works, the site restarts (a few seconds).
set -euo pipefail
F=/etc/mwuk/mwuk.local.env
APP=/srv/mwuk/app
NODE=/usr/local/bin/node
[ "$(id -u)" = 0 ] || { echo "run it with sudo"; exit 1; }
touch "$F"; chmod 640 "$F"

# a saved value, read back from how q() below wrote it
cur() {
  local v; v=$(sed -n "s/^$1=//p" "$F" | tail -1)
  case "$v" in
    \'*\') v=${v:1:${#v}-2} ;;
    \"*\") v=${v:1:${#v}-2}; v=$(printf '%s' "$v" | sed 's/\\\(.\)/\1/g') ;;
  esac
  printf '%s' "$v"
}
ask() { local v; read -r -p "$1${2:+ [$2]}: " v; printf '%s' "${v:-$2}"; }
# a value as systemd's EnvironmentFile reads it back unchanged: single quotes, or double quotes with \ and " escaped
q() { local v="$1"; if [[ "$v" != *"'"* ]]; then printf "'%s'" "$v"; else v=${v//\\/\\\\}; v=${v//\"/\\\"}; printf '"%s"' "$v"; fi; }

echo "Email for MyWeatherUK: the mailbox the site sends codes and password resets from."
echo "Press Enter to keep what is in [brackets]."
HOST=$(ask "Mail server" "$(cur SMTP_HOST)"); HOST=${HOST:-smtp.ionos.co.uk}
PORT=$(ask "Port (587, or 465)" "$(cur SMTP_PORT)"); PORT=${PORT:-587}
USER_=$(ask "Mailbox address (e.g. noreply@myweatheruk.com)" "$(cur SMTP_USER)")
[ -n "$USER_" ] || { echo "No mailbox given; nothing changed."; exit 1; }
FROM_DEFAULT=$(cur SMTP_FROM); FROM_DEFAULT=${FROM_DEFAULT:-MyWeatherUK <$USER_>}
FROM=$(ask "Sent as" "$FROM_DEFAULT")
OLDPASS=$(cur SMTP_PASS)
read -rs -p "Mailbox password (hidden${OLDPASS:+; Enter keeps the current one}): " PASS; echo
PASS=${PASS:-$OLDPASS}
[ -n "$PASS" ] || { echo "No password given; nothing changed."; exit 1; }
TO=$(ask "Send the test email to" "$USER_")
SECURE=false; [ "$PORT" = 465 ] && SECURE=true

cp -p "$F" "$F.bak"
sed -i '/^SMTP_\(HOST\|PORT\|SECURE\|USER\|PASS\|FROM\)=/d' "$F"
{
  printf 'SMTP_HOST=%s\n' "$(q "$HOST")"
  printf 'SMTP_PORT=%s\n' "$(q "$PORT")"
  printf 'SMTP_SECURE=%s\n' "$SECURE"
  printf 'SMTP_USER=%s\n' "$(q "$USER_")"
  printf 'SMTP_PASS=%s\n' "$(q "$PASS")"
  printf 'SMTP_FROM=%s\n' "$(q "$FROM")"
} >> "$F"
unset PASS OLDPASS

echo "Signing in and sending a test email..."
if systemd-run --quiet --wait --pipe --collect -p User=mwuk -p WorkingDirectory="$APP" \
     -p EnvironmentFile=/etc/mwuk/mwuk.env -p EnvironmentFile="$F" --setenv=TEST_TO="$TO" \
     "$NODE" deploy/oracle/test-email.mjs; then
  rm -f "$F.bak"
  echo "Saved. Restarting the site so it uses it..."
  systemctl restart mwuk
  for i in $(seq 1 24); do
    if curl -s -m 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/api/auth/providers | grep -q 200; then
      echo "Done: the site now emails sign-up codes and password resets from $USER_."; exit 0
    fi
    sleep 5
  done
  echo "Saved, but the site is slow to come back: check 'systemctl status mwuk'."
else
  mv -f "$F.bak" "$F"
  echo "Nothing changed: the old email settings are back. Run this again to retry."
  exit 1
fi
