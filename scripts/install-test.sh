#!/bin/sh
# Installer test: runs install.sh twice in a Debian 12 systemd container (image rmshelf-it, built if missing).
# Asserts: /etc/rmshelf.env mode 600 and the service active, a `cat install.sh | sh` re-run keeps
# JWT_SECRET_KEY byte for byte and keeps one admin, and install.sh is shellcheck clean.
# Usage: RMSHELF_BINARY=/path/to/linux/rmshelf [PORT=3151] scripts/install-test.sh   (needs docker)
set -eu
cd "$(dirname "$0")/.." || exit
BIN=$(cd "$(dirname "${RMSHELF_BINARY:?set RMSHELF_BINARY to a Linux rmshelf binary}")" && pwd)/$(basename "$RMSHELF_BINARY")
PORT=${PORT:-3151}
NAME=rmshelf-install-test
fail() { echo "not ok: $*" >&2; docker exec $NAME journalctl -u rmshelf --no-pager -n 30 >&2 || true; exit 1; }

docker run --rm -v "$PWD:/m:ro" -w /m koalaman/shellcheck:v0.10.0 -S warning -s sh install.sh || fail "shellcheck install.sh"
echo "ok: shellcheck"

docker image inspect rmshelf-it >/dev/null 2>&1 || docker build -q -t rmshelf-it - <<'EOF'
FROM debian:bookworm
RUN apt-get update && apt-get install -y --no-install-recommends systemd systemd-sysv curl python3 openssl ca-certificates procps && rm -rf /var/lib/apt/lists/*
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
EOF
docker rm -f $NAME >/dev/null 2>&1 || true
trap 'docker rm -f $NAME >/dev/null 2>&1' EXIT
docker run -d --name $NAME --privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw \
  -v "$PWD/install.sh:/install.sh:ro" -v "$BIN:/rmshelf:ro" rmshelf-it >/dev/null
i=0
until docker exec $NAME systemctl is-system-running 2>/dev/null | grep -qE 'running|degraded'; do
  i=$((i + 1)); [ $i -lt 60 ] || fail "systemd did not boot"; sleep 1
done

run() { docker exec -e RMSHELF_YES=1 -e RMSHELF_EMAIL=admin@test -e RMSHELF_PASSWORD=pw -e RMSHELF_PORT="$PORT" -e RMSHELF_BINARY=/rmshelf $NAME sh -c "$1"; }
secret() { docker exec $NAME sed -n 's/^JWT_SECRET_KEY=//p' /etc/rmshelf.env; }
active() { [ "$(docker exec $NAME systemctl is-active rmshelf)" = active ] || fail "service not active after $1"; }

run 'sh /install.sh </dev/null' || fail "first install"
[ "$(docker exec $NAME stat -c '%a %U' /etc/rmshelf.env)" = "600 root" ] || fail "env file mode"
active "first run"
S1=$(secret); [ ${#S1} -eq 64 ] || fail "secret length: $S1"
echo "ok: first run (env 600, service active)"

out=$(run 'cat /install.sh | sh') || fail "second install"
echo "$out" | grep -q 'already exists' || fail "second run did not keep the admin: $out"
[ "$(secret)" = "$S1" ] || fail "JWT_SECRET_KEY changed on re-run"
active "second run"
users=$(docker exec $NAME sh -c "t=\$(curl -sf -H 'content-type: application/json' -d '{\"email\":\"admin@test\",\"password\":\"pw\"}' http://127.0.0.1:$PORT/ui/api/login) && curl -sf -H \"Authorization: Bearer \$t\" http://127.0.0.1:$PORT/ui/api/users")
[ "$(echo "$users" | grep -o '"userid"' | wc -l | tr -d ' ')" = 1 ] || fail "admin count: $users"
echo "ok: second run (secret kept, one admin, service active)"
