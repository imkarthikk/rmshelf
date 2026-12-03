#!/usr/bin/env bash
# Black-box check of the localfs integration (docs/PROTOCOL.md 10.1, docs/UI_API.md "Integrations"):
# admin CRUD, non-admin 403, tablet list/browse/download/upload, traversal 404, no overwrite, size cap.
# Usage: [BIN=target/debug/rmshelf] [PORT=3124] scripts/integrations-check.sh
set -eu
cd "$(dirname "$0")/.."
BIN=${BIN:-target/debug/rmshelf}
PORT=${PORT:-3124}
case $PORT in 3001 | 3100) echo "PORT $PORT is reserved, use another" >&2; exit 2 ;; esac
WORK=$(mktemp -d)
ROOT="$WORK/shared"
export RATE_LIMIT_PER_MIN=0 INTEGRATIONS_DIR_ROOT="$ROOT" INTEGRATIONS_MAX_UPLOAD_MB=1
PORT=$PORT DATADIR="$WORK/data" JWT_SECRET_KEY=integ-check "$BIN" >"$WORK/server.log" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null; wait $PID 2>/dev/null || true; rm -rf "$WORK"' EXIT
B="http://127.0.0.1:$PORT"
U="$B/ui/api"
for _ in $(seq 60); do curl -sf -o /dev/null "$B/health" && break; sleep 0.25; done

fail() { echo "not ok: $*" >&2; cat "$WORK/server.log" >&2; exit 1; }
# code METHOD URL TOKEN [curl args...]: prints the status, body in $WORK/body
code() { m=$1 u=$2 t=$3; shift 3; curl -s -o "$WORK/body" -w '%{http_code}' -X "$m" -H "Authorization: Bearer $t" "$@" "$u"; }
J() { python3 -I -c "import json,sys; d=json.load(open(sys.argv[1])); print($1)" "$WORK/body"; }
b64() { printf %s "$1" | base64 | tr '+/' '-_'; }

json='content-type: application/json'
curl -sf -H "$json" -d '{"email":"admin@x","password":"pw"}' "$U/register" >/dev/null || fail register admin
curl -sf -H "$json" -d '{"email":"bob@x","password":"pw"}' "$U/register" >/dev/null || fail register bob
ADMIN=$(curl -sf -H "$json" -d '{"email":"admin@x","password":"pw"}' "$U/login")
BOB=$(curl -sf -H "$json" -d '{"email":"bob@x","password":"pw"}' "$U/login")

# --- web CRUD
[ "$(code POST "$U/integrations" "$BOB" -H "$json" -d '{"name":"x","provider":"localfs"}')" = 403 ] || fail non-admin create
[ "$(code POST "$U/integrations" "$ADMIN" -H "$json" -d '{"name":"x","provider":"dropbox"}')" = 501 ] || fail dropbox not 501
[ "$(J 'd["error"]')" = "provider not supported" ] || fail 501 message
[ "$(code POST "$U/integrations" "$ADMIN" -H "$json" -d '{"name":"x","provider":"localfs","path":"../up"}')" = 400 ] || fail dotdot path
[ "$(code GET "$U/integrations/root" "$ADMIN")" = 200 ] || fail root
[ "$(J 'd["root"]')" = "$(cd "$ROOT" && pwd -P)" ] || fail "root value $(cat "$WORK/body")"
[ "$(code POST "$U/integrations" "$ADMIN" -H "$json" -d '{"name":"Books","provider":"localfs","path":"books"}')" = 200 ] || fail create
IID=$(J 'd["ID"]')
[ "$(code GET "$U/integrations" "$BOB")" = 200 ] && [ "$(cat "$WORK/body")" = "[]" ] || fail bob sees admin integration
[ "$(code DELETE "$U/integrations/$IID" "$BOB")" = 404 ] || fail bob deletes
printf '%%PDF-1.4 check\n' >"$ROOT/books/a.pdf"
echo outside >"$ROOT/secret.pdf"

# --- pair a tablet for admin
curl -sf -c "$WORK/jar" -H "$json" -d '{"email":"admin@x","password":"pw"}' "$U/login" >/dev/null
CODE=$(curl -sf -b "$WORK/jar" "$U/newcode" | tr -d '"')
DTOK=$(curl -sf -d "{\"code\":\"$CODE\",\"deviceDesc\":\"remarkable\",\"deviceID\":\"RM-check\"}" "$B/token/json/2/device/new")
T=$(curl -sf -X POST -H "Authorization: Bearer $DTOK" "$B/token/json/2/user/new")

# --- tablet
[ "$(code GET "$B/integrations/v1/" x.y.z)" = 401 ] || fail unauthenticated list
[ "$(code GET "$B/integrations/v2/instances" "$T")" = 200 ] || fail list
[ "$(J 'd["integrations"][0]["id"]')" = "$IID" ] || fail list id
[ "$(code GET "$B/integrations/v1/$IID/folders/root" "$T")" = 200 ] || fail browse
[ "$(J 'd["files"][0]["id"]')" = "$(b64 /a.pdf)" ] || fail "browse id $(cat "$WORK/body")"
[ "$(code GET "$B/integrations/v1/$IID/files/$(b64 /a.pdf)" "$T")" = 200 ] || fail download
cmp -s "$WORK/body" "$ROOT/books/a.pdf" || fail download bytes
[ "$(code GET "$B/integrations/v1/$IID/files/$(b64 /../secret.pdf)" "$T")" = 404 ] || fail traversal
[ "$(code POST "$B/integrations/v1/$IID/files/root?name=..%2Fevil&fileType=pdf" "$T" --data-binary one)" = 200 ] || fail upload
[ "$(J 'd["id"]')" = "$(b64 /evil.pdf)" ] || fail "upload id $(cat "$WORK/body")"
[ "$(code POST "$B/integrations/v1/$IID/files/root?name=evil&fileType=pdf" "$T" --data-binary two)" = 200 ] || fail upload 2
[ "$(cat "$ROOT/books/evil.pdf")" = one ] && [ "$(cat "$ROOT/books/evil (2).pdf")" = two ] || fail overwrite
head -c 1048577 /dev/zero >"$WORK/big"
[ "$(code POST "$B/integrations/v1/$IID/files/root?name=big&fileType=pdf" "$T" --data-binary @"$WORK/big")" = 413 ] || fail size cap
[ ! -e "$ROOT/books/big.pdf" ] || fail big file kept

# --- audit
[ "$(code GET "$U/audit?limit=50" "$ADMIN")" = 200 ] || fail audit
python3 -I -c '
import json, sys
ev = [x["event"] for x in json.load(open(sys.argv[1]))]
assert "integration.created" in ev and ev.count("integration.upload") == 2, ev
assert sys.argv[2] not in open(sys.argv[1]).read(), "absolute path in audit"
' "$WORK/body" "$ROOT" || fail "audit rows $(cat "$WORK/body")"
[ "$(code DELETE "$U/integrations/$IID" "$ADMIN")" = 202 ] || fail delete
echo "ok: integrations"
