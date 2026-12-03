# Conformance test

`scripts/conformance.sh` is a black-box test of the device protocol and the UI API. It is
written from [PROTOCOL.md](PROTOCOL.md) and [UI_API.md](UI_API.md) only, not from the Rust
code, so it catches drift between the spec and the server.

```sh
scripts/conformance.sh                      # BIN=target/debug/rmshelf PORT=3111
BIN=target/release/rmshelf WORK=/tmp/x scripts/conformance.sh
```

It copies the binary to `WORK`, starts it with a fresh `DATADIR`, `JWT_SECRET_KEY` and
`STORAGE_URL=https://cloud.test`, runs `scripts/lib/conformance.py` (python3 stdlib), and
prints TAP lines. Exit code 1 on any `not ok`. It waits up to `WAIT` s (default 900) for
the binary to exist.

## Spec section → tests

| Spec | Tests (`t_*` in conformance.py) |
|---|---|
| P 2.1 Auth header | `t_auth`: no header → 401 `text/plain` `Unauthorized`; any scheme word accepted |
| P 2.2 JWT signing | `t_auth`: `alg:none`, wrong key, expired 10 min and 5 s ago (no leeway) → 401; header `{alg:HS256,kid:"1",typ:JWT}` checked in `t_pairing` |
| P 2.3 Token kinds | `t_auth`/`t_pairing`: device token on sync route → 401; user token on `user/new` → 401; device user token on `/ui/api` → 401 |
| P 2.4 Device token | `t_pairing`: `aud:"api"`, `auth0-userid`, `device-id`, `device-desc`, no `exp`, signature |
| P 2.5 User token | `t_pairing`: no `aud`, `version:10`, scopes order and `sync:tortoise`, `sub`, `Email`, `exp=iat+3h`, `iss`, `jti` shape; `t_auth`: `version:9` → 401 |
| P 3.1 Pairing code | `t_pairing`: `^[a-z]{8}$`, second code replaces first, single use (TTL not tested) |
| P 3.2 device/new | `t_pairing`: bad JSON → 400 Error JSON, bad code → 400 empty, uppercase accepted, bare JWT `text/plain` |
| P 3.3 user/new | `t_pairing`: 200 `text/plain` JWT; bad token → 401 |
| P 3.4 device/delete | `t_misc_ui`: v2 → 204, v3 without token → 401 |
| P 4 Discovery | `t_discovery`: endpoints (no `mqttbroker`), webapp, service locator literal, blob-storage, health |
| P 5 / 5.1 Websocket | `t_ws`: 101 + valid accept with foreign Origin, no token → 401, fan-out skips source device, exact `SyncComplete` keys, `messageid` == response `id` |
| P 6 CRC32C | self-check on the 3 spec examples; `x-goog-hash` on v3 files and v4 root |
| P 7.1 Blobs | `t_blobs`: PUT with `rm-filename`, GET byte-identical, per-user isolation, unknown → 404 |
| P 7.2–7.4 Index format/order/hash | `doc_files()`: root and doc index sorted, named by sha256 of raw hashes, subfiles and size match, each file blob = sha256 |
| P 7.5 CAS | `t_v3_root`: PUT without generation on new account, stale and future generation → 412, current → +1 |
| P 7.6 / 8.1 v4 root create | `t_v4_root_new`: exact body bytes, `application/json`, `x-goog-hash`, idempotent, blob e3b0 = `3\n` |
| P 8.2 v3 GET root | `t_v3_root`: 404 `{"message":"root not found"}`, then 200 without `x-goog-hash` |
| P 8.3 v3 PUT root | `t_v3_root`: echo, bad JSON → 400; `t_ws`: `broadcast:true` → SyncComplete |
| P 8.4 / 8.5 files | `t_blobs`; `t_v3_root`: PUT `files/root` → 400, root unchanged |
| P 8.6 check-files | `t_blobs`: real missing list, bad JSON → 400 Error JSON |
| P 8.7 missing | `t_blobs`: `{"hashes":null}` or `[]` |
| P 8.8 sync-complete | `t_ws`: `{id,generation:0}`, bad JSON → 400, broadcasts |
| P 12 server writes | `t_ui_docs`: each UI change bumps generation by 1; UI delete → SyncComplete with random UUID source |
| P 12.1 `.metadata` | `t_ui_docs`: compact JSON, key order, ms-string times, version 1 → 2 on move |
| P 12.2 `.content` | `t_ui_docs`: `fileType:"pdf"` |
| P 12.3 PDF upload | `t_ui_docs`: UUID v4 id, 3 files, `.pdf` byte-identical |
| P 12.4 `.rmdoc` | `t_ui_docs`: notebook in tree, directory entries skipped, duplicate → 409 `{error,docId}` |
| P 12.5 folder | `t_ui_docs`: one `CollectionType` `.metadata` |
| P 12.6 rename/move | `t_ui_docs`: name, parent, trash |
| P 12.7 delete | `t_ui_docs`: line removed from root index |
| P 12.8 export | `t_ui_docs`: `?type=pdf` default, `?type=rmdoc` zip + `Content-Disposition` |
| U Auth / login / logout | `t_register_login`, `t_misc_ui`: cookie flags, `aud:["web"]`, Roles, bad password 401, bad JSON 400, logout clears cookie |
| U register | `t_register_login`: first user admin, duplicate 400, non-loopback 403 (skipped when the server is not on the LAN IP) |
| U HEAD / | `t_register_login` (cookie and Bearer), `t_auth` (401) |
| U GET /documents | `t_ui_docs`: `Entries`/`Trash` arrays, folder and doc keys, folders first |
| U upload / PUT / DELETE / folders / newcode | `t_ui_docs`, `t_pairing` |
| U Errors | final check: every `/ui/api` non-2xx has `Content-Type` |

Not covered: code TTL, signed-URL flow (8.10), `/doc/v{1,2}/files` (9), stubs (10, 11),
profile, passcode, integrations, screenshare, users.
