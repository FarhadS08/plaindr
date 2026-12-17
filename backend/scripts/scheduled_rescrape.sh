#!/usr/bin/env bash
# Scheduled rescrape — runs in the Railway cron service.
#
# 1. Re-scrapes every policy URL known to the store
# 2. Detects content changes, archives old versions, computes diffs
# 3. Runs AI analysis on each new diff
# 4. Pings the backend to reload its in-memory cache
#
# Invoked by the cron service defined in backend/railway.cron.toml.
# The service runs once on its schedule and exits.

set -euo pipefail

log() { echo "$(date -u +%FT%TZ) scheduled_rescrape: $*"; }

log "starting (pid=$$)"
start_ts=$(date +%s)

# Anything that goes wrong below makes the script exit non-zero at the end, so
# Railway shows the run as failed. The steps after it still run: changes that
# were saved before the problem should reach the live site.
status=0

# Re-scrape everything and persist diffs. Invoke the image's venv python
# directly — `uv run` would re-sync (and pull dev deps into) the environment
# on every cron run.
if ! python -m plaindr rescrape; then
  log "ERROR: rescrape failed, see the messages above"
  status=1
fi

# Tell the live backend to reload its in-memory store. Without this the live
# site keeps showing the old policies until its next restart. Uses stdlib
# urllib because python:3.12-slim ships no curl. The token is read from the
# environment (not argv) so it never shows up in the process list.
# The backend answers only after reading every file again, which takes minutes.
missing=""
for name in BACKEND_URL ADMIN_TOKEN; do
  [ -n "${!name:-}" ] || missing="${missing} ${name}"
done
if [ -z "${missing}" ]; then
  log "pinging backend reload at ${BACKEND_URL%/}/api/store/reload"
  if reload_out=$(ADMIN_TOKEN="${ADMIN_TOKEN}" RELOAD_URL="${BACKEND_URL%/}/api/store/reload" python -c '
import os, sys, urllib.request
req = urllib.request.Request(
    os.environ["RELOAD_URL"],
    data=b"",
    method="POST",
    headers={"X-Admin-Token": os.environ["ADMIN_TOKEN"]},
)
try:
    with urllib.request.urlopen(req, timeout=600) as resp:
        print(resp.status, resp.read(500).decode("utf-8", "replace"))
except Exception as exc:
    print(f"{type(exc).__name__}: {exc}", file=sys.stderr)
    sys.exit(1)
' 2>&1); then
    log "backend reload ok: ${reload_out}"
  else
    log "ERROR: backend reload failed, the live site still shows the old data: ${reload_out}"
    status=1
  fi
else
  log "ERROR: empty setting:${missing}. The live site still shows the old data"
  status=1
fi

elapsed=$(( $(date +%s) - start_ts ))
log "done in ${elapsed}s (exit ${status})"
exit "${status}"
