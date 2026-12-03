#!/usr/bin/env bash
# Walks the tablet sync 1.5 flow against a running rmshelf with curl.
# Usage: scripts/sync-walk.sh [base_url]   (default http://127.0.0.1:3100; register needs a loopback URL)
# Start the server with RATE_LIMIT_PER_MIN=0 to run this more than twice a minute (it pairs twice per run).
set -euo pipefail +B  # +B: no brace expansion, the JSON bodies contain {a,b}
B=${1:-http://127.0.0.1:3100}
WS=; T=$(mktemp -d); trap '[ -z "$WS" ] || { kill $WS; wait $WS || true; } 2>/dev/null; rm -rf "$T"' EXIT
pass=0
ok() { pass=$((pass + 1)); printf 'ok   %s\n' "$1"; }
die() { printf 'FAIL %s\n' "$1" >&2; exit 1; }
expect() { [ "$2" = "$3" ] && ok "$1" || die "$1: expected [$3], got [$2]"; }
sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
size() { wc -c <"$1" | tr -d ' '; }
code() { curl -s -o "$T/body" -w '%{http_code}' "$@"; }
J() { python3 -c "import json,sys; d=json.load(open('$T/body')); print($1)"; }

EMAIL="walk-$(date +%s)-$RANDOM@rmshelf.test"; PW="walk-pw-$RANDOM"
DEV="RM110-walk-$RANDOM"

# --- web user + pairing code
expect "register" "$(code -H 'Content-Type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"$PW\"}" "$B/ui/api/register")" 200
expect "login" "$(code -c "$T/jar" -d "{\"email\":\"$EMAIL\",\"password\":\"$PW\"}" "$B/ui/api/login")" 200
expect "newcode" "$(code -b "$T/jar" "$B/ui/api/newcode")" 200
CODE=$(J 'd'); [[ $CODE =~ ^[a-z]{8}$ ]] && ok "code format $CODE" || die "code format: $CODE"

# --- device pairing
UPPER=$(printf %s "$CODE" | tr a-z A-Z)
expect "device/new" "$(code -d "{\"code\":\"$UPPER\",\"deviceDesc\":\"remarkable\",\"deviceID\":\"$DEV\"}" "$B/token/json/2/device/new")" 200
DTOK=$(cat "$T/body")
expect "code is single use" "$(code -d "{\"code\":\"$CODE\",\"deviceDesc\":\"remarkable\",\"deviceID\":\"$DEV\"}" "$B/token/json/2/device/new")" 400
expect "user/new" "$(code -X POST -H "Authorization: Bearer $DTOK" "$B/token/json/2/user/new")" 200
UTOK=$(cat "$T/body"); A=(-H "Authorization: Bearer $UTOK")
expect "bad token is 401" "$(code -H 'Authorization: Bearer x.y.z' "$B/sync/v4/root")" 401

# --- websocket (raw upgrade; server frames are unmasked, so the JSON is greppable)
curl -s -N --http1.1 --max-time 30 "${A[@]}" -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
  -o "$T/ws" -D "$T/wshead" "$B/notifications/ws/json/1" & WS=$!
sleep 0.5; grep -q ' 101' "$T/wshead" && ok "ws upgrade 101" || die "ws upgrade"

# --- new account: empty root
expect "GET v3 root (none)" "$(code "${A[@]}" "$B/sync/v3/root")" 404
expect "GET v4 root" "$(code -D "$T/h" "${A[@]}" "$B/sync/v4/root")" 200
expect "empty root body" "$(cat "$T/body")" '{"generation":1,"hash":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855","schemaVersion":3}'
expect "root x-goog-hash" "$(grep -i '^x-goog-hash' "$T/h" | tr -d '\r' | cut -d' ' -f2)" 'crc32c=+9fU5Q=='
GEN=$(J 'd["generation"]')

# --- build one PDF doc the way xochitl does (precomputed sha256 names)
ID=$(uuidgen | tr A-Z a-z)
printf '%%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%%%EOF\n' >"$T/$ID.pdf"
printf '{"visibleName":"Walk Doc","type":"DocumentType","parent":"","lastModified":"1764759600000","version":1,"deleted":false}' >"$T/$ID.metadata"
printf '{"fileType":"pdf","pageCount":1}' >"$T/$ID.content"
: >"$T/docidx"; for ext in content metadata pdf; do
  f="$T/$ID.$ext"; echo "$(sha "$f"):0:$ID.$ext:0:$(size "$f")" >>"$T/docidx"
done
{ echo 3; cat "$T/docidx"; } >"$T/docindex"
DOCHASH=$(python3 -c "import hashlib,sys; print(hashlib.sha256(b''.join(bytes.fromhex(l.split(':')[0]) for l in open(sys.argv[1]).read().split()[1:])).hexdigest())" "$T/docindex")
DOCSIZE=$(( $(size "$T/$ID.content") + $(size "$T/$ID.metadata") + $(size "$T/$ID.pdf") ))
printf '3\n%s:80000000:%s:3:%s\n' "$DOCHASH" "$ID" "$DOCSIZE" >"$T/rootindex"
ROOTHASH=$(sha "$T/rootindex")   # device-authored index: the server stores it under any name

# --- check-files before upload: everything missing
expect "check-files (all missing)" "$(code "${A[@]}" -d "{\"filename\":\"x\",\"files\":[\"$DOCHASH\",\"$(sha "$T/$ID.pdf")\"],\"reason\":\"walk\"}" "$B/sync/v3/check-files")" 200
expect "missingFiles count" "$(J 'len(d["missingFiles"])')" 2

# --- PUT blobs
for ext in content metadata pdf; do
  expect "PUT $ext" "$(code -X PUT "${A[@]}" -H "rm-filename: $ID.$ext" --data-binary "@$T/$ID.$ext" "$B/sync/v3/files/$(sha "$T/$ID.$ext")")" 200
done
expect "PUT doc index" "$(code -X PUT "${A[@]}" --data-binary "@$T/docindex" "$B/sync/v3/files/$DOCHASH")" 200
expect "PUT root index" "$(code -X PUT "${A[@]}" --data-binary "@$T/rootindex" "$B/sync/v3/files/$ROOTHASH")" 200
expect "PUT files/root rejected" "$(code -X PUT "${A[@]}" --data-binary x "$B/sync/v3/files/root")" 400
expect "GET blob back" "$(code -D "$T/h" "${A[@]}" "$B/sync/v3/files/$(sha "$T/$ID.pdf")")" 200
cmp -s "$T/body" "$T/$ID.pdf" && ok "blob bytes match" || die "blob bytes"
grep -qi '^x-goog-hash: crc32c=' "$T/h" && ok "blob x-goog-hash" || die "blob x-goog-hash"

# --- root CAS
expect "PUT root (gen $GEN)" "$(code -X PUT "${A[@]}" -d "{\"generation\":$GEN,\"hash\":\"$ROOTHASH\",\"broadcast\":true}" "$B/sync/v3/root")" 200
NEWGEN=$(J 'd["generation"]'); expect "generation +1" "$NEWGEN" $((GEN + 1))
expect "stale generation is 412" "$(code -X PUT "${A[@]}" -d "{\"generation\":$GEN,\"hash\":\"$ROOTHASH\",\"broadcast\":true}" "$B/sync/v3/root")" 412
expect "GET v4 root again" "$(code "${A[@]}" "$B/sync/v4/root")" 200
expect "root points to upload" "$(J 'd["hash"], d["generation"]')" "$ROOTHASH $NEWGEN"

# --- check-files after upload, missing, sync-complete
expect "check-files (none missing)" "$(code "${A[@]}" -d "{\"filename\":\"x\",\"files\":[\"$DOCHASH\",\"$ROOTHASH\"],\"reason\":\"walk\"}" "$B/sync/v3/check-files")" 200
expect "missingFiles empty" "$(J 'd["missingFiles"]')" "[]"
expect "missing" "$(code "${A[@]}" "$B/sync/v3/missing")" 200
expect "sync-complete" "$(code "${A[@]}" -d "{\"generation\":$NEWGEN}" "$B/sync/v2/sync-complete")" 200

# --- the doc shows in the UI tree
expect "UI documents" "$(code -b "$T/jar" "$B/ui/api/documents")" 200
expect "UI shows doc" "$(J "[(e['name'],e['type'],e['size']) for e in d['Entries'] if e['id']=='$ID']")" "[('Walk Doc', 'pdf', $DOCSIZE)]"
expect "UI sync progress" "$(code -b "$T/jar" "$B/ui/api/sync/progress")" 200
expect "progress doc/blobs/active" "$(J 'd["documents_in_tree"], d["blobs_stored"] >= 4, d["bytes_received"] >= '"$DOCSIZE"', d["active"]')" "1 True True True"
expect "UI download pdf" "$(code -b "$T/jar" "$B/ui/api/documents/$ID")" 200
cmp -s "$T/body" "$T/$ID.pdf" && ok "download bytes match" || die "download bytes"

# --- UI change reaches the tablet: rename -> new root + SyncComplete on the ws
expect "UI rename+move" "$(code -b "$T/jar" -X PUT -d "{\"documentId\":\"$ID\",\"name\":\"Walk Renamed\",\"parentId\":\"trash\"}" "$B/ui/api/documents")" 200
expect "UI trash list" "$(code -b "$T/jar" "$B/ui/api/documents")" 200
expect "renamed doc in Trash" "$(J "[e['name'] for e in d['Trash']]")" "['Walk Renamed']"
expect "device sees new generation" "$(code "${A[@]}" "$B/sync/v4/root")" 200
expect "generation after UI change" "$(J 'd["generation"]')" $((NEWGEN + 1))
sleep 0.3; grep -q '"event":"SyncComplete"' "$T/ws" && ok "ws got SyncComplete" || die "ws SyncComplete"

# --- stats
expect "UI stats" "$(code -b "$T/jar" "$B/ui/api/stats")" 200
expect "stats devices/docs" "$(J 'd["devices"], d["documents"], d["lastSync"] is not None, d["blobCount"] > 0')" "1 0 True True"

# --- device unpair
expect "device/delete" "$(code -X POST -H "Authorization: Bearer $DTOK" "$B/token/json/2/device/delete")" 204

echo "PASS: $pass checks"
