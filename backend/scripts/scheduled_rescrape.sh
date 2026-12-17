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

# Re-scrape everything and persist diffs. Any non-zero exit bubbles up
# (set -e) so Railway's run status reflects the real outcome. Invoke the
# image's venv python directly — `uv run` would re-sync (and pull dev
# deps into) the environment on every cron run.
python -m plaindr rescrape

# Tell the live backend to reload its in-memory store so fresh diffs
# are visible immediately (otherwise they'd show up only on next boot).
# Reload failure is non-fatal — the API will pick up the new data on
# its next natural restart. Uses stdlib urllib because python:3.12-slim
# ships no curl. The token is read from the environment (not argv) so it
# never shows up in the process list.
if [ -n "${BACKEND_URL:-}" ] && [ -n "${ADMIN_TOKEN:-}" ]; then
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
    with urllib.request.urlopen(req, timeout=120) as resp:
        print(resp.status, resp.read(500).decode("utf-8", "replace"))
except Exception as exc:
    print(f"{type(exc).__name__}: {exc}", file=sys.stderr)
    sys.exit(1)
' 2>&1); then
    log "backend reload ok: ${reload_out}"
  else
    log "warning: backend reload failed (non-fatal): ${reload_out}"
  fi
else
  log "skipping backend reload — BACKEND_URL / ADMIN_TOKEN not set"
fi

elapsed=$(( $(date +%s) - start_ts ))
log "done in ${elapsed}s"
