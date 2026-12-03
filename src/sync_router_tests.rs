//! Device-facing contract through the real axum router: tokens, pairing codes, sync v3/v4,
//! local blobs, the backend contract (local always, S3 when gated) and the notifications websocket.
use super::backend_tests::{app, body, s3_blobs, s3_on, s3_prefixed};
use super::*;
use crate::auth::{mint, verify, DeviceClaims, UserClaims};
use crate::blobs::{BlobBackend, LocalBackend};
use axum::body::Body;
use axum::http::Request;
use futures::{SinkExt, StreamExt};
use std::io::ErrorKind;
use std::path::PathBuf;
use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message as WsMsg};
use tower::ServiceExt;

fn router(st: &St) -> Router {
    Router::new()
        .merge(crate::auth::routes())
        .merge(routes())
        .merge(crate::notifications::routes())
        .layer(axum::extract::connect_info::MockConnectInfo(
            std::net::SocketAddr::from(([127, 0, 0, 1], 0)),
        ))
        .with_state(st.clone())
}

/// An app on a local backend in a fresh temp DATADIR. Callers remove the dir.
fn local() -> (St, PathBuf) {
    let d = std::env::temp_dir().join(format!("rmshelf-t-{}", uuid()));
    (app(Box::new(LocalBackend(d.clone()))), d)
}

async fn call(
    r: &Router,
    method: &str,
    uri: &str,
    token: Option<&str>,
    hdrs: &[(&str, &str)],
    b: impl Into<Body>,
) -> Response {
    let mut q = Request::builder().method(method).uri(uri);
    if let Some(t) = token {
        q = q.header("authorization", format!("Bearer {t}"));
    }
    for (k, v) in hdrs {
        q = q.header(*k, *v);
    }
    r.clone().oneshot(q.body(b.into()).unwrap()).await.unwrap()
}

async fn get(r: &Router, uri: &str, t: &str) -> Response {
    call(r, "GET", uri, Some(t), &[], Body::empty()).await
}

async fn bytes(r: Response) -> (u16, HeaderMap, Bytes) {
    let (s, h) = (r.status().as_u16(), r.headers().clone());
    let b = axum::body::to_bytes(r.into_body(), usize::MAX)
        .await
        .unwrap();
    (s, h, b)
}

/// `x-goog-hash` must be `crc32c=<base64 of the big-endian CRC-32C of the body>`.
fn assert_crc(h: &HeaderMap, b: &[u8]) {
    let v = h["x-goog-hash"].to_str().unwrap();
    let raw = B64.decode(v.strip_prefix("crc32c=").unwrap()).unwrap();
    assert_eq!(
        u32::from_be_bytes(raw.try_into().unwrap()),
        crc32c::crc32c(b),
        "{v}"
    );
}

/// Real pairing flow: one-time code (sent upper case), device token, user token.
async fn pair(r: &Router, st: &St, uid: &str, dev: &str) -> (String, String) {
    let _ = st.db.create_user(uid, "x");
    let code = crate::codes::new_code(&st.db, uid).unwrap();
    let req = format!(
        r#"{{"code":"{}","deviceDesc":"remarkable","deviceID":"{dev}"}}"#,
        code.to_uppercase()
    );
    let (s, d) = body(call(r, "POST", "/token/json/2/device/new", None, &[], req).await).await;
    assert_eq!(s, 200, "upper-case code is accepted: {d}");
    let (s, u) = body(call(r, "POST", "/token/json/2/user/new", Some(&d), &[], "").await).await;
    assert_eq!(s, 200, "{u}");
    (d, u)
}

fn payload(jwt: &str) -> Value {
    let p = jwt.split('.').nth(1).unwrap();
    serde_json::from_slice(&B64URL.decode(p).unwrap()).unwrap()
}

const B64URL: base64::engine::GeneralPurpose = base64::engine::general_purpose::URL_SAFE_NO_PAD;

// ---------- auth ----------

#[tokio::test]
async fn device_and_user_token_claims() {
    let (st, d) = local();
    let r = router(&st);
    let (dt, ut) = pair(&r, &st, "a@b.c", "RM1").await;

    let p = payload(&dt);
    assert_eq!(
        (&p["aud"], &p["auth0-userid"], &p["device-id"]),
        (&"api".into(), &"a@b.c".into(), &"RM1".into())
    );
    assert!(p.get("exp").is_none() && p.get("scopes").is_none(), "{p}");

    let u: UserClaims = verify(&st.cfg.secret, &ut).unwrap();
    assert_eq!(u.version, 10);
    assert_eq!(u.scopes, "intgr docedit sync:tortoise", "sync 1.5 scope");
    assert_eq!(
        (u.profile.UserID.as_str(), u.device_id.as_str()),
        ("a@b.c", "RM1")
    );
    assert!(u.exp > u.iat && u.nbf == u.iat);
    let w = payload(&crate::auth::web_token(&st.cfg.secret, "a@b.c", false));
    assert_eq!(
        (&w["aud"], &w["scopes"]),
        (&json!(["web"]), &"sync15".into())
    );

    assert_eq!(
        get(&r, "/sync/v3/root", &ut).await.status(),
        404,
        "user token works"
    );
    assert_eq!(
        get(&r, "/sync/v3/root", &dt).await.status(),
        401,
        "device token is not a user token"
    );
    let _ = std::fs::remove_dir_all(d);
}

#[tokio::test]
async fn bad_user_tokens_are_rejected() {
    let (st, d) = local();
    let r = router(&st);
    let (_, ut) = pair(&r, &st, "a@b.c", "RM1").await;
    let k = &st.cfg.secret;
    let u = || verify::<UserClaims>(k, &ut).unwrap();
    let alg_none = format!(
        "{}.{}.",
        B64URL.encode(r#"{"alg":"none","typ":"JWT"}"#),
        ut.split('.').nth(1).unwrap()
    );
    // flip a mid-signature char (the last one carries unused bits)
    let i = ut.len() - 10;
    let flip = if &ut[i..=i] == "A" { "B" } else { "A" };
    let sig = format!("{}{flip}{}", &ut[..i], &ut[i + 1..]);
    let bad = [
        ("expired", mint(k, &UserClaims { exp: 1, ..u() })),
        (
            "not yet valid",
            mint(
                k,
                &UserClaims {
                    nbf: i64::MAX / 2,
                    ..u()
                },
            ),
        ),
        ("wrong version", mint(k, &UserClaims { version: 9, ..u() })),
        ("wrong secret", mint(b"other", &u())),
        ("alg none", alg_none),
        ("bad signature", sig),
        ("garbled", "not.a.jwt".into()),
        ("empty", String::new()),
    ];
    for (why, t) in bad {
        assert_eq!(get(&r, "/sync/v3/root", &t).await.status(), 401, "{why}");
        assert!(
            verify::<UserClaims>(k, &t).is_none() || why == "wrong version",
            "{why}"
        );
    }
    assert_eq!(
        call(&r, "GET", "/sync/v3/root", None, &[], Body::empty())
            .await
            .status(),
        401,
        "no token"
    );
    let _ = std::fs::remove_dir_all(d);
}

#[test]
fn device_token_alg_none_and_garbage_fail_verify() {
    let c = DeviceClaims {
        user_id: "u".into(),
        desc: String::new(),
        device_id: "d".into(),
        aud: "api".into(),
    };
    let none = format!(
        "{}.{}.",
        B64URL.encode(r#"{"alg":"none"}"#),
        B64URL.encode(serde_json::to_vec(&c).unwrap())
    );
    assert!(verify::<DeviceClaims>(b"k", &none).is_none(), "alg none");
    for g in ["", "a", "a.b", "a.b.c", "....", "eyJ.eyJ.sig"] {
        assert!(verify::<DeviceClaims>(b"k", g).is_none(), "{g:?}");
    }
    assert!(verify::<DeviceClaims>(b"k", &mint(b"k", &c)).is_some());
}

// ---------- pairing codes (handler level; TTL and rotation are in codes::tests) ----------

#[tokio::test]
async fn pairing_code_is_case_insensitive_and_single_use() {
    let (st, d) = local();
    let r = router(&st);
    st.db.create_user("u", "x").unwrap();
    let pairs = |c: String| {
        let r = r.clone();
        async move {
            let req = format!(r#"{{"code":"{c}","deviceDesc":"x","deviceID":"D"}}"#);
            call(&r, "POST", "/token/json/2/device/new", None, &[], req)
                .await
                .status()
                .as_u16()
        }
    };
    let c = crate::codes::new_code(&st.db, "u").unwrap();
    let mixed: String = c
        .chars()
        .enumerate()
        .map(|(i, ch)| {
            if i % 2 == 0 {
                ch.to_ascii_uppercase()
            } else {
                ch
            }
        })
        .collect();
    assert_eq!(pairs(mixed).await, 200);
    assert_eq!(pairs(c.clone()).await, 400, "consumed exactly once");
    assert_eq!(pairs("abcdefgh".into()).await, 400, "unknown code");
    let _ = std::fs::remove_dir_all(d);
}

// ---------- sync v3/v4 ----------

#[tokio::test]
async fn new_account_roots() {
    let (st, d) = local();
    let r = router(&st);
    let (_, t) = pair(&r, &st, "u", "D").await;

    let (s, _, b) = bytes(get(&r, "/sync/v3/root", &t).await).await;
    assert_eq!(
        (s, &b[..]),
        (404, &br#"{"message":"root not found"}"#[..]),
        "v3: no root yet"
    );

    let (s, h, b) = bytes(get(&r, "/sync/v4/root", &t).await).await;
    assert_eq!(s, 200);
    assert_eq!(
        b,
        format!(r#"{{"generation":1,"hash":"{EMPTY_HASH}","schemaVersion":3}}"#)
    );
    assert_eq!(h["x-goog-hash"], "crc32c=+9fU5Q==", "PROTOCOL 8.2 vector");
    assert_crc(&h, &b);
    let (_, _, again) = bytes(get(&r, "/sync/v4/root", &t).await).await;
    assert_eq!(again, b, "second GET keeps generation 1");

    let (s, h, b) = bytes(get(&r, &format!("/sync/v3/files/{EMPTY_HASH}"), &t).await).await;
    assert_eq!(
        (s, &b[..]),
        (200, &b"3\n"[..]),
        "empty root index is stored"
    );
    assert_eq!(h["x-goog-hash"], "crc32c=7irl8A==", "PROTOCOL 6 vector");
    let _ = std::fs::remove_dir_all(d);
}

#[tokio::test]
async fn root_cas_over_http() {
    let (st, d) = local();
    let r = router(&st);
    let (_, t) = pair(&r, &st, "u", "D").await;
    let put = |g: i64, h: &str| {
        let (r, t, b) = (
            r.clone(),
            t.clone(),
            format!(r#"{{"generation":{g},"hash":"{h}"}}"#),
        );
        async move { bytes(call(&r, "PUT", "/sync/v3/root", Some(&t), &[], b).await).await }
    };
    let (a, b) = ("a".repeat(64), "b".repeat(64));
    let (s, _, x) = put(0, &a).await;
    assert_eq!(
        (s, x),
        (200, format!(r#"{{"generation":1,"hash":"{a}"}}"#).into())
    );
    assert_eq!(put(1, &b).await.0, 200);
    assert_eq!(put(1, &a).await.0, 412, "stale generation");
    assert_eq!(put(5, &a).await.0, 412, "future generation");
    let (_, _, x) = bytes(get(&r, "/sync/v3/root", &t).await).await;
    assert_eq!(x, format!(r#"{{"generation":2,"hash":"{b}"}}"#));
    let (s, _, x) = put(2, "").await;
    assert_eq!(
        (s, x),
        (200, Bytes::from(r#"{"generation":3}"#)),
        "empty hash omitted"
    );
    assert_eq!(
        call(&r, "PUT", "/sync/v3/root", Some(&t), &[], "{")
            .await
            .status(),
        400
    );
    let _ = std::fs::remove_dir_all(d);
}

#[tokio::test]
async fn files_check_files_and_missing() {
    let (st, d) = local();
    let r = router(&st);
    let (_, t) = pair(&r, &st, "u", "D").await;
    let blob = b"rm-filename test blob";
    let h = sha256_hex(blob);
    let up = call(
        &r,
        "PUT",
        &format!("/sync/v3/files/{h}"),
        Some(&t),
        &[
            ("rm-filename", "doc-1.metadata"),
            ("content-type", "application/octet-stream"),
            ("x-goog-hash", "crc32c=AAAAAA=="),
        ],
        &blob[..],
    )
    .await;
    assert_eq!(
        up.status(),
        200,
        "rm-filename and x-goog-hash are informational"
    );

    let (s, hd, b) = bytes(get(&r, &format!("/sync/v3/files/{h}"), &t).await).await;
    assert_eq!((s, &b[..]), (200, &blob[..]), "stored under the URL hash");
    assert_eq!(hd["content-type"], "application/octet-stream");
    assert_crc(&hd, &b);
    assert_eq!(
        get(&r, "/sync/v3/files/doc-1metadata", &t).await.status(),
        404,
        "not stored under rm-filename"
    );
    assert_eq!(
        get(&r, &format!("/sync/v3/files/{}", "f".repeat(64)), &t)
            .await
            .status(),
        404
    );
    assert_eq!(
        call(&r, "PUT", "/sync/v3/files/root", Some(&t), &[], "x")
            .await
            .status(),
        400
    );

    let check = |b: String| {
        let (r, t) = (r.clone(), t.clone());
        async move { body(call(&r, "POST", "/sync/v3/check-files", Some(&t), &[], b).await).await }
    };
    let other = "0".repeat(64);
    let (s, b) = check(format!(
        r#"{{"filename":"x","files":["{h}","{other}"],"reason":"t"}}"#
    ))
    .await;
    assert_eq!((s, b), (200, format!(r#"{{"missingFiles":["{other}"]}}"#)));
    assert_eq!(check("{".into()).await.0, 400);

    let (s, b) = body(get(&r, "/sync/v3/missing", &t).await).await;
    assert_eq!((s, b.as_str()), (200, r#"{"hashes":null}"#));
    let _ = std::fs::remove_dir_all(d);
}

// ---------- local blobs ----------

#[tokio::test]
async fn local_blobs_are_sha256_named_files() {
    let (st, d) = local();
    let (h, n) = blobs::put(&st, "u", &b"payload"[..]).await.unwrap();
    assert_eq!((h.as_str(), n), (sha256_hex(b"payload").as_str(), 7));
    let f = d.join(format!("users/u/blobs/{h}"));
    assert_eq!(std::fs::read(&f).unwrap(), b"payload");
    assert_eq!(&blobs::read(&st, "u", &h).await.unwrap()[..], b"payload");
    assert!(blobs::exists(&st, "u", &h));
    blobs::delete(&st, "u", &h).await.unwrap();
    assert!(!f.exists() && !blobs::exists(&st, "u", &h));
    assert_eq!(blobs::read(&st, "u", &h).await.unwrap_err().status(), 404);
    assert_eq!(
        blobs::clean("../../etc/passwd"),
        "etcpasswd",
        "names cannot leave the dir"
    );
    let _ = std::fs::remove_dir_all(d);
}

#[tokio::test]
async fn failed_local_write_leaves_no_blob() {
    let d = std::env::temp_dir().join(format!("rmshelf-t-{}", uuid()));
    let b = LocalBackend(d.clone());
    let dir = d.join("users/u/blobs");
    b.put("u", "ok", "x".into()).await.unwrap();
    std::fs::create_dir_all(dir.join("taken/sub")).unwrap(); // rename onto a non-empty dir fails
    assert!(b.put("u", "taken", "half".into()).await.is_err());
    assert!(!b.exists("u", "taken").await.unwrap());
    let names: Vec<String> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into())
        .collect();
    assert!(
        names.iter().all(|n| !n.starts_with(".tmp-")),
        "no temp file left behind: {names:?}"
    );

    let st = app(Box::new(LocalBackend(d.clone())));
    assert!(blobs::write(&st, "u", "taken", &b"half"[..]).await.is_err());
    assert!(
        !blobs::exists(&st, "u", "taken"),
        "failed write is not indexed"
    );
    let _ = std::fs::remove_dir_all(d);
}

// ---------- backend contract ----------

async fn contract(b: &dyn BlobBackend, scratch: &std::path::Path) {
    let u = format!("c-{}", uuid());
    let nf = |r: std::io::Result<Bytes>| r.unwrap_err().kind();
    assert!(!b.exists(&u, "k").await.unwrap());
    assert_eq!(nf(b.get(&u, "k").await), ErrorKind::NotFound);
    b.delete(&u, "k").await.unwrap();

    b.put(&u, "k", "one".into()).await.unwrap();
    assert!(b.exists(&u, "k").await.unwrap());
    assert_eq!(&b.get(&u, "k").await.unwrap()[..], b"one");
    b.put(&u, "k", "two".into()).await.unwrap();
    assert_eq!(&b.get(&u, "k").await.unwrap()[..], b"two", "overwrite");
    assert!(
        !b.exists(&format!("{u}x"), "k").await.unwrap(),
        "users are isolated"
    );

    std::fs::create_dir_all(scratch).unwrap();
    let t = scratch.join(format!(".tmp-{}", uuid()));
    std::fs::write(&t, b"streamed").unwrap();
    b.put_file(&u, "f", &t).await.unwrap();
    assert!(!t.exists(), "temp file is moved");
    assert_eq!(&b.get(&u, "f").await.unwrap()[..], b"streamed");

    for k in ["k", "f"] {
        b.delete(&u, k).await.unwrap();
        assert!(!b.exists(&u, k).await.unwrap());
        assert_eq!(nf(b.get(&u, k).await), ErrorKind::NotFound);
    }
}

#[tokio::test]
async fn contract_local_backend() {
    let d = std::env::temp_dir().join(format!("rmshelf-t-{}", uuid()));
    contract(&LocalBackend(d.clone()), &d.join("tmp")).await;
    let _ = std::fs::remove_dir_all(d);
}

/// Same assertions against MinIO. Gated like `s3_backend` (scripts/s3-test.sh runs it).
#[tokio::test]
async fn contract_s3_backend() {
    if !s3_on() {
        return;
    }
    let d = std::env::temp_dir().join(format!("rmshelf-t-{}", uuid()));
    contract(s3_blobs().as_ref(), &d).await;
    let _ = std::fs::remove_dir_all(d);
}

/// The contract again under S3_PREFIX, then the raw bucket listing: keys are exactly
/// <prefix>users/<uid>/blobs/<name>, two prefixes on one bucket are isolated, "" keeps the old keys.
#[tokio::test]
async fn contract_s3_backend_prefixed() {
    use futures::TryStreamExt;
    use object_store::ObjectStore;
    if !s3_on() {
        return;
    }
    let d = std::env::temp_dir().join(format!("rmshelf-t-{}", uuid()));
    let run = uuid();
    let (pa, pb) = (format!("t-{run}/a"), format!("/t-{run}/b/"));
    let (a, b, root) = (s3_prefixed(&pa), s3_prefixed(&pb), s3_prefixed(""));
    contract(&a, &d).await;
    let u = format!("p-{run}");
    a.put(&u, "n", "A".into()).await.unwrap();
    b.put(&u, "n", "B".into()).await.unwrap();
    assert_eq!(&a.get(&u, "n").await.unwrap()[..], b"A");
    assert_eq!(
        &b.get(&u, "n").await.unwrap()[..],
        b"B",
        "prefixes are isolated"
    );
    assert!(
        !root.exists(&u, "n").await.unwrap(),
        "nothing at the bucket root"
    );
    root.put(&u, "n", "R".into()).await.unwrap();
    assert_eq!(&a.get(&u, "n").await.unwrap()[..], b"A");

    let list = |p: String| {
        let raw = &root.0;
        async move {
            let mut v: Vec<String> = raw
                .list(Some(&p.into()))
                .map_ok(|m| m.location.to_string())
                .try_collect()
                .await
                .unwrap();
            v.sort();
            v
        }
    };
    assert_eq!(
        list(format!("t-{run}")).await,
        [
            format!("t-{run}/a/users/{u}/blobs/n"),
            format!("t-{run}/b/users/{u}/blobs/n")
        ]
    );
    assert_eq!(
        list(format!("users/{u}")).await,
        [format!("users/{u}/blobs/n")],
        "empty prefix keeps the old key"
    );
    for x in [&a, &b, &root] {
        x.delete(&u, "n").await.unwrap();
    }
    assert!(list(format!("t-{run}")).await.is_empty());
    let _ = std::fs::remove_dir_all(d);
}

// ---------- notifications websocket ----------

type Ws =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// Connects and waits for a pong, so the hub has registered the socket.
async fn ws(addr: std::net::SocketAddr, t: &str) -> Ws {
    let mut q = format!("ws://{addr}/notifications/ws/json/1")
        .into_client_request()
        .unwrap();
    q.headers_mut()
        .insert("authorization", format!("Bearer {t}").parse().unwrap());
    let (mut s, _) = tokio_tungstenite::connect_async(q).await.unwrap();
    s.send(WsMsg::Ping(Bytes::new())).await.unwrap();
    assert!(matches!(s.next().await, Some(Ok(WsMsg::Pong(_)))));
    s
}

async fn next_text(s: &mut Ws) -> Value {
    let m = tokio::time::timeout(std::time::Duration::from_secs(5), s.next())
        .await
        .expect("no message")
        .unwrap()
        .unwrap();
    serde_json::from_str(m.to_text().unwrap()).unwrap()
}

#[tokio::test]
async fn sync_complete_reaches_other_devices_only() {
    let (st, d) = local();
    let r = router(&st);
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    let srv = r.clone();
    tokio::spawn(async move { axum::serve(l, srv).await });

    let (_, ta) = pair(&r, &st, "u", "RM-A").await;
    let (_, tb) = pair(&r, &st, "u", "RM-B").await;
    let (_, tc) = pair(&r, &st, "v", "RM-C").await;
    let (mut a, mut b, mut c) = (
        ws(addr, &ta).await,
        ws(addr, &tb).await,
        ws(addr, &tc).await,
    );
    assert_eq!(
        call(
            &r,
            "GET",
            "/notifications/ws/json/1",
            None,
            &[],
            Body::empty()
        )
        .await
        .status(),
        401
    );

    let (s, res) = body(
        call(
            &r,
            "POST",
            "/sync/v2/sync-complete",
            Some(&ta),
            &[],
            r#"{"generation":1}"#,
        )
        .await,
    )
    .await;
    assert_eq!(s, 200);
    let id = serde_json::from_str::<Value>(&res).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let m = next_text(&mut b).await;
    assert_eq!(
        m,
        json!({"message": {"attributes": {"auth0UserID": "u", "event": "SyncComplete",
            "sourceDeviceDesc": "", "sourceDeviceID": "RM-A"}, "messageid": id}})
    );
    assert!(
        id.len() >= 19 && id.bytes().all(|c| c.is_ascii_digit()),
        "unix ns: {id}"
    );

    // B syncs next: A's first frame must be B's event, so A never got its own.
    call(&r, "POST", "/api/v1/sync-complete", Some(&tb), &[], "").await;
    assert_eq!(
        next_text(&mut a).await["message"]["attributes"]["sourceDeviceID"],
        "RM-B"
    );
    // C (other user) got neither: its first frame is its own user's event from a web change.
    crate::notifications::sync_complete(&st, "v", "web");
    assert_eq!(
        next_text(&mut c).await["message"]["attributes"]["auth0UserID"],
        "v"
    );
    let _ = std::fs::remove_dir_all(d);
}
