#!/usr/bin/env bash
# Black-box 2FA (TOTP) check: starts rmshelf on a scratch DATADIR and walks setup, login, replay,
# recovery codes, self disable and admin disable. TOTP codes are computed with python3 stdlib.
# Usage: [BIN=target/debug/rmshelf] [PORT=3124] scripts/totp-check.sh
set -u
cd "$(dirname "$0")/.." || exit
BIN=${BIN:-target/debug/rmshelf}
PORT=${PORT:-3124}
case $PORT in 3001 | 3100) echo "PORT $PORT is reserved, use another" >&2; exit 2 ;; esac
WORK=$(mktemp -d)
export PORT
DATADIR="$WORK" JWT_SECRET_KEY=totp-check RATE_LIMIT_PER_MIN=0 "$BIN" >"$WORK/server.log" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null; wait $PID 2>/dev/null; rm -rf "$WORK"' EXIT
for _ in $(seq 60); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/health" && break; sleep 0.25; done
kill -0 $PID 2>/dev/null || { echo "Bail out! server exited (port $PORT busy?)" >&2; cat "$WORK/server.log" >&2; exit 2; }

python3 -I - <<'EOF'
import base64, hashlib, hmac, http.client, json, os, struct, sys, time
PORT = int(os.environ["PORT"]); N = 0; FAILS = []

def check(name, cond, detail=""):
    global N; N += 1
    print(("ok %d - %s" if cond else "not ok %d - %s") % (N, name) + ("" if cond else "  # %s" % str(detail)[:200]))
    cond or FAILS.append(name)

def call(method, path, body=None, tok=None):
    c = http.client.HTTPConnection("127.0.0.1", PORT, timeout=10)
    h = {"Content-Type": "application/json"}
    if tok: h["Authorization"] = "Bearer " + tok
    c.request(method, "/ui/api" + path, json.dumps(body) if body is not None else None, h)
    r = c.getresponse(); d = r.read().decode()
    try: d = json.loads(d)
    except ValueError: pass
    return r.status, d

def totp(secret, t=None):
    key = base64.b32decode(secret + "=" * (-len(secret) % 8))
    h = hmac.new(key, struct.pack(">Q", int((t or time.time()) // 30)), "sha1").digest()
    o = h[19] & 15
    return "%06d" % ((struct.unpack(">I", h[o:o + 4])[0] & 0x7fffffff) % 1000000)

login = lambda e, p, code=None: call("POST", "/login", dict(email=e, password=p, **({"code": code} if code else {})))
call("POST", "/register", {"email": "admin@x", "password": "pw"})
call("POST", "/register", {"email": "bob@x", "password": "pw"})
s, admin = login("admin@x", "pw"); check("login without 2FA works", s == 200, admin)
s, bob = login("bob@x", "pw"); check("second user logs in", s == 200)

s, d = call("GET", "/2fa", tok=bob); check("status off", s == 200 and d == {"enabled": False, "recoveryCodesLeft": 0}, d)
s, d = call("POST", "/2fa/setup", tok=bob)
check("setup returns secret, otpauth URI and QR", s == 200 and d["otpauthUri"].startswith("otpauth://totp/rmshelf:bob@x?secret=" + d["secret"]) and d["qrSvg"].startswith("<svg"), d)
sec = d["secret"]
s, d = call("POST", "/2fa/enable", {"code": "000000" if totp(sec) != "000000" else "111111"}, tok=bob); check("enable rejects a wrong code", s == 400, d)
s, _ = login("bob@x", "pw"); check("pending secret does not gate login", s == 200)
s, d = call("POST", "/2fa/enable", {"code": totp(sec)}, tok=bob); rec = d.get("recoveryCodes", []) if isinstance(d, dict) else []
check("enable returns 8 recovery codes", s == 200 and len(rec) == 8, d)
s, d = call("POST", "/2fa/setup", tok=bob); check("setup refused while on", s == 400, d)

s, d = login("bob@x", "nope"); check("wrong password keeps the old 401 body", s == 401 and d == {"error": "Invalid email or password"}, d)
s, d = login("bob@x", "pw"); check("no code gives 2fa_required", s == 401 and d == {"error": "2fa_required"}, d)
s, d = login("bob@x", "pw", "123"); check("bad code gives 2fa_required", s == 401 and d == {"error": "2fa_required"}, d)
code = totp(sec, time.time() + 30)  # enable used this step, so take the next one (±1 skew)
s, d = login("bob@x", "pw", code); check("login with code works", s == 200, d)
s, d = login("bob@x", "pw", code); check("replayed code is rejected", s == 401 and d == {"error": "2fa_required"}, d)
s, d = login("bob@x", "pw", rec[0]); check("recovery code works", s == 200, d)
s, d = login("bob@x", "pw", rec[0]); check("recovery code works once", s == 401, d)
s, d = call("GET", "/2fa", tok=bob); check("status on, 7 codes left", d == {"enabled": True, "recoveryCodesLeft": 7}, d)

s, d = call("GET", "/users", tok=admin)
m = {u["userid"]: u["totpEnabled"] for u in d}; check("admin user list shows totpEnabled", s == 200 and m == {"admin@x": False, "bob@x": True}, m)
s, d = call("DELETE", "/users/bob@x/2fa", tok=bob); check("non-admin cannot disable others' 2FA", s == 403, d)
s, d = call("POST", "/2fa/disable", {"password": "nope", "code": rec[1]}, tok=bob); check("disable needs the password", s == 400, d)
s, d = call("POST", "/2fa/disable", {"password": "pw", "code": "000000"}, tok=bob); check("disable needs a valid code", s == 400, d)
s, d = call("POST", "/2fa/disable", {"password": "pw", "code": rec[1]}, tok=bob); check("disable with password + recovery code", s == 200, d)
s, d = login("bob@x", "pw"); check("login without code after disable", s == 200, d)

s, d = call("POST", "/2fa/setup", tok=bob); sec = d["secret"]
s, d = call("POST", "/2fa/enable", {"code": totp(sec)}, tok=bob); check("re-enable", s == 200, d)
s, d = call("DELETE", "/users/bob@x/2fa", tok=admin); check("admin disables 2FA", s == 200, d)
s, d = call("DELETE", "/users/nobody@x/2fa", tok=admin); check("admin disable unknown user is 404", s == 404, d)
s, d = login("bob@x", "pw"); check("login without code after admin disable", s == 200, d)

s, d = call("GET", "/audit", tok=admin); ev = [e["event"] for e in d] if s == 200 else d
check("audit has 2fa.enabled, 2fa.disabled, 2fa.failure", all(x in ev for x in ("2fa.enabled", "2fa.disabled", "2fa.failure")), ev)

print("1..%d" % N)
if FAILS: print("# FAILED: %s" % ", ".join(FAILS)); sys.exit(1)
print("# all %d passed" % N)
EOF
