#!/usr/bin/env bash
# Audit log check: a failed then a successful login show up for the admin at /ui/api/audit,
# and a non-admin gets 403. Usage: [BIN=target/debug/rmshelf] [PORT=3123] scripts/audit-check.sh
set -eu
cd "$(dirname "$0")/.."
BIN=${BIN:-target/debug/rmshelf}
PORT=${PORT:-3123}
case $PORT in 3001 | 3100) echo "PORT $PORT is reserved, use another" >&2; exit 2 ;; esac
WORK=$(mktemp -d)
export RATE_LIMIT_PER_MIN=0
PORT=$PORT DATADIR="$WORK" JWT_SECRET_KEY=audit-check "$BIN" >"$WORK/server.log" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null; wait $PID 2>/dev/null || true; rm -rf "$WORK"' EXIT
U="http://127.0.0.1:$PORT/ui/api"
for _ in $(seq 60); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/health" && break; sleep 0.25; done

post() { curl -s -o /dev/null -w '%{http_code}' -H 'content-type: application/json' -d "$2" "$U/$1"; }
fail() { echo "not ok: $*" >&2; exit 1; }

[ "$(post register '{"email":"admin@x","password":"pw"}')" = 200 ] || fail register admin
[ "$(post register '{"email":"bob@x","password":"pw"}')" = 200 ] || fail register bob
[ "$(post login '{"email":"admin@x","password":"nope"}')" = 401 ] || fail bad login
ADMIN=$(curl -sf -H 'content-type: application/json' -d '{"email":"admin@x","password":"pw"}' "$U/login")
BOB=$(curl -sf -H 'content-type: application/json' -d '{"email":"bob@x","password":"pw"}' "$U/login")

rows=$(curl -sf -H "Authorization: Bearer $ADMIN" "$U/audit?limit=500")
python3 -I -c '
import json, sys
r = json.loads(sys.argv[1])
ev = [(x["event"], x["user"]) for x in r]
assert ev[:3] == [("login.success", "bob@x"), ("login.success", "admin@x"), ("login.failure", "admin@x")], ev
assert all(x["ip"] == "127.0.0.1" and x["at"].endswith("Z") for x in r), r
assert sum(e == "user.created" for e, _ in ev) == 2, ev
assert "nope" not in json.dumps(r), "password leaked"
' "$rows" || fail "audit rows: $rows"
[ "$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $BOB" "$U/audit")" = 403 ] || fail non-admin not 403
echo "ok: audit log"
