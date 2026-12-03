#!/usr/bin/env bash
# Black-box conformance test: starts the rmshelf binary on a scratch DATADIR and runs
# scripts/lib/conformance.py against it (spec: docs/PROTOCOL.md, docs/UI_API.md).
# Usage: [BIN=target/debug/rmshelf] [PORT=3111] [WORK=/some/tmpdir] [WAIT=900] scripts/conformance.sh
set -u
cd "$(dirname "$0")/.." || exit
BIN=${BIN:-target/debug/rmshelf}
PORT=${PORT:-3111}
WAIT=${WAIT:-900}
WORK=${WORK:-$(mktemp -d)}
case $PORT in 3001 | 3100) echo "PORT $PORT is reserved, use another" >&2; exit 2 ;; esac

end=$((SECONDS + WAIT))
until [ -x "$BIN" ]; do
  [ $SECONDS -ge $end ] && { echo "Bail out! $BIN not found after ${WAIT}s" >&2; exit 2; }
  echo "# waiting for $BIN" >&2; sleep 20
done

mkdir -p "$WORK/data"
rm -rf "$WORK/data"/*
cp "$BIN" "$WORK/rmshelf"
export PORT JWT_SECRET_KEY=conformance-secret-key CLOUD_HOST=cloud.test RATE_LIMIT_PER_MIN=0  # many logins/registers
LAN_IP=${LAN_IP:-$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | cut -d' ' -f1)}
export LAN_IP
DATADIR="$WORK/data" STORAGE_URL="https://$CLOUD_HOST" RUST_LOG=${RUST_LOG:-info} \
  "$WORK/rmshelf" >"$WORK/server.log" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null' EXIT

for _ in $(seq 60); do
  curl -sf -o /dev/null "http://127.0.0.1:$PORT/health" && break
  kill -0 $PID 2>/dev/null || { echo "Bail out! server exited, log: $WORK/server.log" >&2; tail -20 "$WORK/server.log" >&2; exit 2; }
  sleep 0.25
done

python3 -I scripts/lib/conformance.py
rc=$?
echo "# server log: $WORK/server.log" >&2
exit $rc
