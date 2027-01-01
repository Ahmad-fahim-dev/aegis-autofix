#!/usr/bin/env bash
# AEGIS dev services — one-command recovery after a sandbox recycle.
#
# What it fixes: on every sandbox recycle, .env is reset to DATABASE_URL only,
# the boot supervisor restarts the Next.js dev server (3000) and the socket.io
# sidecar (3001) WITHOUT AEGIS_BRIDGE_TOKEN in their real environment, and the
# sidecar is fail-closed by design (it deliberately never reads .env files),
# so /broadcast answers 403 to everything and realtime events silently stop.
#
# What it does:
#   1. regenerates AEGIS_BRIDGE_TOKEN into .env when the sandbox reset it
#   2. stops the boot-started instances
#   3. restarts the dev server (Next.js loads .env itself)
#   4. restarts the sidecar with the token in its real environment
#   5. verifies the fail-closed auth matrix: no-token 403 / with-token 200
#
# Sidecar logs go to /tmp/aegis-realtime.log on purpose: writing them inside
# mini-services/ drifts the verify/ledger.tsv covers hash for that row.
# A recycle can still stale that row via node_modules reinstall — after this
# script, run `bun run verify && bun scripts/verify-status.ts` and, if it
# reports mini-services stale with no tracked-source diff, sync it with:
#   bun scripts/verify-status.ts --sync "runtime artifacts only (sandbox recycle)"
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"

# 1) bridge token: keep the existing one, generate only if the reset dropped it
if ! grep -q '^AEGIS_BRIDGE_TOKEN=' .env 2>/dev/null; then
  printf '\nAEGIS_BRIDGE_TOKEN=%s\n' "$(openssl rand -hex 32)" >> .env
  echo "[dev-services] .env was reset by the recycle; new AEGIS_BRIDGE_TOKEN generated"
fi
set -a; source .env; set +a
if [ -z "${AEGIS_BRIDGE_TOKEN:-}" ]; then
  echo "[dev-services] FATAL: AEGIS_BRIDGE_TOKEN missing after .env load" >&2
  exit 1
fi

# 2) stop boot-started instances (the dev script is `next dev | tee dev.log`)
pkill -f "bun --hot index.ts" 2>/dev/null || true
pkill -f "next dev -p 3000" 2>/dev/null || true
pkill -f "bun run dev" 2>/dev/null || true
sleep 2

# 3) dev server on 3000
setsid nohup bun run dev > "$ROOT/dev.log" 2>&1 < /dev/null &

# 4) sidecar on 3001 — token comes from the sourced .env via its real env
(cd mini-services/aegis-realtime && setsid nohup bun --hot index.ts > /tmp/aegis-realtime.log 2>&1 < /dev/null &)

# 5) health + fail-closed auth matrix (token value never printed)
dev_ok=""
for _ in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 3 http://localhost:3000/api/artex/programs || true)
  if [ "$code" = "200" ]; then dev_ok=1; break; fi
  sleep 2
done
bridge_body='{"runId":"healthcheck","event":{"type":"health","level":"info","message":"dev-services restart","ts":1}}'
no_tok=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 -X POST http://localhost:3001/broadcast -H 'Content-Type: application/json' -d "$bridge_body" || true)
with_tok=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 -X POST http://localhost:3001/broadcast -H "x-bridge-token: $AEGIS_BRIDGE_TOKEN" -H 'Content-Type: application/json' -d "$bridge_body" || true)

fail=0
if [ -n "$dev_ok" ]; then
  echo "[dev-services] dev server 3000: 200 (GET /api/artex/programs)"
else
  echo "[dev-services] dev server 3000: NOT READY after 60s — see $ROOT/dev.log" >&2; fail=1
fi
if [ "$no_tok" = "403" ]; then
  echo "[dev-services] bridge auth: no-token -> 403 (fail-closed holds)"
else
  echo "[dev-services] bridge auth: no-token -> ${no_tok:-no answer} (expected 403)" >&2; fail=1
fi
if [ "$with_tok" = "200" ]; then
  echo "[dev-services] bridge auth: with-token -> 200"
else
  echo "[dev-services] bridge auth: with-token -> ${with_tok:-no answer} (expected 200)" >&2; fail=1
fi
[ "$fail" = "0" ] && echo "[dev-services] all green — preview on :3000, realtime on :3001" || exit 1
