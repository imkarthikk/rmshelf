#!/usr/bin/env bash
# S3 backend tests against a throwaway MinIO container, removed on exit.
# Runs: the gated cargo test, sync-walk.sh and conformance.sh with STORAGE_BACKEND=s3,
# then `rmshelf migrate --to s3` from a local install (copy, read back, idempotent re-run),
# then a live move (Settings > Storage) local -> MinIO -> local while the sync walk keeps writing.
# The walk, conformance, migrate and live move also run once with S3_PREFIX set.
# Usage: scripts/s3-test.sh   (needs docker, curl, python3; ports 9000/9001 and PORT_BASE..PORT_BASE+4,
# PORT_BASE defaults to 3121)
# IMAGE: the official minio/minio image is no longer published; pgsty/minio is a maintained build.
set -euo pipefail
cd "$(dirname "$0")/.."
IMAGE=${IMAGE:-pgsty/minio}
NAME=rmshelf-minio
export S3_TEST_ENDPOINT=http://127.0.0.1:9000 S3_TEST_BUCKET=rmshelf-test S3_TEST_KEY=rmshelf-test S3_TEST_SECRET=rmshelf-test-secret
P=${PORT_BASE:-3121}
PID=; WALK=; D=$(mktemp -d); M=$(mktemp -d); L=$(mktemp -d)
trap '[ -z "$WALK" ] || kill $WALK 2>/dev/null; [ -z "$PID" ] || kill $PID 2>/dev/null; docker rm -f $NAME >/dev/null 2>&1; rm -rf "$D" "$M" "$L"' EXIT

docker rm -f $NAME >/dev/null 2>&1 || true
docker run -d --name $NAME -p 9000:9000 -p 9001:9001 -e MINIO_ROOT_USER=$S3_TEST_KEY -e MINIO_ROOT_PASSWORD=$S3_TEST_SECRET \
  "$IMAGE" server /data --console-address :9001 >/dev/null
until curl -sf -o /dev/null $S3_TEST_ENDPOINT/minio/health/live; do sleep 0.5; done
mc() { docker exec $NAME mc "$@"; }
mc alias set local http://127.0.0.1:9000 $S3_TEST_KEY $S3_TEST_SECRET >/dev/null
mc mb -q local/$S3_TEST_BUCKET
echo "# MinIO up, bucket $S3_TEST_BUCKET"

cargo test -q s3_backend
cargo build -q

export STORAGE_BACKEND=s3 S3_ENDPOINT=$S3_TEST_ENDPOINT S3_BUCKET=$S3_TEST_BUCKET S3_KEY=$S3_TEST_KEY S3_SECRET=$S3_TEST_SECRET
PORT=$P DATADIR=$D JWT_SECRET_KEY=s3-walk target/debug/rmshelf >"$D/server.log" 2>&1 & PID=$!
until curl -s -o /dev/null http://127.0.0.1:$P/; do kill -0 $PID || { cat "$D/server.log"; exit 1; }; sleep 0.25; done
scripts/sync-walk.sh http://127.0.0.1:$P
kill $PID; wait $PID 2>/dev/null || true; PID=
[ ! -e "$D/users" ] && echo "ok   no blobs on local disk" || { echo "FAIL blobs written to local disk" >&2; exit 1; }
n=$(mc ls -r local/$S3_TEST_BUCKET/users/ | wc -l | tr -d ' ')
[ "$n" -gt 0 ] && echo "ok   $n objects in the bucket" || { echo "FAIL bucket is empty" >&2; exit 1; }

PORT=$((P + 1)) BIN=target/debug/rmshelf WAIT=5 scripts/conformance.sh | tail -2

# --- the same walk and conformance under S3_PREFIX, in a bucket of its own
mc mb -q local/rmshelf-prefix
mkdir "$D/p"
S3_BUCKET=rmshelf-prefix S3_PREFIX=/walk PORT=$P DATADIR=$D/p JWT_SECRET_KEY=s3-walk target/debug/rmshelf >"$D/p/server.log" 2>&1 & PID=$!
until curl -s -o /dev/null http://127.0.0.1:$P/; do kill -0 $PID || { cat "$D/p/server.log"; exit 1; }; sleep 0.25; done
scripts/sync-walk.sh http://127.0.0.1:$P >/dev/null
kill $PID; wait $PID 2>/dev/null || true; PID=
S3_BUCKET=rmshelf-prefix S3_PREFIX=walk PORT=$((P + 1)) BIN=target/debug/rmshelf WAIT=5 scripts/conformance.sh | tail -1
n=$(mc ls -r local/rmshelf-prefix/walk/users/ | wc -l | tr -d ' ')
top=$(mc ls local/rmshelf-prefix/ | awk '{print $NF}' | tr '\n' ' ')
[ "$n" -gt 0 ] && [ "$top" = "walk/ " ] && echo "ok   S3_PREFIX: $n objects under walk/, none at the bucket root" || { echo "FAIL prefix: $n under walk/, root has: $top" >&2; exit 1; }

# --- migrate: local install -> bucket
fail() { echo "FAIL $1" >&2; exit 1; }
up() { until curl -s -o /dev/null "http://127.0.0.1:$1/"; do kill -0 $PID || { cat "$M/server.log"; exit 1; }; sleep 0.25; done; }
mc mb -q local/rmshelf-migrate
PDF='%PDF-1.4 migrate check'
STORAGE_BACKEND=local PORT=$((P + 2)) DATADIR=$M JWT_SECRET_KEY=mig RATE_LIMIT_PER_MIN=0 target/debug/rmshelf >"$M/server.log" 2>&1 & PID=$!
up $((P + 2))
scripts/sync-walk.sh http://127.0.0.1:$((P + 2)) >/dev/null && echo "ok   local data via sync-walk"
curl -sf -o /dev/null -H 'Content-Type: application/json' -d '{"email":"mig@x","password":"mig-pw"}' http://127.0.0.1:$((P + 2))/ui/api/register
curl -sf -o /dev/null -c "$M/jar" -d '{"email":"mig@x","password":"mig-pw"}' http://127.0.0.1:$((P + 2))/ui/api/login
printf '%s' "$PDF" >"$M/paper.pdf"
DOC=$(curl -sf -b "$M/jar" -F parent=root -F "file=@$M/paper.pdf" http://127.0.0.1:$((P + 2))/ui/api/documents/upload | python3 -c 'import json,sys; print(json.load(sys.stdin)[0]["id"])')
kill $PID; wait $PID 2>/dev/null || true; PID=
n=$(find "$M/users" -path '*/blobs/*' -type f | wc -l | tr -d ' ')

# STORAGE_BACKEND / S3_* are exported above; only the bucket differs
out=$(DATADIR=$M S3_BUCKET=rmshelf-migrate target/debug/rmshelf migrate --to s3) || { echo "$out"; fail "migrate exited non-zero"; }
echo "$out" | tail -1
echo "$out" | grep -q "Done: $n copied .* 0 skipped .* 0 failed" && echo "ok   migrate copied $n blobs" || fail "migrate summary: $out"
out=$(DATADIR=$M S3_BUCKET=rmshelf-migrate target/debug/rmshelf migrate --to s3)
echo "$out" | grep -q "Done: 0 copied (0 bytes), $n skipped .* 0 failed" && echo "ok   re-run skips all $n" || fail "re-run: $out"
out=$(DATADIR=$M S3_BUCKET=rmshelf-migrate S3_PREFIX=mig target/debug/rmshelf migrate --to s3)
p=$(mc ls -r local/rmshelf-migrate/mig/users/ | wc -l | tr -d ' ')
grep -q "Done: $n copied" <<<"$out" && [ "$p" = "$n" ] && echo "ok   migrate with S3_PREFIX copied $n blobs under mig/" || fail "prefixed migrate: $p objects, $out"
code=0; DATADIR=$M STORAGE_BACKEND=local target/debug/rmshelf migrate --to s3 >/dev/null 2>&1 || code=$?
[ $code = 2 ] && echo "ok   refuses a local target" || fail "local target exit $code"

# serve from the bucket with the local blobs moved away: the document reads back
mv "$M/users" "$M/users.bak"
PORT=$((P + 3)) DATADIR=$M JWT_SECRET_KEY=mig S3_BUCKET=rmshelf-migrate RATE_LIMIT_PER_MIN=0 target/debug/rmshelf >"$M/server.log" 2>&1 & PID=$!
up $((P + 3))
curl -sf -o /dev/null -c "$M/jar" -d '{"email":"mig@x","password":"mig-pw"}' http://127.0.0.1:$((P + 3))/ui/api/login
curl -sf -b "$M/jar" http://127.0.0.1:$((P + 3))/ui/api/documents | grep -q "$DOC" && echo "ok   tree reads from the bucket" || fail "tree after migrate"
[ "$(curl -sf -b "$M/jar" "http://127.0.0.1:$((P + 3))/ui/api/documents/$DOC")" = "$PDF" ] && echo "ok   document bytes read back from the bucket" || fail "document read back"
[ ! -e "$M/users" ] && echo "ok   nothing written to local disk" || fail "local blobs reappeared"
kill $PID; wait $PID 2>/dev/null || true; PID=

# --- live move (no restart): local -> bucket -> local while the sync walk keeps writing
mc mb -q local/rmshelf-live
LB=http://127.0.0.1:$((P + 4))
STORAGE_BACKEND=local PORT=$((P + 4)) DATADIR=$L JWT_SECRET_KEY=live RATE_LIMIT_PER_MIN=0 target/debug/rmshelf >"$L/server.log" 2>&1 & PID=$!
until curl -s -o /dev/null "$LB/"; do kill -0 $PID || { cat "$L/server.log"; exit 1; }; sleep 0.25; done
curl -sf -o /dev/null -d '{"email":"live@x","password":"live-pw"}' "$LB/ui/api/register"
curl -sf -o /dev/null -c "$L/jar" -d '{"email":"live@x","password":"live-pw"}' "$LB/ui/api/login"
for i in $(seq 1 60); do
  printf '%%PDF-1.4 live %s' "$i" >"$L/p.pdf"
  curl -sf -o /dev/null -b "$L/jar" -F parent=root -F "file=@$L/p.pdf" "$LB/ui/api/documents/upload"
done
py() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
# start one move, keep the walk writing, wait for "done"; prints the job on failure
move() {
  rm -f "$L/stop"
  ( while [ ! -e "$L/stop" ]; do scripts/sync-walk.sh "$LB" >/dev/null 2>&1 || true; done ) & WALK=$!
  curl -sf -b "$L/jar" -d "$1" "$LB/ui/api/storage/migrate" >/dev/null || fail "migrate refused: $1"
  for _ in $(seq 240); do
    s=$(curl -sf -b "$L/jar" "$LB/ui/api/storage/migration" | py 'd["state"]')
    case $s in copying|verifying) sleep 0.5 ;; *) break ;; esac
  done
  # let the running walk finish, so the counts below are stable
  touch "$L/stop"; wait $WALK 2>/dev/null || true; WALK=
  [ "$s" = "done" ] || { curl -s -b "$L/jar" "$LB/ui/api/storage/migration"; echo; fail "move ended $s"; }
}
# every document in the tree reads back through the running server
reads() {
  for id in $(curl -sf -b "$L/jar" "$LB/ui/api/documents" | py '" ".join(x["id"] for x in d["Entries"] if x["type"] == "pdf")'); do
    curl -sf -o /dev/null -b "$L/jar" "$LB/ui/api/documents/$id" || fail "document $id unreadable after the move"
  done
}
count() { curl -sf -b "$L/jar" "$LB/ui/api/storage" | py 'd["blobCount"]'; }

move "{\"backend\":\"s3\",\"endpoint\":\"$S3_TEST_ENDPOINT\",\"bucket\":\"rmshelf-live\",\"key\":\"$S3_TEST_KEY\",\"secret\":\"$S3_TEST_SECRET\",\"region\":\"us-east-1\",\"pathStyle\":true}"
[ "$(curl -sf -b "$L/jar" "$LB/ui/api/storage" | py 'd["active"]["bucket"]')" = rmshelf-live ] && echo "ok   live move to the bucket, no restart" || fail "active after move"
n=$(count); b=$(mc ls -r local/rmshelf-live/users/ | wc -l | tr -d ' ')
[ "$n" = "$b" ] && echo "ok   bucket holds all $n indexed blobs" || fail "bucket $b objects, index $n"
reads && echo "ok   every document reads from the bucket"

move '{"backend":"local"}'
[ "$(curl -sf -b "$L/jar" "$LB/ui/api/storage" | py 'd["active"]["backend"]')" = local ] && echo "ok   live move back to local" || fail "active after move back"
n=$(count); f=$(find "$L/users" -path '*/blobs/*' -type f ! -name '.*' | wc -l | tr -d ' ')
[ "$n" = "$f" ] && echo "ok   disk holds all $n indexed blobs" || fail "disk $f files, index $n"
reads && echo "ok   every document reads from disk"

# --- live move under a prefix, then prefix A -> prefix B in the same bucket
mc mb -q local/rmshelf-shared
S3J="\"backend\":\"s3\",\"endpoint\":\"$S3_TEST_ENDPOINT\",\"bucket\":\"rmshelf-shared\",\"key\":\"$S3_TEST_KEY\",\"secret\":\"$S3_TEST_SECRET\",\"pathStyle\":true"
for pre in inst-a inst-b; do
  move "{$S3J,\"prefix\":\"$pre\"}"
  [ "$(curl -sf -b "$L/jar" "$LB/ui/api/storage" | py 'd["active"]["prefix"]')" = "$pre/" ] || fail "active prefix after move to $pre"
  n=$(count); b=$(mc ls -r local/rmshelf-shared/$pre/users/ | wc -l | tr -d ' ')
  [ "$n" = "$b" ] && echo "ok   live move to rmshelf-shared/$pre/: all $n blobs" || fail "$pre: bucket $b objects, index $n"
  reads && echo "ok   every document reads from $pre/"
done
[ "$(mc ls local/rmshelf-shared/ | awk '{print $NF}' | tr '\n' ' ')" = "inst-a/ inst-b/ " ] && echo "ok   nothing at the shared bucket root" || fail "shared bucket root"
curl -sf -b "$L/jar" "$LB/ui/api/audit" | grep -q "$S3_TEST_SECRET" && fail "secret in the audit log" || echo "ok   no secret in the audit log"
kill $PID; wait $PID 2>/dev/null || true; PID=
