//! Live storage move (Settings > Storage, "Move my files"): no restart, no downtime.
//! 1. Writes and deletes go to the new storage first, then the old one, then the index (mirror).
//! 2. One blob at a time, under its name lock: read old, put new, check the size against the index.
//! 3. A second sweep checks every index row in the new storage (and repairs a stray one).
//! 4. Flip: the target config becomes the saved config and the running backend, in one step.
//!
//! Job state lives in the `migrations` table, the target config in the `storage_pending` setting
//! until the flip. A job interrupted by a restart resumes at boot. Old data is never deleted.
use super::*;
use crate::util::now_rfc3339;
use std::sync::atomic::Ordering;
use std::sync::Arc;

const LIVE: &str = "state IN ('copying', 'verifying')";
const TRIES: u32 = 3;

pub struct Job {
    id: String,
    new: Arc<dyn BlobBackend>,
    to: Cfg,
}

/// Holds `Blobs::moving` for one move task. Dropping it frees the slot.
pub struct Slot(St);
impl Slot {
    fn claim(st: &St) -> Option<Slot> {
        (!st.blobs.moving.swap(true, Ordering::SeqCst)).then(|| Slot(st.clone()))
    }
}
impl Drop for Slot {
    fn drop(&mut self) {
        self.0.blobs.moving.store(false, Ordering::SeqCst);
    }
}

impl Cfg {
    fn pending(&self) -> String {
        serde_json::to_string(&self.vars).unwrap_or_default()
    }
    fn from_pending(s: &str) -> Option<Cfg> {
        let m: HashMap<String, String> = serde_json::from_str(s).ok()?;
        let vars = KEYS
            .iter()
            .filter_map(|(_, e)| m.get(*e).map(|v| (*e, v.clone())))
            .collect();
        Some(Cfg {
            from_settings: true,
            vars,
        })
    }
    /// Where the files are, for the API. Never the key or secret.
    fn place(&self, datadir: &Path) -> Value {
        match self.backend() {
            "s3" => {
                json!({"backend": "s3", "endpoint": self.s("S3_ENDPOINT"), "bucket": self.s("S3_BUCKET"), "prefix": self.s("S3_PREFIX")})
            }
            b => json!({"backend": b, "path": datadir.join("users").display().to_string()}),
        }
    }
    fn hide(&self) -> [&str; 2] {
        [self.s("S3_SECRET"), self.s("S3_KEY")]
    }
}

// ---------- job rows ----------

fn row(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    let place = |i| -> rusqlite::Result<Value> {
        Ok(serde_json::from_str(&r.get::<_, String>(i)?).unwrap_or(Value::Null))
    };
    let mut v = json!({
        "id": r.get::<_, String>(0)?,
        "state": r.get::<_, String>(1)?,
        "total": r.get::<_, i64>(2)?,
        "done": r.get::<_, i64>(3)?,
        "bytes": r.get::<_, i64>(4)?,
        "from": place(5)?,
        "to": place(6)?,
        "startedAt": r.get::<_, String>(8)?,
    });
    if let Some(e) = r.get::<_, Option<String>>(7)? {
        v["error"] = e.into();
    }
    if let Some(f) = r.get::<_, Option<String>>(9)? {
        v["finishedAt"] = f.into();
    }
    Ok(v)
}
const COLS: &str =
    "id, state, total, done, bytes, from_place, to_place, error, started_at, finished_at";

/// The newest job, if any.
pub fn latest(db: &Db) -> Option<Value> {
    db.c()
        .query_row(
            &format!("SELECT {COLS} FROM migrations ORDER BY started_at DESC, rowid DESC LIMIT 1"),
            [],
            row,
        )
        .ok()
}

/// (started_by, route) of a job, for audit lines written by the task.
fn who(st: &St, id: &str) -> (String, String) {
    st.db
        .c()
        .query_row(
            "SELECT started_by, route FROM migrations WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap_or_default()
}

/// Ends job `id` if it is still live and turns the mirror off. False when it was not live.
/// `by` = (user, ip) for the audit line; empty user = the admin who started the move.
fn end(st: &St, id: &str, state: &str, error: &str, by: (&str, &str)) -> bool {
    let n = st
        .db
        .c()
        .execute(
            &format!("UPDATE migrations SET state = ?1, error = NULLIF(?2, ''), finished_at = ?3 WHERE id = ?4 AND {LIVE}"),
            params![state, error, now_rfc3339(), id],
        )
        .unwrap_or(0);
    if n == 0 {
        return false;
    }
    st.blobs.mirror_off();
    let (starter, route) = who(st, id);
    let (done, total) = latest(&st.db).map_or((0, 0), |j| {
        (
            j["done"].as_i64().unwrap_or(0),
            j["total"].as_i64().unwrap_or(0),
        )
    });
    let detail = match error {
        "" => format!("{route}, {done} of {total} files"),
        e => format!("{route}, {done} of {total} files: {e}"),
    };
    tracing::warn!("storage move {state}: {detail}");
    let uid = if by.0.is_empty() { &starter } else { by.0 };
    audit::log(
        &st.db,
        uid,
        by.1,
        &format!("storage.migration.{state}"),
        &detail,
    );
    true
}

fn live_id(db: &Db) -> Option<String> {
    db.c()
        .query_row(
            &format!("SELECT id FROM migrations WHERE {LIVE}"),
            [],
            |r| r.get(0),
        )
        .ok()
}

/// A write to the new storage failed during a move: the move fails, the old storage stays active.
/// True when the caller may finish its write on the old storage alone (false once the move has
/// already flipped: the new storage is the truth then).
pub fn target_failed(st: &St, what: &str, e: &std::io::Error) -> bool {
    match live_id(&st.db) {
        Some(id) => {
            let to = pending(&st.db).unwrap_or_default();
            // first line for people, second line for the admin who digs
            let msg = format!(
                "The new storage stopped accepting files.\n{what}: {}",
                scrub(&e.to_string(), &to.hide())
            );
            end(st, &id, "failed", &msg, ("", ""));
            true
        }
        None => latest(&st.db).is_none_or(|j| j["state"] != "done"),
    }
}

// ---------- the task ----------

/// A move left live by a restart: rebuilt from the saved `storage_pending` config. A job that
/// cannot be rebuilt is marked failed (the old storage stays active).
fn pending(db: &Db) -> Option<Cfg> {
    let v: String = db
        .c()
        .query_row(
            "SELECT value FROM settings WHERE key = 'storage_pending'",
            [],
            |r| r.get(0),
        )
        .ok()?;
    Cfg::from_pending(&v)
}

pub fn resumable(db: &Db, datadir: &Path) -> Option<Job> {
    let id = live_id(db)?;
    let job = pending(db)
        .ok_or_else(|| "The target settings are missing.".to_string())
        .and_then(|to| {
            let new = client(&to, datadir, 3)?;
            Ok(Job {
                id: id.clone(),
                new: new.into(),
                to,
            })
        });
    let c = db.c();
    match job {
        Ok(j) => {
            tracing::info!("storage move {id}: resuming after a restart");
            let _ = c.execute(
                "UPDATE migrations SET state = 'copying' WHERE id = ?1",
                [&id],
            );
            Some(j)
        }
        Err(e) => {
            tracing::error!("storage move {id} cannot resume: {e}");
            let _ = c.execute(
                "UPDATE migrations SET state = 'failed', error = ?1, finished_at = ?2 WHERE id = ?3",
                params![format!("Could not resume after a restart. {e}"), now_rfc3339(), id],
            );
            None
        }
    }
}

/// Starts the boot-time resume.
pub fn resume(st: &St, job: Job) {
    if let Some(slot) = Slot::claim(st) {
        tokio::spawn(run(job, slot));
    }
}

async fn run(job: Job, slot: Slot) {
    let st = slot.0.clone();
    let old = st.blobs.snap().active.clone();
    let from = st.blobs.snap().cfg.clone();
    st.blobs.mirror_on(job.new.clone()).await;
    let flipped = match pass(&st, &job.id, &*old, &*job.new).await {
        Ok(true) => flip(&st, &job).unwrap_or_else(|e| {
            let e = format!("Could not save the new settings: {e}");
            end(&st, &job.id, "failed", &e, ("", ""));
            false
        }),
        Ok(false) => false, // cancelled, or failed by a user write
        Err(e) => {
            let hide = [from.hide(), job.to.hide()].concat();
            let msg = format!("{}\n{}", why(&e), scrub(&e, &hide));
            end(&st, &job.id, "failed", &msg, ("", ""));
            false
        }
    };
    if !flipped {
        st.blobs.mirror_off(); // this is the only move task, so the mirror is ours
    }
}

/// Copy, then verify. Ok(false) when the job stopped being live.
async fn pass(
    st: &St,
    id: &str,
    old: &dyn BlobBackend,
    new: &dyn BlobBackend,
) -> Result<bool, String> {
    let rows = index(st)?;
    let (total, mut done, mut bytes) = (rows.len(), 0, 0);
    let progress = |state: &str, done: usize, bytes: u64| {
        st.db
            .c()
            .execute(
                &format!("UPDATE migrations SET state = ?1, total = ?2, done = ?3, bytes = ?4 WHERE id = ?5 AND {LIVE}"),
                params![state, total as i64, done as i64, bytes as i64, id],
            )
            .is_ok_and(|n| n == 1)
    };
    if !progress("copying", 0, 0) {
        return Ok(false);
    }
    for (uid, name) in &rows {
        bytes += copy(st, old, new, uid, name, false).await?;
        done += 1;
        if !progress("copying", done, bytes) {
            return Ok(false);
        }
    }
    // rows added since were mirrored; this sweep proves every row, then the flip can happen
    if !progress("verifying", done, bytes) {
        return Ok(false);
    }
    for (uid, name) in index(st)? {
        copy(st, old, new, &uid, &name, true).await?;
    }
    Ok(progress("verifying", done, bytes))
}

fn index(st: &St) -> Result<Vec<(String, String)>, String> {
    let c = st.db.c();
    let mut s = c
        .prepare("SELECT user_id, name FROM blobs ORDER BY user_id, name")
        .map_err(|e| e.to_string())?;
    let rows = s
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .and_then(|m| m.collect())
        .map_err(|e| format!("cannot read the blob index: {e}"));
    rows
}

/// One plain sentence for a copy error.
fn why(e: &str) -> &'static str {
    if e.contains("missing from the old storage") {
        "A file in the index is missing from the old storage."
    } else if e.contains("bytes, the index says") {
        "A copied file came back with the wrong size."
    } else if e.contains("new storage:") {
        match hint(e) {
            "The storage refused the test." => "The new storage refused a file.",
            "Cannot reach the endpoint. Check the URL and the network." => {
                "Cannot reach the new storage. Check that it is running, then try again."
            }
            h => h,
        }
    } else {
        "Could not read a file from the old storage."
    }
}

/// A sha256 name: same name, same bytes, so a same-size object is that blob.
fn hashed(name: &str) -> bool {
    name.len() == 64 && name.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Copies one indexed blob under its name lock. Returns its size (0 when it left the index).
/// Skips when the new storage already has it with the indexed size, and either `trust_size`
/// (the verify sweep: this job wrote it) or the name is a hash (a stale copy from an earlier
/// job cannot differ). Otherwise copies, up to 3 tries.
async fn copy(
    st: &St,
    old: &dyn BlobBackend,
    new: &dyn BlobBackend,
    uid: &str,
    name: &str,
    trust_size: bool,
) -> Result<u64, String> {
    let _l = st.blobs.lock(uid, name).await;
    let Some(size) = blobs::indexed_size(st, uid, name).map_err(|e| e.to_string())? else {
        return Ok(0); // deleted meanwhile
    };
    if (trust_size || hashed(name)) && new.size(uid, name).await.ok().flatten() == Some(size) {
        return Ok(size);
    }
    let mut err = String::new();
    for i in 0..TRIES {
        if i > 0 {
            tokio::time::sleep(Duration::from_millis(200 * 3u64.pow(i))).await;
        }
        match once(old, new, uid, name, size).await {
            Ok(()) => return Ok(size),
            Err(e) => err = e,
        }
    }
    Err(format!("{}: {err}", blobs::key(uid, name)))
}

async fn once(
    old: &dyn BlobBackend,
    new: &dyn BlobBackend,
    uid: &str,
    name: &str,
    size: u64,
) -> Result<(), String> {
    let b = old.get(uid, name).await.map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => "missing from the old storage".to_string(),
        _ => format!("old storage: {e}"),
    })?;
    new.put(uid, name, b)
        .await
        .map_err(|e| format!("new storage: {e}"))?;
    match new
        .size(uid, name)
        .await
        .map_err(|e| format!("new storage: {e}"))?
    {
        Some(n) if n == size => Ok(()),
        n => Err(format!(
            "the new storage has {} bytes, the index says {size}",
            n.map_or("no".into(), |n| n.to_string())
        )),
    }
}

/// Saves the target as the config, clears the pending one and swaps the running backend.
fn flip(st: &St, job: &Job) -> rusqlite::Result<bool> {
    {
        let mut c = st.db.c();
        let tx = c.transaction()?;
        let n = tx.execute(
            "UPDATE migrations SET state = 'done', finished_at = ?1 WHERE id = ?2 AND state = 'verifying'",
            params![now_rfc3339(), job.id],
        )?;
        if n == 0 {
            return Ok(false);
        }
        write_settings(&tx, &job.to)?;
        tx.execute("DELETE FROM settings WHERE key = 'storage_pending'", [])?;
        tx.commit()?;
    }
    st.blobs.flip(job.to.clone());
    let (uid, route) = who(st, &job.id);
    let (done, bytes) = latest(&st.db).map_or((0, 0), |j| {
        (
            j["done"].as_i64().unwrap_or(0),
            j["bytes"].as_i64().unwrap_or(0),
        )
    });
    tracing::info!("storage move done: {route}, {done} files");
    audit::log(
        &st.db,
        &uid,
        "",
        "storage.migration.finished",
        &format!("{route}, {done} files, {bytes} bytes"),
    );
    audit::log(&st.db, &uid, "", "storage.switched", &job.to.label());
    Ok(true)
}

// ---------- admin API ----------

pub fn routes() -> Router<St> {
    Router::new()
        .route("/ui/api/storage/migrate", post(start))
        .route("/ui/api/storage/migration", get(status))
        .route("/ui/api/storage/migration/cancel", post(cancel))
}

async fn start(
    State(st): State<St>,
    w: WebUser,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
    b: Bytes,
) -> Result<Response, Response> {
    admin(&w)?;
    let to = posted(&req(&b)?, &load(&st.db, env()));
    validate(&to, &st.cfg.datadir).map_err(|e| err_json(400, e))?;
    let from = st.blobs.snap().cfg.clone();
    if to.label() == from.label() {
        return Err(err_json(
            400,
            "rmshelf already keeps files there. Pick another storage.",
        ));
    }
    let busy = || err_json(409, "A move is already running. Wait for it or cancel it.");
    let slot = Slot::claim(&st).ok_or_else(busy)?;
    if live_id(&st.db).is_some() {
        return Err(busy());
    }
    let new: Arc<dyn BlobBackend> = client(&to, &st.cfg.datadir, 3)
        .map_err(|e| err_json(400, e))?
        .into();
    // the probe fails fast (no retries); the move itself retries
    let quick = client(&to, &st.cfg.datadir, 0).map_err(|e| err_json(400, e))?;
    let probed = tokio::time::timeout(PROBE_TIMEOUT, probe(&*quick)).await;
    let fail = match probed {
        Ok(Ok(())) => None,
        Ok(Err(e)) => Some((
            hint(&format!("{e:?} {e}")),
            scrub(&e.to_string(), &to.hide()),
        )),
        Err(_) => Some((
            "Timed out after 10 seconds. Check the endpoint.",
            String::new(),
        )),
    };
    if let Some((error, detail)) = fail {
        let error = match to.backend() {
            "s3" => error,
            _ => "rmshelf cannot write to its data folder.",
        };
        return Err((
            axum::http::StatusCode::BAD_REQUEST,
            Json(json!({"error": error, "detail": detail})),
        )
            .into_response());
    }
    let (id, route, total) = begin(&st, &w.uid, &from, &to).map_err(e500)?;
    let ip = audit::client_ip(peer, &h);
    audit::log(
        &st.db,
        &w.uid,
        &ip,
        "storage.migration.started",
        &format!("{route}, {total} files"),
    );
    tracing::info!("storage move started: {route}, {total} files");
    tokio::spawn(run(
        Job {
            id: id.clone(),
            new,
            to,
        },
        slot,
    ));
    Ok((axum::http::StatusCode::ACCEPTED, Json(json!({"id": id}))).into_response())
}

/// The target backend with `retries` client retries (the S3 default waits up to 3 minutes).
fn client(to: &Cfg, datadir: &Path, retries: usize) -> Result<Box<dyn BlobBackend>, String> {
    if to.backend() != "s3" {
        return blobs::backend(datadir, |k| to.get(k));
    }
    let retry = object_store::RetryConfig {
        max_retries: retries,
        retry_timeout: Duration::from_secs(20),
        ..Default::default()
    };
    let b = blobs::s3_builder(|k| to.get(k))?.with_retry(retry);
    Ok(Box::new(blobs::s3_from(b, |k| to.get(k))?))
}

/// Records a new live job and the pending target. Returns (id, route, total).
fn begin(st: &St, uid: &str, from: &Cfg, to: &Cfg) -> rusqlite::Result<(String, String, i64)> {
    let id = uuid();
    let route = format!("{} -> {}", from.label(), to.label());
    let mut c = st.db.c();
    let tx = c.transaction()?;
    let total: i64 = tx.query_row("SELECT COUNT(*) FROM blobs", [], |r| r.get(0))?;
    tx.execute(
        "INSERT INTO migrations(id, state, started_by, route, from_place, to_place, total, started_at) \
         VALUES (?1, 'copying', ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            id,
            uid,
            route,
            from.place(&st.cfg.datadir).to_string(),
            to.place(&st.cfg.datadir).to_string(),
            total,
            now_rfc3339()
        ],
    )?;
    tx.execute(
        "INSERT OR REPLACE INTO settings(key, value) VALUES ('storage_pending', ?1)",
        [to.pending()],
    )?;
    tx.commit()?;
    Ok((id, route, total))
}

async fn status(State(st): State<St>, w: WebUser) -> Result<Response, Response> {
    admin(&w)?;
    match latest(&st.db) {
        Some(j) => Ok(Json(j).into_response()),
        None => Err(err_json(404, "No storage move yet")),
    }
}

async fn cancel(
    State(st): State<St>,
    w: WebUser,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
) -> Result<Response, Response> {
    admin(&w)?;
    let id = live_id(&st.db).ok_or_else(|| err_json(409, "No move is running."))?;
    let ip = audit::client_ip(peer, &h);
    if !end(&st, &id, "cancelled", "", (&w.uid, &ip)) {
        return Err(err_json(409, "The move already finished."));
    }
    Ok(Json(latest(&st.db)).into_response())
}

#[cfg(test)]
#[path = "storage_migration_tests.rs"]
mod tests;
