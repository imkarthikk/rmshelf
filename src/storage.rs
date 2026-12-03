//! Storage settings: the blob backend config, the admin API on top of it, and `rmshelf migrate --to s3`.
//! One precedence rule: once the `settings` table has a `storage_backend` row, every storage key
//! comes from `settings`; otherwise every key comes from the environment. Read once at boot, so a
//! saved change applies on restart; a live move (`migration`) switches without one. The S3 secret is stored plain in SQLite (same policy as the TOTP
//! secrets): DATADIR must stay private.
use crate::auth::WebUser;
use crate::blobs::{self, BlobBackend};
use crate::db::Db;
use crate::util::{e500, empty, err_json, uuid};
use crate::{audit, St};
use axum::body::Bytes;
use axum::extract::{ConnectInfo, State};
use axum::http::HeaderMap;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use rusqlite::params;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

#[path = "storage_migration.rs"]
pub mod migration;

/// (settings key, environment variable)
const KEYS: [(&str, &str); 8] = [
    ("storage_backend", "STORAGE_BACKEND"),
    ("s3_endpoint", "S3_ENDPOINT"),
    ("s3_bucket", "S3_BUCKET"),
    ("s3_key", "S3_KEY"),
    ("s3_secret", "S3_SECRET"),
    ("s3_region", "S3_REGION"),
    ("s3_path_style", "S3_PATH_STYLE"),
    ("s3_prefix", "S3_PREFIX"),
];

/// A storage config, by environment variable name (non-empty values only).
#[derive(Default, Clone, PartialEq, Debug)]
pub struct Cfg {
    pub from_settings: bool,
    vars: HashMap<&'static str, String>,
}

impl Cfg {
    pub fn get(&self, k: &str) -> Option<String> {
        self.vars.get(k).cloned()
    }
    fn s(&self, k: &str) -> &str {
        self.vars.get(k).map(String::as_str).unwrap_or("")
    }
    pub fn backend(&self) -> &str {
        self.vars
            .get("STORAGE_BACKEND")
            .map_or("local", String::as_str)
    }
    /// Never contains the secret.
    fn json(&self) -> Value {
        json!({
            "backend": self.backend(),
            "source": if self.from_settings { "settings" } else { "environment" },
            "endpoint": self.s("S3_ENDPOINT"),
            "bucket": self.s("S3_BUCKET"),
            "region": self.vars.get("S3_REGION").map_or("auto", String::as_str),
            "pathStyle": self.s("S3_PATH_STYLE") != "false",
            "keyId": self.s("S3_KEY"),
            "secretSet": self.vars.contains_key("S3_SECRET"),
            "prefix": self.s("S3_PREFIX"),
        })
    }
    /// "<endpoint> <bucket>[/<prefix>]", secret-free.
    fn target(&self) -> String {
        let p = self.s("S3_PREFIX");
        let sep = if p.is_empty() { "" } else { "/" };
        format!("{} {}{sep}{p}", self.s("S3_ENDPOINT"), self.s("S3_BUCKET"))
    }
    /// Short and secret-free, for audit details.
    fn label(&self) -> String {
        match self.backend() {
            "s3" => format!("s3 {}", self.target()),
            b => b.to_string(),
        }
    }
}

/// The settings rows when a `storage_backend` row exists, else `env`.
pub fn load(db: &Db, env: impl Fn(&str) -> Option<String>) -> Cfg {
    let rows: HashMap<String, String> = db
        .c()
        .prepare("SELECT key, value FROM settings")
        .and_then(|mut s| s.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect())
        .unwrap_or_else(|e| {
            tracing::warn!("settings unreadable, using the environment: {e}");
            HashMap::new()
        });
    let from_settings = rows.contains_key("storage_backend");
    let vars = KEYS
        .iter()
        .filter_map(|(s, e)| {
            let v = if from_settings {
                rows.get(*s).cloned()
            } else {
                env(e)
            };
            v.map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
                .map(|v| (*e, v))
        })
        .collect();
    Cfg {
        from_settings,
        vars,
    }
}

fn env() -> impl Fn(&str) -> Option<String> {
    |k| std::env::var(k).ok()
}

/// The same rules as the environment config, with field names the UI shows.
fn validate(c: &Cfg, datadir: &Path) -> Result<(), String> {
    if c.backend() == "s3" {
        let missing: Vec<&str> = [
            ("S3_ENDPOINT", "endpoint"),
            ("S3_BUCKET", "bucket"),
            ("S3_KEY", "access key"),
            ("S3_SECRET", "secret"),
        ]
        .iter()
        .filter(|(k, _)| !c.vars.contains_key(k))
        .map(|(_, f)| *f)
        .collect();
        if !missing.is_empty() {
            return Err(format!("S3 needs: {}", missing.join(", ")));
        }
        let ep = c.s("S3_ENDPOINT");
        if !(ep.starts_with("http://") || ep.starts_with("https://")) {
            return Err("Endpoint must start with https:// or http://".into());
        }
    }
    blobs::backend(datadir, |k| c.get(k)).map(|_| ())
}

/// Replaces the secret and key with `***` and caps the length.
pub fn scrub(msg: &str, hide: &[&str]) -> String {
    let mut m = msg.to_string();
    for h in hide.iter().filter(|h| h.len() >= 3) {
        m = m.replace(h, "***");
    }
    let m = m.split_whitespace().collect::<Vec<_>>().join(" ");
    match m.char_indices().nth(300) {
        Some((i, _)) => format!("{}…", &m[..i]),
        None => m,
    }
}

/// One plain sentence for the common S3 failures.
fn hint(err: &str) -> &'static str {
    let has = |s: &[&str]| s.iter().any(|x| err.contains(x));
    if has(&[
        "SignatureDoesNotMatch",
        "InvalidAccessKeyId",
        "403 Forbidden",
        "401 Unauthorized",
    ]) {
        "Access denied. Check the access key and secret."
    } else if has(&["NoSuchBucket"]) {
        "The bucket does not exist. Create it first."
    } else if has(&["error sending request", "onnect", "dns", "resolve"]) {
        "Cannot reach the endpoint. Check the URL and the network."
    } else {
        "The storage refused the test."
    }
}

fn supervised() -> bool {
    std::env::var_os("INVOCATION_ID").is_some()
}

// ---------- admin API ----------

pub fn routes() -> Router<St> {
    Router::new()
        .route("/ui/api/storage", get(status).put(save))
        .route("/ui/api/storage/test", post(test))
        .route("/ui/api/restart", post(restart))
        .merge(migration::routes())
}

fn admin(w: &WebUser) -> Result<(), Response> {
    if w.is_admin {
        Ok(())
    } else {
        Err(err_json(403, "forbidden"))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Req {
    backend: String,
    endpoint: String,
    bucket: String,
    key: String,
    secret: String,
    region: String,
    path_style: bool,
    prefix: String,
}
impl Default for Req {
    fn default() -> Self {
        Req {
            backend: String::new(),
            endpoint: String::new(),
            bucket: String::new(),
            key: String::new(),
            secret: String::new(),
            region: String::new(),
            path_style: true,
            prefix: String::new(),
        }
    }
}

/// The posted fields as a config. An empty key or secret keeps the saved one.
fn posted(r: &Req, saved: &Cfg) -> Cfg {
    let keep = |v: &str, k: &str| {
        if v.trim().is_empty() {
            saved.s(k).to_string()
        } else {
            v.to_string()
        }
    };
    let region = if r.region.trim().is_empty() {
        "auto"
    } else {
        &r.region
    };
    let vars = [
        ("STORAGE_BACKEND", r.backend.clone()),
        ("S3_ENDPOINT", r.endpoint.trim_end_matches('/').to_string()),
        ("S3_BUCKET", r.bucket.clone()),
        ("S3_KEY", keep(&r.key, "S3_KEY")),
        ("S3_SECRET", keep(&r.secret, "S3_SECRET")),
        ("S3_REGION", region.to_string()),
        ("S3_PATH_STYLE", r.path_style.to_string()),
        // an invalid prefix stays as typed, so `validate` names it
        (
            "S3_PREFIX",
            blobs::norm_prefix(&r.prefix).unwrap_or(r.prefix.clone()),
        ),
    ]
    .into_iter()
    .map(|(k, v)| (k, v.trim().to_string()))
    .filter(|(_, v)| !v.is_empty())
    .collect();
    Cfg {
        from_settings: true,
        vars,
    }
}

fn req(b: &[u8]) -> Result<Req, Response> {
    serde_json::from_slice(b).map_err(|e| err_json(400, e))
}

fn status_json(st: &St) -> Result<Value, Response> {
    let saved = load(&st.db, env());
    let blob_count: i64 = st
        .db
        .c()
        .query_row("SELECT COUNT(*) FROM blobs", [], |r| r.get(0))
        .map_err(e500)?;
    let mut v = saved.json();
    let active = st.blobs.snap().cfg.clone();
    v["active"] = active.json();
    v["restartRequired"] = (saved.vars != active.vars).into();
    v["migration"] = migration::latest(&st.db).unwrap_or(Value::Null);
    v["supervised"] = supervised().into();
    v["blobCount"] = blob_count.into();
    Ok(v)
}

async fn status(State(st): State<St>, w: WebUser) -> Result<Response, Response> {
    admin(&w)?;
    Ok(Json(status_json(&st)?).into_response())
}

async fn save(
    State(st): State<St>,
    w: WebUser,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
    b: Bytes,
) -> Result<Response, Response> {
    admin(&w)?;
    let c = posted(&req(&b)?, &load(&st.db, env()));
    validate(&c, &st.cfg.datadir).map_err(|e| err_json(400, e))?;
    {
        let mut db = st.db.c();
        let tx = db.transaction().map_err(e500)?;
        write_settings(&tx, &c).map_err(e500)?;
        tx.commit().map_err(e500)?;
    }
    let ip = audit::client_ip(peer, &h);
    audit::log(&st.db, &w.uid, &ip, "storage.configured", &c.label());
    Ok(Json(status_json(&st)?).into_response())
}

/// Makes `c` the saved config (the `settings` rows win over the environment from now on).
fn write_settings(tx: &rusqlite::Transaction, c: &Cfg) -> rusqlite::Result<()> {
    for (s, e) in KEYS {
        tx.execute("DELETE FROM settings WHERE key = ?1", [s])?;
        if let Some(v) = c.vars.get(e) {
            tx.execute(
                "INSERT INTO settings(key, value) VALUES (?1, ?2)",
                params![s, v],
            )?;
        }
    }
    // a local config saved with no backend row would fall back to env: always write one
    tx.execute(
        "INSERT OR IGNORE INTO settings(key, value) VALUES ('storage_backend', 'local')",
        [],
    )?;
    Ok(())
}

const PROBE_TIMEOUT: Duration = Duration::from_secs(10);

/// put, get, delete one small object under <prefix>users/_probe/blobs/<uuid>.
async fn probe(b: &dyn BlobBackend) -> std::io::Result<()> {
    let (name, data) = (uuid(), Bytes::from_static(b"rmshelf storage probe"));
    b.put("_probe", &name, data.clone()).await?;
    let got = b.get("_probe", &name).await;
    let del = b.delete("_probe", &name).await;
    if got? != data {
        return Err(std::io::Error::other("read back different bytes"));
    }
    del
}

async fn test(
    State(st): State<St>,
    w: WebUser,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
    b: Bytes,
) -> Result<Response, Response> {
    admin(&w)?;
    let c = posted(&req(&b)?, &load(&st.db, env()));
    if c.backend() != "s3" {
        return Err(err_json(400, "Only S3 storage can be tested"));
    }
    let t = Instant::now();
    let res: Result<(), (String, String)> = match validate(&c, &st.cfg.datadir)
        .and_then(|_| blobs::s3_builder(|k| c.get(k)))
        .and_then(|b| {
            // fail fast: no retries on a bad endpoint
            let retry = object_store::RetryConfig {
                max_retries: 0,
                ..Default::default()
            };
            blobs::s3_from(b.with_retry(retry), |k| c.get(k))
        }) {
        Err(e) => Err((e, String::new())),
        Ok(s3) => match tokio::time::timeout(PROBE_TIMEOUT, probe(&s3)).await {
            Ok(Ok(())) => Ok(()),
            Ok(Err(e)) => {
                let raw = format!("{e:?} {e}");
                // keep the server's answer, drop the request boilerplate before it
                let msg = e.to_string();
                let mut msg = msg
                    .rsplit_once("status code: ")
                    .map_or(&*msg, |m| m.1)
                    .to_string();
                // S3 XML errors: keep status, <Code> and <Message>
                let tag = |t: &str| {
                    let (o, c) = (format!("<{t}>"), format!("</{t}>"));
                    let s = msg.find(&o)? + o.len();
                    Some(msg[s..s + msg[s..].find(&c)?].to_string())
                };
                if let (Some(code), Some(m)) = (tag("Code"), tag("Message")) {
                    let status = msg.split(':').next().unwrap_or("").to_string();
                    msg = format!("{status}: {code}. {m}");
                }
                let detail = scrub(&msg, &[c.s("S3_SECRET"), c.s("S3_KEY")]);
                Err((hint(&raw).to_string(), detail))
            }
            Err(_) => Err((
                "Timed out after 10 seconds. Check the endpoint.".into(),
                String::new(),
            )),
        },
    };
    let ms = t.elapsed().as_millis() as u64;
    let target = c.target();
    let ip = audit::client_ip(peer, &h);
    let (detail, body) = match res {
        Ok(()) => (
            format!("ok {ms} ms, {target}"),
            json!({"ok": true, "ms": ms}),
        ),
        Err((error, detail)) => (
            format!("failed, {target}"),
            json!({"ok": false, "ms": ms, "error": error, "detail": detail}),
        ),
    };
    audit::log(&st.db, &w.uid, &ip, "storage.tested", &detail);
    Ok(Json(body).into_response())
}

/// Exits after the reply; systemd (Restart=always) starts rmshelf again.
async fn restart(
    State(st): State<St>,
    w: WebUser,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
) -> Result<Response, Response> {
    admin(&w)?;
    if !supervised() {
        return Err(err_json(
            409,
            "rmshelf is not running under systemd. Restart it yourself.",
        ));
    }
    audit::log(
        &st.db,
        &w.uid,
        &audit::client_ip(peer, &h),
        "server.restart",
        "",
    );
    tracing::info!("restart requested by {}", w.uid);
    tokio::spawn(async {
        tokio::time::sleep(Duration::from_millis(300)).await;
        std::process::exit(0)
    });
    Ok(empty(202))
}

// ---------- rmshelf migrate --to s3 ----------

/// Copies every indexed blob from DATADIR to the configured S3 bucket. Returns the exit code.
/// One blob in memory at a time, skips objects already there with the same size, never deletes.
pub async fn migrate(args: &[String]) -> i32 {
    if args != ["--to", "s3"] {
        eprintln!("usage: rmshelf migrate --to s3");
        return 2;
    }
    let datadir = PathBuf::from(
        std::env::var("DATADIR")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| "data".into()),
    );
    let dbp = datadir.join("rmshelf.db");
    if !dbp.is_file() {
        eprintln!("No rmshelf.db in {}. Set DATADIR.", datadir.display());
        return 2;
    }
    let db = Db::open(&dbp.to_string_lossy());
    let c = load(&db, env());
    if c.backend() != "s3" {
        eprintln!(
            "The configured storage is {}, not s3. Save the S3 settings in Settings > Storage \
             (or set STORAGE_BACKEND=s3 and S3_*), then run this again.",
            c.backend()
        );
        return 2;
    }
    let s3 = match blobs::s3(|k| c.get(k)) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("{e}");
            return 2;
        }
    };
    if let Err(e) = blobs::init_index(&db, &datadir) {
        eprintln!("cannot read the blob index: {e}");
        return 2;
    }
    let rows: Vec<(String, String, i64)> = {
        let conn = db.c();
        let mut s = conn
            .prepare("SELECT user_id, name, size FROM blobs ORDER BY user_id, name")
            .expect("blobs index");
        let v = s
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .and_then(|m| m.collect());
        match v {
            Ok(v) => v,
            Err(e) => {
                eprintln!("cannot read the blob index: {e}");
                return 2;
            }
        }
    };
    let hide = [c.s("S3_SECRET"), c.s("S3_KEY")];
    let total = rows.len();
    println!(
        "Copying {total} blobs from {} to {}",
        datadir.display(),
        c.target()
    );
    let (mut copied, mut skipped, mut failed, mut bytes) = (0, 0, 0, 0u64);
    for (i, (uid, name, size)) in rows.iter().enumerate() {
        match copy_one(&s3, &datadir, uid, name, *size as u64).await {
            Ok(true) => (copied, bytes) = (copied + 1, bytes + *size as u64),
            Ok(false) => skipped += 1,
            Err(e) => {
                failed += 1;
                eprintln!(
                    "FAIL {}{}: {}",
                    s3.1,
                    blobs::key(uid, name),
                    scrub(&e, &hide)
                );
            }
        }
        if (i + 1) % 100 == 0 || i + 1 == total {
            println!("  {}/{total}", i + 1);
        }
    }
    println!(
        "Done: {copied} copied ({bytes} bytes), {skipped} skipped (already in the bucket), {failed} failed."
    );
    i32::from(failed > 0)
}

/// Ok(true) = copied, Ok(false) = already in the bucket with the indexed size.
async fn copy_one(
    s3: &blobs::S3Backend,
    datadir: &Path,
    uid: &str,
    name: &str,
    size: u64,
) -> Result<bool, String> {
    if s3.size(uid, name).await.map_err(|e| e.to_string())? == Some(size) {
        return Ok(false);
    }
    let b = tokio::fs::read(datadir.join(blobs::key(uid, name)))
        .await
        .map_err(|e| format!("local read: {e}"))?;
    s3.put(uid, name, b.into())
        .await
        .map_err(|e| e.to_string())?;
    match s3.size(uid, name).await.map_err(|e| e.to_string())? {
        Some(n) if n == size => Ok(true),
        n => Err(format!(
            "bucket has {n:?} bytes after upload, index says {size}"
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kv(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let m: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |k| m.get(k).cloned()
    }

    #[test]
    fn settings_row_wins_over_env_else_env() {
        let db = Db::open(":memory:");
        let e = kv(&[
            ("STORAGE_BACKEND", "s3"),
            ("S3_ENDPOINT", "http://env:9000"),
            ("S3_KEY", "envkey"),
        ]);
        let c = load(&db, &e);
        assert!(!c.from_settings);
        assert_eq!(c.backend(), "s3");
        assert_eq!(c.get("S3_ENDPOINT").as_deref(), Some("http://env:9000"));

        // an s3 row alone does not switch the source: only storage_backend does
        db.c()
            .execute("INSERT INTO settings VALUES ('s3_bucket', 'b')", [])
            .unwrap();
        assert!(!load(&db, &e).from_settings);

        db.c()
            .execute(
                "INSERT INTO settings VALUES ('storage_backend', 'local')",
                [],
            )
            .unwrap();
        let c = load(&db, &e);
        assert!(c.from_settings);
        assert_eq!(c.backend(), "local");
        assert_eq!(
            c.get("S3_KEY"),
            None,
            "no env value leaks into a settings config"
        );
        assert_eq!(c.get("S3_BUCKET").as_deref(), Some("b"));
    }

    #[test]
    fn posted_keeps_saved_key_and_secret_when_empty() {
        let db = Db::open(":memory:");
        let saved = load(&db, kv(&[("S3_KEY", "k1"), ("S3_SECRET", "s1")]));
        let r = Req {
            backend: "s3".into(),
            endpoint: "http://x:9000/".into(),
            bucket: " b ".into(),
            ..Default::default()
        };
        let c = posted(&r, &saved);
        assert_eq!(c.s("S3_KEY"), "k1");
        assert_eq!(c.s("S3_SECRET"), "s1");
        assert_eq!(c.s("S3_ENDPOINT"), "http://x:9000");
        assert_eq!(c.s("S3_BUCKET"), "b");
        assert_eq!(c.s("S3_REGION"), "auto");
        assert_eq!(c.s("S3_PATH_STYLE"), "true");
        let r = Req {
            secret: "s2".into(),
            ..r
        };
        assert_eq!(posted(&r, &saved).s("S3_SECRET"), "s2");
    }

    #[test]
    fn validation_names_fields() {
        let p = Path::new(".");
        let c = |pairs: &[(&str, &str)]| validate(&load(&Db::open(":memory:"), kv(pairs)), p);
        assert_eq!(c(&[]), Ok(()));
        assert_eq!(
            c(&[("STORAGE_BACKEND", "s3"), ("S3_BUCKET", "b")]).unwrap_err(),
            "S3 needs: endpoint, access key, secret"
        );
        let full = [
            ("STORAGE_BACKEND", "s3"),
            ("S3_ENDPOINT", "x:9000"),
            ("S3_BUCKET", "b"),
            ("S3_KEY", "k"),
            ("S3_SECRET", "s"),
        ];
        assert!(c(&full).unwrap_err().contains("https://"));
        let mut ok = full;
        ok[1].1 = "http://x:9000";
        assert_eq!(c(&ok), Ok(()));
        assert!(c(&[("STORAGE_BACKEND", "nfs")])
            .unwrap_err()
            .contains("local or s3"));
    }

    #[test]
    fn scrub_hides_secret_and_key_and_caps_length() {
        let s = scrub(
            "bad sig for AKIA123 with TOPSECRET\n\n  x",
            &["TOPSECRET", "AKIA123"],
        );
        assert_eq!(s, "bad sig for *** with *** x");
        let long = scrub(&"a".repeat(1000), &[]);
        assert_eq!(long.chars().count(), 301);
        assert!(long.ends_with('…'));
        assert_eq!(scrub("ab", &[""]), "ab", "empty secret is not a pattern");
    }

    #[test]
    fn hints() {
        assert!(hint("403 Forbidden SignatureDoesNotMatch").contains("access key"));
        assert!(hint("NoSuchBucket").contains("bucket"));
        assert!(hint("error sending request for url").contains("reach"));
    }
}
