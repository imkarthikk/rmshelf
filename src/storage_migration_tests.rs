//! Live move: dual-write order, copy + verify + flip, the copy-vs-write race, a target that dies,
//! cancel, resume after a restart, empty library, and the API guards. No network.
use super::*;
use crate::test_util_ui::{ui, Ui};
use async_trait::async_trait;
use std::io::{self, ErrorKind};
use std::sync::atomic::{AtomicBool, AtomicUsize};
use std::sync::Mutex;

const SECRET: &str = "TOPSECRET-move-9";

/// In-memory backend. Puts and deletes fail once `fail_after` puts have succeeded.
/// `log` records "<tag> put|del <name>". `slow` sleeps a little in every put.
#[derive(Default)]
struct Mem {
    map: Mutex<HashMap<String, Bytes>>,
    puts: AtomicUsize,
    fail_after: AtomicUsize,
    failing: AtomicBool,
    slow: bool,
    tag: &'static str,
    log: Option<Arc<Mutex<Vec<String>>>>,
}

impl Mem {
    fn with(slow: bool, tag: &'static str, log: Option<Arc<Mutex<Vec<String>>>>) -> Arc<Mem> {
        Arc::new(Mem {
            fail_after: AtomicUsize::new(usize::MAX),
            slow,
            tag,
            log,
            ..Default::default()
        })
    }
    fn new() -> Arc<Mem> {
        Mem::with(false, "", None)
    }
    fn slow() -> Arc<Mem> {
        Mem::with(true, "", None)
    }
    fn get_(&self, uid: &str, name: &str) -> Option<Bytes> {
        self.map
            .lock()
            .unwrap()
            .get(&blobs::key(uid, name))
            .cloned()
    }
    fn down(&self) -> io::Result<()> {
        if self.failing.load(Ordering::SeqCst)
            || self.puts.load(Ordering::SeqCst) >= self.fail_after.load(Ordering::SeqCst)
        {
            self.failing.store(true, Ordering::SeqCst);
            return Err(io::Error::other(format!("connection refused {SECRET}")));
        }
        Ok(())
    }
    fn note(&self, what: &str, name: &str) {
        if let Some(l) = &self.log {
            l.lock()
                .unwrap()
                .push(format!("{} {what} {name}", self.tag));
        }
    }
}

/// Lets the test keep an `Arc<Mem>` that also serves as a backend.
struct Shared(Arc<Mem>);

#[async_trait]
impl BlobBackend for Shared {
    async fn put(&self, uid: &str, name: &str, bytes: Bytes) -> io::Result<()> {
        let m = &self.0;
        if m.slow {
            tokio::time::sleep(Duration::from_micros(300)).await;
        }
        m.down()?;
        m.note("put", name);
        m.puts.fetch_add(1, Ordering::SeqCst);
        m.map.lock().unwrap().insert(blobs::key(uid, name), bytes);
        Ok(())
    }
    async fn get(&self, uid: &str, name: &str) -> io::Result<Bytes> {
        self.0.get_(uid, name).ok_or(ErrorKind::NotFound.into())
    }
    async fn delete(&self, uid: &str, name: &str) -> io::Result<()> {
        self.0.down()?;
        self.0.note("del", name);
        self.0.map.lock().unwrap().remove(&blobs::key(uid, name));
        Ok(())
    }
    async fn exists(&self, uid: &str, name: &str) -> io::Result<bool> {
        Ok(self.0.get_(uid, name).is_some())
    }
}

fn target(bucket: &str) -> Cfg {
    let vars = [
        ("STORAGE_BACKEND", "s3"),
        ("S3_ENDPOINT", "http://127.0.0.1:1"),
        ("S3_BUCKET", bucket),
        ("S3_KEY", "AKIAMOVEKEY"),
        ("S3_SECRET", SECRET),
    ]
    .into_iter()
    .map(|(k, v)| (k, v.to_string()))
    .collect();
    Cfg {
        from_settings: true,
        vars,
    }
}

/// A live job from the fixture's local storage to `new`, recorded like the API does.
fn job(u: &Ui, new: &Arc<Mem>, to: &Cfg) -> (Job, Slot) {
    let from = u.st.blobs.snap().cfg.clone();
    let (id, _, _) = begin(&u.st, "admin@x", &from, to).unwrap();
    let job = Job {
        id,
        new: Arc::new(Shared(new.clone())),
        to: to.clone(),
    };
    (job, Slot::claim(&u.st).unwrap())
}

fn state(st: &St) -> Value {
    latest(&st.db).unwrap()
}

fn setting(st: &St, k: &str) -> Option<String> {
    st.db
        .c()
        .query_row("SELECT value FROM settings WHERE key = ?1", [k], |r| {
            r.get(0)
        })
        .ok()
}

/// Every index row is in `m` with the bytes the running backend serves. Returns the row count.
async fn all_in(st: &St, m: &Mem) -> usize {
    let rows = index(st).unwrap();
    for (uid, name) in &rows {
        let want = st.blobs.snap().active.get(uid, name).await.unwrap();
        assert_eq!(m.get_(uid, name).as_ref(), Some(&want), "{uid}/{name}");
    }
    rows.len()
}

#[tokio::test]
async fn dual_write_goes_new_then_old_then_index() {
    let u = ui();
    let log = Arc::new(Mutex::new(vec![]));
    let (old, new) = (
        Mem::with(false, "old", Some(log.clone())),
        Mem::with(false, "new", Some(log.clone())),
    );
    // make `old` the running backend (mirror + flip), then mirror to `new`
    u.st.blobs.mirror_on(Arc::new(Shared(old.clone()))).await;
    u.st.blobs.flip(Cfg::default());
    u.st.blobs.mirror_on(Arc::new(Shared(new.clone()))).await;
    blobs::write(&u.st, "u", "n1", &b"abc"[..]).await.unwrap();
    assert!(blobs::exists(&u.st, "u", "n1"));
    blobs::delete(&u.st, "u", "n1").await.unwrap();
    assert_eq!(
        *log.lock().unwrap(),
        ["new put n1", "old put n1", "new del n1", "old del n1"]
    );
    // the index row comes last: a failing OLD put leaves NEW written but no row
    old.fail_after.store(0, Ordering::SeqCst);
    assert!(blobs::write(&u.st, "u", "n2", &b"x"[..]).await.is_err());
    assert!(new.get_("u", "n2").is_some() && !blobs::exists(&u.st, "u", "n2"));
}

#[tokio::test]
async fn move_copies_verifies_flips_and_keeps_old_data() {
    let u = ui();
    let st = &u.st;
    let mut hashed_names = vec![];
    for i in 0..40 {
        hashed_names.push(blobs::put(st, "a", format!("pdf {i}")).await.unwrap().0);
        blobs::write(st, "b", &format!("doc{i}"), format!("{i}-content"))
            .await
            .unwrap();
    }
    let new = Mem::new();
    // a stale same-size object under a non-hash name is overwritten, never trusted
    new.map
        .lock()
        .unwrap()
        .insert(blobs::key("b", "doc7"), Bytes::from_static(b"7-CONTENT"));
    let to = target("moved");
    let (j, slot) = job(&u, &new, &to);
    run(j, slot).await;

    let s = state(st);
    assert_eq!(s["state"], "done", "{s}");
    assert_eq!(
        (s["total"].as_i64(), s["done"].as_i64()),
        (Some(80), Some(80))
    );
    assert_eq!(s["to"]["bucket"], "moved");
    assert_eq!(all_in(st, &new).await, 80);
    assert_eq!(&new.get_("b", "doc7").unwrap()[..], b"7-content");
    // flipped: the saved config and the running backend are the target, no restart needed
    assert_eq!(setting(st, "storage_backend").as_deref(), Some("s3"));
    assert_eq!(setting(st, "s3_bucket").as_deref(), Some("moved"));
    assert_eq!(setting(st, "storage_pending"), None);
    assert!(st.blobs.snap().mirror.is_none());
    assert_eq!(st.blobs.snap().cfg.label(), to.label());
    blobs::write(st, "a", "after", &b"new only"[..])
        .await
        .unwrap();
    assert!(new.get_("a", "after").is_some());
    // old data untouched
    let dir = &st.cfg.datadir;
    assert!(!dir.join(blobs::key("a", "after")).exists());
    for h in &hashed_names {
        assert!(dir.join(blobs::key("a", h)).is_file());
    }
    assert_eq!(
        std::fs::read(dir.join(blobs::key("b", "doc3"))).unwrap(),
        b"3-content"
    );
    assert!(!st.blobs.moving.load(Ordering::SeqCst), "slot freed");
    let events: Vec<String> = crate::audit::recent(&st.db, 50)
        .unwrap()
        .into_iter()
        .map(|e| {
            assert!(!e.detail.contains(SECRET) && !e.detail.contains("AKIAMOVEKEY"));
            e.event
        })
        .collect();
    assert!(events.contains(&"storage.migration.finished".into()));
    assert!(events.contains(&"storage.switched".into()));
}

#[tokio::test]
async fn concurrent_writes_and_deletes_never_lose_or_go_stale() {
    let u = ui();
    let st = u.st.clone();
    for w in 0..6 {
        for i in 0..50 {
            blobs::write(&st, "u", &format!("w{w}n{i}"), format!("v0-{w}-{i}"))
                .await
                .unwrap();
        }
    }
    let new = Mem::slow();
    let (j, slot) = job(&u, &new, &target("race"));
    let task = tokio::spawn(run(j, slot));
    // each writer owns its names, so the final content of every name is known
    let writers: Vec<_> = (0..6)
        .map(|w| {
            let st = st.clone();
            tokio::spawn(async move {
                let mut deleted = vec![];
                let during = latest(&st.db).unwrap()["state"] == "copying";
                for round in 1..=4 {
                    for i in (0..50).step_by(3) {
                        let name = format!("w{w}n{i}");
                        if i % 9 == 0 && round == 2 {
                            blobs::delete(&st, "u", &name).await.unwrap();
                            deleted.push(name);
                        } else if !deleted.contains(&name) {
                            // sizes change every round: a stale copy cannot pass a size check
                            let body = format!("v{round}-{w}-{i}-{}", "x".repeat(round));
                            blobs::write(&st, "u", &name, body).await.unwrap();
                        }
                        tokio::task::yield_now().await;
                    }
                }
                (deleted, during)
            })
        })
        .collect();
    let (mut deleted, mut during) = (vec![], false);
    for w in writers {
        let (d, x) = w.await.unwrap();
        deleted.extend(d);
        during |= x;
    }
    assert!(during, "writers ran while the copy pass was running");
    task.await.unwrap();
    assert_eq!(state(&st)["state"], "done", "{}", state(&st));
    assert_eq!(all_in(&st, &new).await, 300 - deleted.len());
    for name in &deleted {
        assert!(new.get_("u", name).is_none(), "{name} deleted but in NEW");
        assert!(!blobs::exists(&st, "u", name));
    }
    assert_eq!(
        &new.get_("u", "w0n3").unwrap()[..],
        format!("v4-0-3-{}", "x".repeat(4)).as_bytes()
    );
    assert_eq!(&new.get_("u", "w5n1").unwrap()[..], b"v0-5-1");
}

#[tokio::test]
async fn target_dies_mid_job_old_stays_active_and_writes_still_work() {
    let u = ui();
    let st = &u.st;
    for i in 0..30 {
        blobs::write(st, "u", &format!("n{i}"), format!("{i}"))
            .await
            .unwrap();
    }
    let new = Mem::new();
    new.fail_after.store(10, Ordering::SeqCst);
    let (j, slot) = job(&u, &new, &target("dies"));
    run(j, slot).await;
    let s = state(st);
    assert_eq!(s["state"], "failed", "{s}");
    let err = s["error"].as_str().unwrap();
    assert!(
        err.contains("connection refused") && err.contains("***"),
        "{err}"
    );
    assert!(!err.contains(SECRET));
    assert!(err.starts_with("Cannot reach the new storage."), "{err}");
    assert!(st.blobs.snap().mirror.is_none());
    assert_eq!(st.blobs.snap().cfg, Cfg::default(), "still the old storage");
    assert_eq!(setting(st, "storage_backend"), None, "settings untouched");
    blobs::write(st, "u", "later", &b"ok"[..]).await.unwrap();
    assert_eq!(&blobs::read(st, "u", "later").await.unwrap()[..], b"ok");
    assert!(!st.blobs.moving.load(Ordering::SeqCst), "slot freed");
}

#[tokio::test]
async fn user_write_to_a_dead_target_fails_the_move_not_the_write() {
    let u = ui();
    let st = &u.st;
    let new = Mem::new();
    new.fail_after.store(0, Ordering::SeqCst);
    let (j, _slot) = job(&u, &new, &target("dead"));
    st.blobs.mirror_on(j.new.clone()).await;
    blobs::write(st, "u", "mine", &b"keep me"[..])
        .await
        .unwrap();
    assert_eq!(&blobs::read(st, "u", "mine").await.unwrap()[..], b"keep me");
    let s = state(st);
    assert_eq!(s["state"], "failed");
    let err = s["error"].as_str().unwrap();
    assert!(
        err.contains("users/u/blobs/mine") && !err.contains(SECRET),
        "{err}"
    );
    assert!(st.blobs.snap().mirror.is_none());
    let ev = crate::audit::recent(&st.db, 5).unwrap();
    assert_eq!(ev[0].event, "storage.migration.failed");
}

#[tokio::test]
async fn cancel_stops_cleanly() {
    let u = ui();
    let st = u.st.clone();
    for i in 0..400 {
        blobs::write(&st, "u", &format!("n{i}"), format!("{i}"))
            .await
            .unwrap();
    }
    let new = Mem::slow();
    let (j, slot) = job(&u, &new, &target("cancel"));
    let id = j.id.clone();
    let task = tokio::spawn(run(j, slot));
    while state(&st)["done"].as_i64() < Some(5) {
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    assert!(end(&st, &id, "cancelled", "", ("admin@x", "127.0.0.1")));
    task.await.unwrap();
    let s = state(&st);
    assert_eq!(s["state"], "cancelled");
    assert!(s["done"].as_i64() < Some(400));
    assert!(st.blobs.snap().mirror.is_none());
    assert_eq!(st.blobs.snap().cfg, Cfg::default());
    assert_eq!(setting(&st, "storage_backend"), None);
    assert!(!end(&st, &id, "cancelled", "", ("", "")), "only once");
}

#[tokio::test]
async fn resumes_after_a_restart() {
    let u = ui();
    let st = &u.st;
    for i in 0..20 {
        blobs::write(st, "u", &format!("n{i}"), format!("{i}"))
            .await
            .unwrap();
    }
    // the job was live when the process died; the target is a second local DATADIR
    let other = st.cfg.datadir.join("other");
    let to = Cfg {
        from_settings: true,
        vars: [("STORAGE_BACKEND", "local".to_string())].into(),
    };
    let from = st.blobs.snap().cfg.clone();
    let (id, _, _) = begin(st, "admin@x", &from, &to).unwrap();
    st.db
        .c()
        .execute("UPDATE migrations SET state = 'verifying'", [])
        .unwrap();
    let j = resumable(&st.db, &other).expect("a live job resumes");
    assert_eq!(j.id, id);
    run(j, Slot::claim(st).unwrap()).await;
    assert_eq!(state(st)["state"], "done");
    for i in 0..20 {
        let p = other.join(blobs::key("u", &format!("n{i}")));
        assert_eq!(std::fs::read(p).unwrap(), format!("{i}").as_bytes());
    }
    assert_eq!(setting(st, "storage_backend").as_deref(), Some("local"));

    // a live job whose target settings are gone fails at boot instead of resuming
    let (id, _, _) = begin(st, "admin@x", &from, &to).unwrap();
    st.db
        .c()
        .execute("DELETE FROM settings WHERE key = 'storage_pending'", [])
        .unwrap();
    assert!(resumable(&st.db, &other).is_none());
    let s = state(st);
    assert_eq!(
        (s["id"].as_str(), s["state"].as_str()),
        (Some(&*id), Some("failed"))
    );
}

#[tokio::test]
async fn empty_library_flips_at_once() {
    let u = ui();
    let (j, slot) = job(&u, &Mem::new(), &target("empty"));
    run(j, slot).await;
    let s = state(&u.st);
    assert_eq!(
        (s["state"].as_str(), s["total"].as_i64()),
        (Some("done"), Some(0))
    );
    assert_eq!(u.st.blobs.snap().cfg.label(), target("empty").label());
}

#[tokio::test]
async fn api_guards_status_and_cancel() {
    let u = ui();
    u.register("admin@x", "pw").await;
    u.register("user@x", "pw").await;
    let a = u.session("admin@x", "pw").await;
    let n = u.session("user@x", "pw").await;
    for (m, p) in [
        ("POST", "/ui/api/storage/migrate"),
        ("GET", "/ui/api/storage/migration"),
        ("POST", "/ui/api/storage/migration/cancel"),
    ] {
        assert_eq!(u.req(m, p, &n, "{}").await.status, 403, "{m} {p}");
        assert_eq!(u.req(m, p, "", "{}").await.status, 401, "{m} {p}");
    }
    assert_eq!(
        u.req("GET", "/ui/api/storage/migration", &a, "")
            .await
            .status,
        404
    );
    let same = json!({"backend": "local"}).to_string();
    let r = u.req("POST", "/ui/api/storage/migrate", &a, &same).await;
    assert_eq!(r.status, 400, "{}", r.body);
    assert!(r.body.contains("already keeps files there"));
    let s3 = json!({"backend": "s3", "endpoint": "http://127.0.0.1:1", "bucket": "b",
        "key": "AKIAMOVEKEY", "secret": SECRET})
    .to_string();
    // an unreachable target is refused before any job exists
    let r = u.req("POST", "/ui/api/storage/migrate", &a, &s3).await;
    assert_eq!(r.status, 400, "{}", r.body);
    assert!(r.body.contains("Cannot reach"), "{}", r.body);
    assert!(!r.body.contains(SECRET) && !r.body.contains("AKIAMOVEKEY"));
    assert_eq!(
        u.req("GET", "/ui/api/storage/migration", &a, "")
            .await
            .status,
        404
    );
    let r = u
        .req("POST", "/ui/api/storage/migration/cancel", &a, "")
        .await;
    assert_eq!(r.status, 409);

    // a live job: a second start is 409; status and GET /storage report it without secrets
    let (j, slot) = job(&u, &Mem::slow(), &target("b"));
    drop(slot);
    u.st.blobs.mirror_on(j.new.clone()).await;
    let r = u.req("POST", "/ui/api/storage/migrate", &a, &s3).await;
    assert_eq!(r.status, 409, "{}", r.body);
    let m = u.req("GET", "/ui/api/storage/migration", &a, "").await;
    assert_eq!(m.json()["state"], "copying");
    assert_eq!(m.json()["to"]["bucket"], "b");
    assert_eq!(m.json()["from"]["backend"], "local");
    let g = u.req("GET", "/ui/api/storage", &a, "").await;
    assert_eq!(g.json()["migration"]["state"], "copying");
    let c = u
        .req("POST", "/ui/api/storage/migration/cancel", &a, "")
        .await;
    assert_eq!(c.status, 200, "{}", c.body);
    assert_eq!(c.json()["state"], "cancelled");
    assert!(u.st.blobs.snap().mirror.is_none());
    let audit = u.req("GET", "/ui/api/audit", &a, "").await;
    for text in [&m.body, &g.body, &c.body, &audit.body] {
        assert!(
            !text.contains(SECRET) && !text.contains("AKIAMOVEKEY"),
            "{text}"
        );
    }
    let e = &audit.json()[0];
    assert_eq!(e["event"], "storage.migration.cancelled");
    assert_eq!(e["user"], "admin@x");
}
