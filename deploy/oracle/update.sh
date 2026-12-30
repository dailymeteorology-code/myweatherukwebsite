#!/usr/bin/env bash
# Brings the site on the Oracle server up to date with GitHub's main (deploy/oracle). Run as root: every 10 minutes
# by mwuk-update.timer, or by hand:
#
#   sudo bash /srv/mwuk/app/deploy/oracle/update.sh [--force]
#
# Nothing new on GitHub since the last update that finished: it stops at once. (One that failed half way, for the network or for
# itself, is tried again, six times at most.) Otherwise:
#   1. it moves the code to the new commit; the database, uploads and .env are git-ignored and stay as they are;
#   2. it lays /srv/mwuk/local over it: the files the PC's builds always took from its own copy, not from git;
#   3. it installs packages, if their lists changed (more than the site's own version number);
#   4. it builds the page beside the live one and swaps it in (the old build's files stay a fortnight, for tabs
#      still open on it);
#   5. it restarts the site, if something the running site has read changed (deploy/oracle/needs-restart.mjs): a restart
#      stops the model maps that are being made, so a change of the page alone does without one.
# --force: all of it, whatever changed.
set -euo pipefail
export PATH=/usr/local/bin:$PATH          # Node is there; sudo on Oracle Linux leaves it off the path
# runs from a copy: the update replaces this very file
if [ "${MWUK_UPDATE_COPY:-}" != 1 ]; then cp "$0" /tmp/mwuk-update.sh; MWUK_UPDATE_COPY=1 exec bash /tmp/mwuk-update.sh "$@"; fi

ROOT=/srv/mwuk
APP=$ROOT/app
UV=$ROOT/.local/bin/uv
FORCE=0; [ "${1:-}" = --force ] && FORCE=1
as() { runuser -u mwuk -- "$@"; }

exec 9>/run/mwuk-update.lock
flock -n 9 || { echo "an update is already running"; exit 0; }
cd "$APP"

as git fetch --quiet origin main
OLD=$(as git rev-parse HEAD)
NEW=$(as git rev-parse origin/main)
# where the last update that finished got to (the code moves first, so git alone would not tell)
DONE=$(cat "$ROOT/built" 2>/dev/null || echo "$OLD")
as git cat-file -e "$DONE^{commit}" 2>/dev/null || DONE=$OLD
if [ "$DONE" = "$NEW" ] && [ "$OLD" = "$NEW" ] && [ "$FORCE" = 0 ] && [ -d dist ]; then exit 0; fi
TRIES=$(sed -n "s/^$NEW //p" "$ROOT/tries" 2>/dev/null || true); TRIES=${TRIES:-0}
if [ "$TRIES" -ge 6 ] && [ "$FORCE" = 0 ]; then exit 0; fi
echo "$NEW $((TRIES + 1))" > "$ROOT/tries"
CHANGED=$(as git diff --name-only "$DONE" "$NEW" || true)
has() { [ "$FORCE" = 1 ] || grep -qE "$1" <<<"$CHANGED"; }
# the packages: package.json and its lock also hold the site's version, which every save raises
PACKAGES=$(as git diff -U0 "$DONE" "$NEW" -- package.json package-lock.json | grep -E '^[+-] ' | grep -vE '^[+-] +"version": ' || true)
packages() { [ "$FORCE" = 1 ] || [ -n "$PACKAGES" ]; }
echo "updating ${OLD:0:7} -> ${NEW:0:7}"

as git reset --quiet --hard "$NEW"
if [ -d "$ROOT/local" ]; then as cp -a "$ROOT/local/." "$APP/"; fi

if packages || [ ! -d node_modules ]; then
  as npm ci --no-audit --no-fund --loglevel=error
fi
if has '^deploy/oracle/requirements\.txt$'; then
  as "$UV" pip install --quiet --python "$ROOT/venv/bin/python" -r deploy/oracle/requirements.txt
fi
if has '^deploy/oracle/'; then
  mkdir -p /etc/mwuk
  install -m 644 deploy/oracle/mwuk.env /etc/mwuk/mwuk.env
  install -m 644 deploy/oracle/mwuk.service deploy/oracle/mwuk-update.service deploy/oracle/mwuk-update.timer /etc/systemd/system/
  sed "s/__IP__/$(cat "$ROOT/ip")/" deploy/oracle/Caddyfile > /etc/caddy/Caddyfile
  systemctl daemon-reload
  systemctl reload caddy || true
fi

# the page, if anything it is built from changed
if has '^(src/|public/|index\.html$|vite\.config|tailwind\.config|postcss\.config|jsconfig|components\.json$|package(-lock)?\.json$)' || [ ! -d dist ]; then
  as rm -rf dist-next
  as env NODE_OPTIONS=--max-old-space-size=3072 npx vite build --outDir dist-next --emptyOutDir --logLevel warn
  if [ -d dist/assets ]; then as cp -an dist/assets/. dist-next/assets/ 2>/dev/null || true; fi
  find dist-next/assets -type f -mtime +14 -delete 2>/dev/null || true
  rm -rf dist-old
  if [ -d dist ]; then mv dist dist-old; fi
  mv dist-next dist
  rm -rf dist-old
fi

# the server, if something it has read changed: its code, its Python, its settings, its packages (or it is not running). Should the
# question itself fail, it is restarted.
WHY=$(as node deploy/oracle/needs-restart.mjs <<<"$CHANGED" || echo "(not known)")
if packages || [ -n "$WHY" ] || has '^deploy/oracle/(mwuk\.(env|service)|requirements\.txt)$' || ! systemctl is-active --quiet mwuk; then
  echo "restarting for: ${WHY//$'\n'/ }"
  systemctl restart mwuk
fi
echo "$NEW" > "$ROOT/built"
echo "updated to ${NEW:0:7}"
