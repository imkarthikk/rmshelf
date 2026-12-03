"""Black-box conformance test for rmshelf. Written from docs/PROTOCOL.md and docs/UI_API.md only.

Run through scripts/conformance.sh. Env: PORT, JWT_SECRET_KEY, CLOUD_HOST, LAN_IP (optional).
Stdlib only (python3 -I). Prints TAP-like lines; exit 1 on any FAIL.
"""
import base64, hashlib, hmac, http.client, io, json, os, re, socket, struct, sys, time, uuid, zipfile

PORT = int(os.environ.get("PORT", "3111"))
SECRET = os.environ["JWT_SECRET_KEY"].encode()
CLOUD = os.environ.get("CLOUD_HOST", "cloud.test")
LAN_IP = os.environ.get("LAN_IP", "")
E3B0 = hashlib.sha256(b"").hexdigest()
N = 0
FAILS = []
NO_CT = []  # /ui/api non-2xx responses without Content-Type


def check(name, cond, detail=""):
    global N
    N += 1
    if cond:
        print("ok %d - %s" % (N, name))
    else:
        FAILS.append(name)
        print("not ok %d - %s%s" % (N, name, ("  # " + str(detail)[:300]) if detail else ""))
    return cond


def section(fn):
    try:
        fn()
    except Exception as e:  # a crash fails the section, the run continues
        check("%s completed without exception" % fn.__name__, False, repr(e))


# ---------- HTTP ----------
def req(method, path, body=None, headers=None, host="127.0.0.1"):
    h = dict(headers or {})
    if isinstance(body, (dict, list)):
        body = json.dumps(body).encode()
        h.setdefault("Content-Type", "application/json")
    c = http.client.HTTPConnection(host, PORT, timeout=15)
    c.request(method, path, body=body, headers=h)
    r = c.getresponse()
    data = r.read()
    c.close()
    if path.startswith("/ui/api") and r.status >= 300 and not r.getheader("Content-Type"):
        NO_CT.append("%s %s -> %d" % (method, path, r.status))
    return r.status, r, data


def bearer(t):
    return {"Authorization": "Bearer " + t}


def jl(data):
    try:
        return json.loads(data)
    except Exception:
        return None


# ---------- JWT ----------
def b64u(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def jwt_parts(tok):
    h, p, s = tok.split(".")
    return json.loads(b64u(h)), json.loads(b64u(p)), hmac.compare_digest(
        hmac.new(SECRET, (h + "." + p).encode(), hashlib.sha256).digest(), b64u(s))


def jwt_make(payload, alg="HS256", key=SECRET):
    e = lambda d: base64.urlsafe_b64encode(json.dumps(d, separators=(",", ":")).encode()).rstrip(b"=").decode()
    si = e({"alg": alg, "kid": "1", "typ": "JWT"}) + "." + e(payload)
    sig = b"" if alg == "none" else hmac.new(key, si.encode(), hashlib.sha256).digest()
    return si + "." + base64.urlsafe_b64encode(sig).rstrip(b"=").decode()


# ---------- CRC32C (section 6) ----------
_T = []
for i in range(256):
    c = i
    for _ in range(8):
        c = (c >> 1) ^ 0x82F63B78 if c & 1 else c >> 1
    _T.append(c)


def crc32c(b):
    c = 0xFFFFFFFF
    for x in b:
        c = _T[(c ^ x) & 0xFF] ^ (c >> 8)
    return c ^ 0xFFFFFFFF


def goog(b):
    return "crc32c=" + base64.b64encode(struct.pack(">I", crc32c(b))).decode()


ROOT_EXAMPLE = b'{"generation":1,"hash":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855","schemaVersion":3}'
# Self-check against the spec examples. If these fail, the test is wrong, not the server.
assert crc32c(b"123456789") == 0xE3069283
assert goog(b"3\n") == "crc32c=7irl8A==", goog(b"3\n")
assert goog(ROOT_EXAMPLE) == "crc32c=+9fU5Q==", goog(ROOT_EXAMPLE)


# ---------- websocket (RFC 6455, client side, minimal) ----------
class WS:
    def __init__(self, token):
        self.s = socket.create_connection(("127.0.0.1", PORT), timeout=5)
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall(("GET /notifications/ws/json/1 HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\n"
                        "Connection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n"
                        "Origin: https://evil.example\r\nAuthorization: Bearer %s\r\n\r\n" % (CLOUD, key, token)).encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            d = self.s.recv(4096)
            if not d:
                break
            buf += d
        head, _, self.buf = buf.partition(b"\r\n\r\n")
        self.status = head.split(b"\r\n")[0].decode(errors="replace")
        want = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest())
        self.accept_ok = want.lower() in head.lower()

    def _n(self, n):
        while len(self.buf) < n:
            d = self.s.recv(65536)
            if not d:
                raise EOFError("ws closed")
            self.buf += d
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def recv(self, timeout):
        """Next text frame payload, or None on timeout. Skips ping/pong."""
        end = time.time() + timeout
        while True:
            left = end - time.time()
            if left <= 0:
                return None
            self.s.settimeout(left)
            try:
                b0, b1 = self._n(2)
                ln = b1 & 0x7F
                if ln == 126:
                    ln = struct.unpack(">H", self._n(2))[0]
                elif ln == 127:
                    ln = struct.unpack(">Q", self._n(8))[0]
                mask = self._n(4) if b1 & 0x80 else None
                data = self._n(ln)
            except socket.timeout:
                return None
            if mask:
                data = bytes(x ^ mask[i % 4] for i, x in enumerate(data))
            op = b0 & 0x0F
            if op == 1:
                return data
            if op == 8:
                raise EOFError("ws close frame")

    def close(self):
        self.s.close()


# ---------- fixtures ----------
def tiny_pdf():
    objs = [b"<</Type/Catalog/Pages 2 0 R>>", b"<</Type/Pages/Kids[3 0 R]/Count 1>>",
            b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>"]
    out = bytearray(b"%PDF-1.4\n")
    offs = []
    for i, o in enumerate(objs, 1):
        offs.append(len(out))
        out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    x = len(out)
    out += b"xref\n0 4\n0000000000 65535 f \n" + b"".join(b"%010d 00000 n \n" % o for o in offs)
    out += b"trailer\n<</Size 4/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF\n" % x
    return bytes(out)


def multipart(fields, files):
    bnd = "----rmshelfconf" + uuid.uuid4().hex
    b = bytearray()
    for k, v in fields:
        b += ('--%s\r\nContent-Disposition: form-data; name="%s"\r\n\r\n%s\r\n' % (bnd, k, v)).encode()
    for k, fn, ct, data in files:
        b += ('--%s\r\nContent-Disposition: form-data; name="%s"; filename="%s"\r\nContent-Type: %s\r\n\r\n'
              % (bnd, k, fn, ct)).encode() + data + b"\r\n"
    b += ("--%s--\r\n" % bnd).encode()
    return bytes(b), {"Content-Type": "multipart/form-data; boundary=" + bnd}


def parse_index(text):
    lines = [l for l in text.split("\n") if l]
    schema = lines[0]
    ents = lines[1:]
    if schema == "4":
        ents = ents[1:]
    return schema, [dict(zip(("hash", "type", "name", "subfiles", "size"), [f for f in l.split(":") if f])) for l in ents]


def index_hash(entries):
    return hashlib.sha256(b"".join(bytes.fromhex(e["hash"]) for e in sorted(entries, key=lambda e: e["name"].encode()))).hexdigest()


# ---------- shared state ----------
S = {}


def register(email, pw):
    return req("POST", "/ui/api/register", {"email": email, "password": pw})


def login(email, pw):
    st, r, d = req("POST", "/ui/api/login", {"email": email, "password": pw})
    return st, r, d


def cookie_hdr(r):
    sc = r.getheader("Set-Cookie") or ""
    return sc, {"Cookie": sc.split(";")[0]} if sc else {}


def newcode(ck):
    st, r, d = req("GET", "/ui/api/newcode", headers=ck)
    return st, jl(d)


def pair(code, devid):
    return req("POST", "/token/json/2/device/new", {"code": code, "deviceDesc": "remarkable", "deviceID": devid})


def user_token(devtok):
    st, r, d = req("POST", "/token/json/2/user/new", headers=bearer(devtok))
    return d.decode() if st == 200 else None


# ---------- sections ----------
def t_discovery():
    st, r, d = req("GET", "/discovery/v1/endpoints")
    check("discovery endpoints: 200 {notifications,webapp}=CloudHost, no mqttbroker", st == 200 and jl(d) == {"notifications": CLOUD, "webapp": CLOUD}, (st, d))
    st, r, d = req("GET", "/discovery/v1/webapp")
    check("discovery webapp: {Host,Status:OK}", st == 200 and jl(d) == {"Host": CLOUD, "Status": "OK"}, (st, d))
    st, r, d = req("GET", "/service/json/1/document-storage")
    check("service locator: literal local.appspot.com", st == 200 and jl(d) == {"Host": "local.appspot.com", "Status": "OK"}, (st, d))
    st, r, d = req("GET", "/service/json/1/blob-storage")
    check("service locator blob-storage: https://local.appspot.com", st == 200 and jl(d) == {"Host": "https://local.appspot.com", "Status": "OK"}, (st, d))
    st, r, d = req("GET", "/health")
    check("health: 200 text/plain", st == 200 and (r.getheader("Content-Type") or "").startswith("text/plain"), (st, r.getheader("Content-Type")))


def t_register_login():
    S["u1"], S["u2"] = "alice@example.com", "bob@example.com"
    st, r, d = register(S["u1"], "pw-alice-1")
    j = jl(d) or {}
    check("register first user: 200, isAdmin true", st == 200 and j.get("isAdmin") is True, (st, d))
    st, r, d = register(S["u1"], "pw-alice-1")
    check("register duplicate: 400 {error:already taken}", st == 400 and jl(d) == {"error": "already taken"}, (st, d))
    st, r, d = register(S["u2"], "pw-bob-1")
    check("register second user: 200", st == 200, (st, d))
    if LAN_IP:
        try:
            st, r, d = req("POST", "/ui/api/register", {"email": "eve@example.com", "password": "x"}, host=LAN_IP)
            check("register from non-loopback peer: 403 {error:Registrations are closed}", st == 403 and jl(d) == {"error": "Registrations are closed"}, (st, d))
        except OSError as e:
            print("# skip: non-loopback register (server not reachable on %s: %s)" % (LAN_IP, e))
    st, r, d = login(S["u1"], "wrong")
    check("login bad password: 401", st == 401, (st, d))
    st, r, d = req("POST", "/ui/api/login", b"{not json", {"Content-Type": "application/json"})
    check("login bad JSON: 400", st == 400, (st, d))
    for u, pw, role in (("u1", "pw-alice-1", "Admin"), ("u2", "pw-bob-1", "User")):
        st, r, d = login(S[u], pw)
        tok = d.decode()
        sc, ck = cookie_hdr(r)
        S[u + "ck"], S[u + "web"] = ck, tok
        check("login %s: 200 text/plain JWT" % u, st == 200 and (r.getheader("Content-Type") or "").startswith("text/plain") and tok.count(".") == 2, (st, r.getheader("Content-Type"), d[:80]))
        low = sc.lower()
        check("login %s: cookie HttpOnly, SameSite=Strict, Path=/, holds the JWT" % u,
              "httponly" in low and "samesite=strict" in low and "path=/" in low and tok in sc, sc)
        h, p, ok = jwt_parts(tok)
        check("web token %s: HS256 signed with JWT_SECRET_KEY" % u, ok and h.get("alg") == "HS256", h)
        check("web token %s: aud [web], UserID, Roles [%s], exp ~24h" % (u, role),
              p.get("aud") == ["web"] and p.get("UserID") == S[u] and p.get("Roles") == [role]
              and abs(p.get("exp", 0) - time.time() - 86400) < 300, p)
    st, r, d = req("HEAD", "/ui/api/", headers=S["u1ck"])
    check("HEAD /ui/api/ with cookie: 200", st == 200, st)
    st, r, d = req("HEAD", "/ui/api/", headers=bearer(S["u1web"]))
    check("HEAD /ui/api/ with Bearer: 200", st == 200, st)


def t_pairing():
    ck = S["u1ck"]
    st, c1 = newcode(ck)
    check("newcode: 200 JSON string ^[a-z]{8}$", st == 200 and isinstance(c1, str) and re.fullmatch(r"[a-z]{8}", c1), (st, c1))
    st, c2 = newcode(ck)
    check("newcode again: new different code", st == 200 and isinstance(c2, str) and c2 != c1, (c1, c2))
    st, r, d = pair(c1, "RM110-111-00001")
    check("pair with replaced (first) code: 400 empty", st == 400 and d == b"", (st, d))
    st, r, d = req("POST", "/token/json/2/device/new", b"nope", {"Content-Type": "application/json"})
    check("pair bad JSON: 400 Error JSON", st == 400 and isinstance(jl(d), dict) and "error" in jl(d), (st, d))
    st, r, d = pair(c2.upper(), "RM110-111-00001")
    tok = d.decode()
    check("pair with uppercased code: 200 text/plain, body is bare JWT", st == 200 and (r.getheader("Content-Type") or "").startswith("text/plain")
          and tok.count(".") == 2 and not tok.startswith('"') and not tok.endswith("\n"), (st, r.getheader("Content-Type"), d[:60]))
    st, r, d = pair(c2, "RM110-111-00002")
    check("pair reuse of consumed code: 400", st == 400, (st, d))
    h, p, ok = jwt_parts(tok)
    check("device token header {alg:HS256,kid:1,typ:JWT}, valid signature", ok and h == {"alg": "HS256", "kid": "1", "typ": "JWT"}, h)
    check("device token claims: aud=api, auth0-userid, device-id/desc, no exp", p.get("aud") == "api" and p.get("auth0-userid") == S["u1"]
          and p.get("device-id") == "RM110-111-00001" and p.get("device-desc") == "remarkable" and "exp" not in p, p)
    S["d1"] = tok
    st, r, d = req("POST", "/token/json/2/user/new", headers=bearer(tok))
    ut = d.decode()
    check("user/new: 200 text/plain JWT", st == 200 and (r.getheader("Content-Type") or "").startswith("text/plain") and ut.count(".") == 2, (st, d[:60]))
    h, p, ok = jwt_parts(ut)
    S["t1"] = ut
    check("user token: valid HS256 signature, kid 1", ok and h.get("alg") == "HS256" and h.get("kid") == "1", h)
    check("user token: no aud", "aud" not in p, p.get("aud"))
    check("user token: version == 10", p.get("version") == 10, p.get("version"))
    sc = (p.get("scopes") or "").split(" ")
    check("user token: scopes start intgr .. docedit, contain sync:tortoise, no sync:default",
          sc[:1] == ["intgr"] and "docedit" in sc and "sync:tortoise" in sc and "sync:default" not in sc, p.get("scopes"))
    prof = p.get("auth0-profile") or {}
    check("user token: auth0-profile.UserID == sub == email, Email '<email> (via ...)'",
          prof.get("UserID") == S["u1"] == p.get("sub") and str(prof.get("Email", "")).startswith(S["u1"] + " (via "), p)
    check("user token: exp == iat+3h, nbf, iss 'rM WebApp', device-id", p.get("exp", 0) - p.get("iat", 0) == 10800 and "nbf" in p
          and p.get("iss") == "rM WebApp" and p.get("device-id") == "RM110-111-00001", p)
    try:
        j = base64.b64decode(p.get("jti", ""))
        jok = len(p["jti"]) == 12 and j[:3] == b"rM-" and j[-2:] == b"/E" and len(j) == 8
    except Exception:
        jok = False
    check("user token: jti = b64('rM-'+3 bytes+'/E')", jok, p.get("jti"))
    st, r, d = req("POST", "/token/json/2/user/new", headers=bearer("x.y.z"))
    check("user/new with bad device token: 401", st == 401, st)
    st, r, d = req("POST", "/token/json/2/user/new", headers=bearer(ut))
    check("user/new with a user token (not a device token): 401", st == 401, st)


def t_auth():
    t = S["t1"]
    st, r, d = req("GET", "/sync/v4/root")
    check("device route no auth: 401 text/plain 'Unauthorized'", st == 401 and (r.getheader("Content-Type") or "").startswith("text/plain") and d.strip() == b"Unauthorized", (st, r.getheader("Content-Type"), d))
    _, p, _ = jwt_parts(t)
    p9 = dict(p, version=9)
    st, r, d = req("GET", "/sync/v3/root", headers=bearer(jwt_make(p9)))
    check("user token with version 9 (validly signed): 401", st == 401, st)
    st, r, d = req("GET", "/sync/v3/root", headers=bearer(jwt_make(p, alg="none")))
    check("user token with alg none: 401", st == 401, st)
    st, r, d = req("GET", "/sync/v3/root", headers=bearer(jwt_make(p, key=b"wrong-key")))
    check("user token with wrong key: 401", st == 401, st)
    st, r, d = req("GET", "/sync/v3/root", headers=bearer(jwt_make(dict(p, exp=int(time.time()) - 600))))
    check("user token expired 10 min ago: 401", st == 401, st)
    st, r, d = req("GET", "/sync/v3/root", headers=bearer(jwt_make(dict(p, exp=int(time.time()) - 5))))
    check("user token expired 5 s ago: 401 (P 2.2: golang-jwt v4, no leeway)", st == 401, st)
    st, r, d = req("GET", "/sync/v3/root", headers=bearer(S["d1"]))
    check("device token on sync route: 401", st == 401, st)
    st, r, d = req("GET", "/sync/v3/root", headers={"Authorization": "Whatever " + t})
    check("any auth scheme word accepted (split on space)", st in (200, 404), st)
    for m, path in (("GET", "/ui/api/documents"), ("HEAD", "/ui/api/"), ("GET", "/ui/api/newcode"),
                    ("POST", "/ui/api/folders"), ("PUT", "/ui/api/documents"), ("DELETE", "/ui/api/documents/x")):
        st, r, d = req(m, path, {} if m in ("POST", "PUT") else None)
        check("UI %s %s without auth: 401" % (m, path), st == 401, st)
    st, r, d = req("GET", "/ui/api/documents", headers=bearer(t))
    check("UI with a device user token: 401", st == 401, st)


def t_v3_root():
    t = bearer(S["t1"])
    st, r, d = req("GET", "/sync/v3/root", headers=t)
    check("v3 GET root on new account: 404 {message:root not found}", st == 404 and jl(d) == {"message": "root not found"}, (st, d))
    h1, h2 = hashlib.sha256(b"a").hexdigest(), hashlib.sha256(b"b").hexdigest()
    st, r, d = req("PUT", "/sync/v3/root", {"hash": h1, "broadcast": False}, t)
    check("v3 PUT root without generation on new account: 200 {generation:1,hash}", st == 200 and jl(d) == {"generation": 1, "hash": h1}, (st, d))
    st, r, d = req("PUT", "/sync/v3/root", {"generation": 0, "hash": h2, "broadcast": False}, t)
    check("v3 PUT root stale generation 0: 412", st == 412, (st, d))
    st, r, d = req("PUT", "/sync/v3/root", {"generation": 5, "hash": h2, "broadcast": False}, t)
    check("v3 PUT root future generation 5: 412", st == 412, (st, d))
    st, r, d = req("PUT", "/sync/v3/root", {"generation": 1, "hash": h2, "broadcast": False}, t)
    check("v3 PUT root current generation: 200 gen 2, echoes hash", st == 200 and jl(d) == {"generation": 2, "hash": h2}, (st, d))
    st, r, d = req("GET", "/sync/v3/root", headers=t)
    check("v3 GET root: {generation:2,hash}, no x-goog-hash", st == 200 and jl(d) == {"generation": 2, "hash": h2} and not r.getheader("x-goog-hash"), (st, d, r.getheader("x-goog-hash")))
    st, r, d = req("PUT", "/sync/v3/root", b"{bad", {**t, "Content-Type": "application/json"})
    check("v3 PUT root bad JSON: 400", st == 400, st)
    st, r, d = req("PUT", "/sync/v3/files/root", b"x", {**t, "Content-Type": "application/octet-stream"})
    check("PUT /sync/v3/files/root: 400 (reserved name)", st == 400, st)
    st, r, d = req("GET", "/sync/v3/root", headers=t)
    check("root unchanged after files/root attempt", jl(d) == {"generation": 2, "hash": h2}, d)


def t_bob_devices():
    for n in ("A", "B"):
        st, c = newcode(S["u2ck"])
        st, r, d = pair(c, "RM110-222-0000" + n)
        S["d2" + n] = "RM110-222-0000" + n
        S["t2" + n] = user_token(d.decode()) if st == 200 else None
    check("bob: two devices paired, user tokens issued", S["t2A"] and S["t2B"])


def t_v4_root_new():
    t = bearer(S["t2A"])
    st, r, d = req("GET", "/sync/v4/root", headers=t)
    check("v4 GET root on new account: 200 creates empty root", st == 200, (st, d))
    check("v4 root body exact bytes {generation:1,hash:e3b0..,schemaVersion:3}", d == ROOT_EXAMPLE, d)
    check("v4 root Content-Type application/json", (r.getheader("Content-Type") or "").startswith("application/json"), r.getheader("Content-Type"))
    check("v4 root x-goog-hash = crc32c of the body bytes", r.getheader("x-goog-hash") == goog(d), (r.getheader("x-goog-hash"), goog(d)))
    st, r, d2 = req("GET", "/sync/v4/root", headers=t)
    check("v4 GET root again: same generation (no second create)", jl(d2) == jl(d), d2)
    st, r, d = req("GET", "/sync/v3/files/" + E3B0, headers=t)
    check("empty root blob e3b0 = '3\\n', x-goog-hash crc32c=7irl8A==", st == 200 and d == b"3\n" and r.getheader("x-goog-hash") == "crc32c=7irl8A==", (st, d, r.getheader("x-goog-hash")))
    st, r, d = req("GET", "/sync/v3/root", headers=t)
    check("v3 GET root after v4 create: {generation:1,hash:e3b0}", jl(d) == {"generation": 1, "hash": E3B0}, (st, d))


def t_blobs():
    t = bearer(S["t2A"])
    data = os.urandom(3000) + b"\x00\xff\r\n"
    hx = hashlib.sha256(data).hexdigest()
    st, r, d = req("PUT", "/sync/v3/files/" + hx, data, {**t, "rm-filename": "%s.pdf" % uuid.uuid4(), "x-goog-hash": goog(data), "Content-Type": "application/octet-stream"})
    check("blob PUT with rm-filename + x-goog-hash: 200", st == 200, (st, d))
    st, r, d = req("GET", "/sync/v3/files/" + hx, headers=t)
    check("blob GET: byte-identical", st == 200 and d == data, (st, len(d)))
    check("blob GET: application/octet-stream, Content-Length", (r.getheader("Content-Type") or "").startswith("application/octet-stream") and r.getheader("Content-Length") == str(len(data)), (r.getheader("Content-Type"), r.getheader("Content-Length")))
    check("blob GET: x-goog-hash crc32c big-endian base64", r.getheader("x-goog-hash") == goog(data), (r.getheader("x-goog-hash"), goog(data)))
    st, r, d = req("GET", "/sync/v3/files/" + hashlib.sha256(b"nope").hexdigest(), headers=t)
    check("blob GET unknown: 404", st == 404, st)
    st, r, d = req("GET", "/sync/v3/files/" + hx, headers=bearer(S["t1"]))
    check("blob is per user: other user gets 404", st == 404, st)
    miss = hashlib.sha256(b"missing").hexdigest()
    st, r, d = req("POST", "/sync/v3/check-files", {"filename": "x", "files": [hx, miss, E3B0], "reason": "test"}, t)
    check("check-files: real list {missingFiles:[missing only]}", st == 200 and jl(d) == {"missingFiles": [miss]}, (st, d))
    st, r, d = req("POST", "/sync/v3/check-files", b"{bad", {**t, "Content-Type": "application/json"})
    check("check-files bad JSON: 400 Error JSON", st == 400 and isinstance(jl(d), dict) and "error" in jl(d), (st, d))
    st, r, d = req("GET", "/sync/v3/missing", headers=t)
    check("missing: 200 {hashes:null|[]}", st == 200 and jl(d) in ({"hashes": None}, {"hashes": []}), (st, d))


def ws_expect(trigger, label, want_src=None, expect=True):
    ws = WS(S["t2A"])
    try:
        if not check("ws %s: 101 upgrade, valid Sec-WebSocket-Accept, any Origin" % label, ws.status.split(" ")[1:2] == ["101"] and ws.accept_ok, ws.status):
            return
        time.sleep(0.3)
        resp = trigger()
        frame = ws.recv(5 if expect else 1.5)
        if not expect:
            check("ws %s: no message to the source device" % label, frame is None, frame)
            return
        m = jl(frame or b"") or {}
        check("ws %s: one SyncComplete frame received" % label, m.get("message", {}).get("attributes", {}).get("event") == "SyncComplete", frame)
        msg = m.get("message", {})
        a = msg.get("attributes", {})
        check("ws %s: shape {message:{attributes,messageid}} only, no extra keys" % label,
              set(m) == {"message"} and set(msg) == {"attributes", "messageid"}
              and set(a) == {"auth0UserID", "event", "sourceDeviceDesc", "sourceDeviceID"}, m)
        check("ws %s: auth0UserID, sourceDeviceDesc '', messageid decimal ns" % label,
              a.get("auth0UserID") == S["u2"] and a.get("sourceDeviceDesc") == "" and re.fullmatch(r"\d{18,20}", str(msg.get("messageid"))), m)
        if want_src == "uuid":
            check("ws %s: sourceDeviceID is a random UUID" % label, re.fullmatch(r"[0-9a-f-]{36}", str(a.get("sourceDeviceID", ""))) is not None and a.get("sourceDeviceID") not in (S["d2A"], S["d2B"]), a)
        elif want_src:
            check("ws %s: sourceDeviceID = caller device" % label, a.get("sourceDeviceID") == want_src, a)
        if resp is not None:
            check("ws %s: response id == messageid" % label, resp.get("id") == msg.get("messageid"), (resp, msg.get("messageid")))
    finally:
        ws.close()


def t_ws():
    tB = bearer(S["t2B"])
    st, r, d = req("GET", "/notifications/ws/json/1")
    check("ws without token: 401", st == 401, st)

    def sync_complete(tok):
        def f():
            st, r, d = req("POST", "/sync/v2/sync-complete", {"generation": 6}, tok)
            j = jl(d) or {}
            check("sync-complete: 200 {id:str, generation:0}", st == 200 and set(j) == {"id", "generation"} and j.get("generation") == 0 and isinstance(j.get("id"), str), (st, d))
            return j
        return f
    ws_expect(sync_complete(tB), "sync-complete from B", S["d2B"])
    ws_expect(sync_complete(bearer(S["t2A"])), "sync-complete from A itself", expect=False)

    def put_root():
        st, r, d = req("GET", "/sync/v3/root", headers=tB)
        cur = jl(d)
        st, r, d = req("PUT", "/sync/v3/root", {"generation": cur["generation"], "hash": cur["hash"], "broadcast": True}, tB)
        check("v3 PUT root broadcast: 200 gen+1", st == 200 and (jl(d) or {}).get("generation") == cur["generation"] + 1, (st, d))
    ws_expect(put_root, "PUT root broadcast from B", S["d2B"])
    st, r, d = req("POST", "/sync/v2/sync-complete", b"{bad", {**tB, "Content-Type": "application/json"})
    check("sync-complete bad JSON: 400 Error JSON", st == 400 and "error" in (jl(d) or {}), (st, d))


def tree():
    st, r, d = req("GET", "/ui/api/documents", headers=S["u2ck"])
    return st, jl(d)


def find(nodes, did):
    for n in nodes or []:
        if n.get("id") == did:
            return n, nodes
        hit = find(n.get("children"), did)
        if hit[0]:
            return hit
    return None, None


def gen2():
    st, r, d = req("GET", "/sync/v4/root", headers=bearer(S["t2A"]))
    return jl(d)


def blob(h):
    st, r, d = req("GET", "/sync/v3/files/" + h, headers=bearer(S["t2A"]))
    return d if st == 200 else None


def doc_files(docid):
    """Root index -> doc index -> {name: bytes}. Also checks hashes on the way."""
    root = gen2()
    schema, ents = parse_index(blob(root["hash"]).decode())
    check("root index: schema 3 or 4, sorted by name, hash = sha256(raw hashes) (7.4)",
          schema in ("3", "4") and [e["name"] for e in ents] == sorted((e["name"] for e in ents), key=str.encode)
          and index_hash(ents) == root["hash"], (schema, ents, root))
    line = [e for e in ents if e["name"] == docid]
    if not check("root index has doc line %s with type 80000000" % docid[:8], len(line) == 1 and line[0]["type"] == "80000000", ents):
        return {}
    e = line[0]
    s2, files = parse_index(blob(e["hash"]).decode())
    out = {f["name"]: blob(f["hash"]) for f in files}
    check("doc index: sorted, named by 7.4, subfiles/size match, every file blob = sha256 of its bytes",
          [f["name"] for f in files] == sorted((f["name"] for f in files), key=str.encode) and index_hash(files) == e["hash"]
          and int(e["subfiles"]) == len(files) and int(e["size"]) == sum(int(f["size"]) for f in files)
          and all(out[f["name"]] is not None and hashlib.sha256(out[f["name"]]).hexdigest() == f["hash"] and len(out[f["name"]]) == int(f["size"]) for f in files),
          (e, files))
    return out


MD_KEYS = ["visibleName", "type", "parent", "createdTime", "lastModified", "lastOpened", "lastOpenedPage", "version",
           "pinned", "synced", "modified", "deleted", "metadatamodified"]


def t_ui_docs():
    ck = S["u2ck"]
    st, t0 = tree()
    check("tree on empty account: {Entries:[],Trash:[]} (arrays, not null)", st == 200 and t0 == {"Entries": [], "Trash": []}, (st, t0))
    pdf = tiny_pdf()
    g0 = gen2()["generation"]
    body, h = multipart([("parent", "root")], [("file", "tiny.pdf", "application/pdf", pdf)])
    st, r, d = req("POST", "/ui/api/documents/upload", body, {**ck, **h})
    check("upload PDF: 200 JSON array", st == 200 and isinstance(jl(d), list), (st, d))
    st, t1 = tree()
    docs = [n for n in (t1 or {}).get("Entries", []) if not n.get("isFolder")]
    check("tree after upload: one doc at top level", st == 200 and len(docs) == 1, t1)
    if not docs:
        return
    doc = docs[0]
    did = doc["id"]
    S["pdfid"] = did
    check("tree doc keys: id,name,type=pdf,lastModified RFC3339,size number>0",
          doc.get("name") in ("tiny", "tiny.pdf") and doc.get("type") == "pdf" and isinstance(doc.get("size"), int) and doc["size"] > 0
          and re.match(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d", str(doc.get("lastModified"))) and not doc.get("isFolder"), doc)
    check("doc id is lowercase UUID v4", re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", did) is not None, did)
    check("upload bumps root generation by exactly 1", gen2()["generation"] == g0 + 1, (g0, gen2()))
    f = doc_files(did)
    check("doc has exactly .content, .metadata, .pdf", sorted(f) == sorted([did + ".content", did + ".metadata", did + ".pdf"]), list(f))
    check("stored .pdf is byte-identical to the upload", f.get(did + ".pdf") == pdf, len(f.get(did + ".pdf") or b""))
    md = jl(f.get(did + ".metadata") or b"") or {}
    check(".metadata: compact JSON, key order 12.1, DocumentType, parent '', version 1, times ms strings",
          list(md) == MD_KEYS and f.get(did + ".metadata") == json.dumps(md, separators=(",", ":")).encode() and md.get("type") == "DocumentType"
          and md.get("parent") == "" and md.get("version") == 1 and re.fullmatch(r"\d{13}", str(md.get("createdTime"))) is not None, f.get(did + ".metadata"))
    check(".content: JSON with fileType pdf", (jl(f.get(did + ".content") or b"") or {}).get("fileType") == "pdf", f.get(did + ".content"))
    st, r, d = req("GET", "/ui/api/documents/" + did, headers=ck)
    check("GET document default type=pdf: 200 PDF bytes", st == 200 and d.startswith(b"%PDF"), (st, d[:20]))
    st, r, d = req("GET", "/ui/api/documents/%s?type=rmdoc" % did, headers=ck)
    cd = r.getheader("Content-Disposition") or ""
    names = []
    try:
        names = zipfile.ZipFile(io.BytesIO(d)).namelist()
    except Exception:
        pass
    check("GET ?type=rmdoc: zip of entries, Content-Disposition attachment filename=<id>.rmdoc",
          st == 200 and sorted(names) == sorted(f) and 'filename="%s.rmdoc"' % did in cd and cd.startswith("attachment"), (st, cd, names))

    # .rmdoc duplicate
    rid = str(uuid.uuid4())
    zb = io.BytesIO()
    with zipfile.ZipFile(zb, "w") as z:
        z.writestr(rid + ".metadata", json.dumps({"visibleName": "Note", "type": "DocumentType", "parent": "", "lastModified": "1764759600123", "version": 1}))
        z.writestr(rid + ".content", json.dumps({"fileType": "notebook", "pages": []}))
        z.writestr(rid + "/", b"")
    body, h = multipart([("parent", "root")], [("file", "note.rmdoc", "application/octet-stream", zb.getvalue())])
    st, r, d = req("POST", "/ui/api/documents/upload", body, {**ck, **h})
    check("upload .rmdoc: 200", st == 200, (st, d))
    st, r, d = req("POST", "/ui/api/documents/upload", body, {**ck, **h})
    j = jl(d) or {}
    check("upload same .rmdoc again: 409 {error, docId}", st == 409 and isinstance(j.get("error"), str) and j.get("docId") == rid, (st, d))
    st, t2 = tree()
    n, _ = find(t2.get("Entries"), rid)
    check("rmdoc in tree as notebook named Note", n is not None and n.get("type") == "notebook" and n.get("name") == "Note", n)
    if n:
        f2 = doc_files(rid)
        check("rmdoc: directory entries skipped", not any(k.endswith("/") for k in f2), list(f2))
    body, h = multipart([("parent", "root")], [("file", "x.txt", "text/plain", b"hi")])
    st, r, d = req("POST", "/ui/api/documents/upload", body, {**ck, **h})
    check("upload .txt: non-2xx JSON {error}", st >= 400 and "error" in (jl(d) or {}), (st, d))

    # folder, rename, move, trash, delete
    g = gen2()["generation"]
    st, r, d = req("POST", "/ui/api/folders", {"name": "Books", "parentId": ""}, ck)
    fj = jl(d) or {}
    fid = fj.get("id")
    check("POST folders: 200 JSON {id, name}", st == 200 and isinstance(fid, str) and fj.get("name") == "Books", (st, d))
    check("folder create bumps generation", gen2()["generation"] == g + 1, gen2())
    st, t3 = tree()
    n, _ = find(t3.get("Entries"), fid)
    check("tree folder: isFolder true, children array, lastModified", n is not None and n.get("isFolder") is True and isinstance(n.get("children"), list) and "lastModified" in n, n)
    check("tree order: folders first", (t3.get("Entries") or [{}])[0].get("isFolder") is True, [e.get("name") for e in t3.get("Entries", [])])
    fm = jl(doc_files(fid).get(fid + ".metadata") or b"") or {}
    check("folder .metadata: CollectionType, only file", fm.get("type") == "CollectionType", fm)
    st, r, d = req("PUT", "/ui/api/documents", {"documentId": did, "name": "Renamed", "parentId": fid}, ck)
    check("PUT documents rename+move: 200", st == 200, (st, d))
    st, t4 = tree()
    n, sib = find(t4.get("Entries"), did)
    fnode, _ = find(t4.get("Entries"), fid)
    check("tree: doc renamed and inside folder", n is not None and n.get("name") == "Renamed" and fnode and any(c.get("id") == did for c in fnode.get("children") or []), t4)
    md = jl(doc_files(did).get(did + ".metadata") or b"") or {}
    check(".metadata after move: parent=folder, visibleName, version 2, key order kept", md.get("parent") == fid and md.get("visibleName") == "Renamed" and md.get("version") == 2 and list(md) == MD_KEYS, md)
    st, r, d = req("PUT", "/ui/api/documents", {"documentId": did, "name": "Renamed", "parentId": "trash"}, ck)
    st2, t5 = tree()
    check("move to trash: 200 and doc listed in Trash", st == 200 and any(x.get("id") == did for x in t5.get("Trash", [])) and find(t5.get("Entries"), did)[0] is None, (st, t5))
    st, r, d = req("PUT", "/ui/api/documents", {"documentId": "nope", "name": "x", "parentId": ""}, ck)
    check("PUT documents unknown id: non-2xx", st >= 400, st)

    def del_folder():
        st, r, d = req("DELETE", "/ui/api/documents/" + fid, headers=ck)
        check("DELETE folder: 200", st == 200, (st, d))
        return None
    ws_expect(del_folder, "after UI delete", want_src="uuid")
    st, t6 = tree()
    check("deleted folder gone from tree", find(t6.get("Entries"), fid)[0] is None and find(t6.get("Trash"), fid)[0] is None, t6)
    root = gen2()
    _, ents = parse_index(blob(root["hash"]).decode())
    check("deleted folder line removed from root index", all(e["name"] != fid for e in ents), ents)


def t_misc_ui():
    st, r, d = req("GET", "/ui/api/logout")
    check("logout: 200, clears cookie (Max-Age<=0 or expired)", st == 200 and re.search(r"max-age=(-1|0)|expires=thu, 01 jan 1970", (r.getheader("Set-Cookie") or "").lower()) is not None, (st, r.getheader("Set-Cookie")))
    st, r, d = req("POST", "/token/json/2/device/delete", headers=bearer(S["d1"]))
    check("device/delete: 204", st == 204, st)
    st, r, d = req("POST", "/token/json/3/device/delete", headers={})
    check("device/delete v3 without token: 401", st == 401, st)


for fn in (t_discovery, t_register_login, t_pairing, t_auth, t_v3_root, t_bob_devices, t_v4_root_new, t_blobs, t_ws, t_ui_docs, t_misc_ui):
    section(fn)
check("every /ui/api non-2xx response has a Content-Type header", not NO_CT, "; ".join(NO_CT))
print("1..%d" % N)
print("# %d passed, %d failed" % (N - len(FAILS), len(FAILS)))
sys.exit(1 if FAILS else 0)
