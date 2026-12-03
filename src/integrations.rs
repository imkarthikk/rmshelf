//! Integrations, provider `localfs` only: web CRUD (docs/UI_API.md "Integrations") and the tablet
//! browse/download/upload endpoints (docs/PROTOCOL.md 10.1). Table `integrations` lives in db.rs SCHEMA.
//! Every path is confined to one root (`INTEGRATIONS_DIR_ROOT`, default `DATADIR/files`).
use crate::auth::{DevUser, WebUser};
use crate::util::*;
use crate::{audit, St};
use axum::body::{Body, Bytes};
use axum::extract::{ConnectInfo, Path as P, Query, State};
use axum::http::{header, HeaderMap};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, put};
use axum::{Json, Router};
use base64::engine::general_purpose::URL_SAFE;
use base64::Engine;
use futures::StreamExt;
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::ErrorKind::{AlreadyExists, NotFound};
use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

type R = Result<Response, Response>;

const LOCALFS: &str = "localfs";
const ROOT_ID: &str = "root";
const MAX_DEPTH: u32 = 5;
const BAD_PATH: &str = "Pick a folder inside the root. Do not use .. or start with /.";

pub fn routes() -> Router<St> {
    let mut r = Router::new()
        .route("/ui/api/integrations", get(list).post(create))
        .route("/ui/api/integrations/root", get(root_info))
        .route("/ui/api/integrations/{id}", put(update).delete(remove))
        .route("/integrations/v1/", get(dev_list))
        .route("/integrations/v2/instances", get(dev_list));
    for p in ["/integrations/v1", "/integrations/v2/storage"] {
        r = r
            .route(&format!("{p}/{{int}}/folders/{{id}}"), get(browse))
            .route(
                &format!("{p}/{{int}}/files/{{id}}"),
                get(download).post(upload),
            )
            .route(&format!("{p}/{{int}}/files/{{id}}/metadata"), get(metadata));
    }
    r
}

// ---------- paths ----------

/// The one allowed root, canonical, created on first use.
pub fn root(st: &St) -> std::io::Result<PathBuf> {
    let r = std::env::var("INTEGRATIONS_DIR_ROOT")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| st.cfg.datadir.join("files"));
    std::fs::create_dir_all(&r)?;
    r.canonicalize()
}

/// `rel` under the canonical `base`, or `None` when it leaves `base`: absolute, `..`, or a symlink
/// (also a dangling one) that points out. The path may not exist yet; its existing part is checked.
pub fn resolve(base: &Path, rel: &str) -> Option<PathBuf> {
    let mut p = base.to_path_buf();
    for c in Path::new(rel).components() {
        match c {
            Component::Normal(n) => p.push(n),
            Component::CurDir => {}
            _ => return None,
        }
    }
    let mut a = p.as_path();
    loop {
        match a.canonicalize() {
            Ok(c) if !c.starts_with(base) => return None,
            Ok(c) if a == p => return Some(c),
            Ok(c) => return Some(c.join(p.strip_prefix(a).ok()?)),
            // a dangling symlink also reports NotFound: refuse it, a write would follow it
            Err(e) if e.kind() == NotFound && a.symlink_metadata().is_err() => a = a.parent()?,
            Err(_) => return None,
        }
    }
}

/// `"a/./b/"` → `"a/b"`: what is stored and shown. Assumes `resolve` accepted it.
fn clean(rel: &str) -> String {
    Path::new(rel)
        .components()
        .filter_map(|c| match c {
            Component::Normal(n) => n.to_str(),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn enc(rel: &str) -> String {
    URL_SAFE.encode(rel)
}

/// Tablet id → path under the integration dir (`root` = the dir itself).
fn dec(base: &Path, id: &str) -> Option<PathBuf> {
    if id == ROOT_ID {
        return Some(base.to_path_buf());
    }
    let s = String::from_utf8(URL_SAFE.decode(id).ok()?).ok()?;
    resolve(base, s.strip_prefix('/').unwrap_or(&s))
}

fn mime(name: &str) -> Option<(&str, &str, &'static str)> {
    let (stem, ext) = name.rsplit_once('.')?;
    let m = match ext.to_ascii_lowercase().as_str() {
        "pdf" => "application/pdf",
        "epub" => "application/epub+zip",
        _ => return None,
    };
    Some((stem, ext, m))
}

/// Upload title → safe file stem: no separators or control chars, no leading dots, ≤ 200 bytes.
pub fn safe_name(n: &str) -> String {
    let mut s: String = n
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '/' | '\\' | ':'))
        .collect();
    s = s.trim().trim_start_matches(['.', ' ']).to_string();
    while s.len() > 200 {
        s.pop();
    }
    if s.is_empty() {
        "Untitled".into()
    } else {
        s
    }
}

fn max_upload_mb() -> u64 {
    std::env::var("INTEGRATIONS_MAX_UPLOAD_MB")
        .ok()
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(200)
}

// ---------- storage ----------

struct Integ {
    id: String,
    name: String,
    path: String,
    created: String,
}

impl Integ {
    fn ui(&self) -> Value {
        json!({"ID": self.id, "Name": self.name, "Provider": LOCALFS, "Path": self.path})
    }
}

fn row(r: &rusqlite::Row) -> rusqlite::Result<Integ> {
    let cfg: String = r.get(2)?;
    let path = serde_json::from_str::<Value>(&cfg).unwrap_or_default()["path"]
        .as_str()
        .unwrap_or("")
        .to_string();
    Ok(Integ {
        id: r.get(0)?,
        name: r.get(1)?,
        path,
        created: r.get(3)?,
    })
}

fn all(st: &St, uid: &str) -> Result<Vec<Integ>, Response> {
    let c = st.db.c();
    let mut s = c
        .prepare("SELECT id, name, config, created_at FROM integrations WHERE user_id = ?1 ORDER BY created_at, rowid")
        .map_err(e500)?;
    let v: rusqlite::Result<Vec<Integ>> = s.query_map([uid], row).map_err(e500)?.collect();
    v.map_err(e500)
}

fn one(st: &St, uid: &str, id: &str) -> Result<Integ, Response> {
    st.db
        .c()
        .query_row(
            "SELECT id, name, config, created_at FROM integrations WHERE user_id = ?1 AND id = ?2",
            [uid, id],
            row,
        )
        .optional()
        .map_err(e500)?
        .ok_or_else(|| err_json(404, "not found"))
}

// ---------- web CRUD ----------

#[derive(Deserialize)]
struct Input {
    #[serde(default, alias = "Name")]
    name: Option<String>,
    #[serde(default, alias = "Provider")]
    provider: Option<String>,
    #[serde(default, alias = "Path")]
    path: Option<String>,
}

/// Checks shared by create and update: provider, admin, name, path (created when missing).
fn validate(st: &St, w: &WebUser, b: &[u8]) -> Result<(String, String), Response> {
    let i: Input = serde_json::from_slice(b).map_err(|e| err_json(400, e))?;
    if i.provider.as_deref().unwrap_or(LOCALFS) != LOCALFS {
        return Err(err_json(501, "provider not supported"));
    }
    if !w.is_admin {
        return Err(err_json(
            403,
            "Only an admin can add or change a directory integration.",
        ));
    }
    let name = i.name.unwrap_or_default().trim().to_string();
    if name.is_empty() {
        return Err(err_json(400, "Name is required."));
    }
    let rel = i.path.unwrap_or_default();
    let root = root(st).map_err(e500)?;
    let bad = || err_json(400, BAD_PATH);
    let full = resolve(&root, rel.trim()).ok_or_else(bad)?;
    std::fs::create_dir_all(&full).map_err(|_| bad())?;
    if !full.is_dir() {
        return Err(bad());
    }
    Ok((name, clean(rel.trim())))
}

fn ip(peer: SocketAddr, h: &HeaderMap) -> String {
    audit::client_ip(peer, h)
}

async fn list(State(st): State<St>, w: WebUser) -> R {
    let v: Vec<Value> = all(&st, &w.uid)?.iter().map(Integ::ui).collect();
    Ok(Json(v).into_response())
}

async fn root_info(State(st): State<St>, w: WebUser) -> R {
    if !w.is_admin {
        return Err(err_json(403, "forbidden"));
    }
    let r = root(&st).map_err(e500)?;
    Ok(Json(json!({"root": r.display().to_string()})).into_response())
}

async fn create(
    State(st): State<St>,
    w: WebUser,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
    b: Bytes,
) -> R {
    let (name, path) = validate(&st, &w, &b)?;
    let i = Integ {
        id: uuid(),
        name,
        path,
        created: now_rfc3339(),
    };
    st.db
        .c()
        .execute(
            "INSERT INTO integrations(id, user_id, name, provider, config, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![i.id, w.uid, i.name, LOCALFS, json!({"path": i.path}).to_string(), i.created],
        )
        .map_err(e500)?;
    let d = format!("{:?} path {:?}", i.name, i.path);
    audit::log(&st.db, &w.uid, &ip(peer, &h), "integration.created", &d);
    Ok(Json(i.ui()).into_response())
}

async fn update(
    State(st): State<St>,
    w: WebUser,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
    P(id): P<String>,
    b: Bytes,
) -> R {
    let (name, path) = validate(&st, &w, &b)?;
    let mut i = one(&st, &w.uid, &id)?;
    st.db
        .c()
        .execute(
            "UPDATE integrations SET name = ?3, config = ?4 WHERE user_id = ?1 AND id = ?2",
            params![w.uid, id, name, json!({"path": path}).to_string()],
        )
        .map_err(e500)?;
    (i.name, i.path) = (name, path);
    let d = format!("{:?} path {:?}", i.name, i.path);
    audit::log(&st.db, &w.uid, &ip(peer, &h), "integration.updated", &d);
    Ok(Json(i.ui()).into_response())
}

async fn remove(
    State(st): State<St>,
    w: WebUser,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
    P(id): P<String>,
) -> R {
    let i = one(&st, &w.uid, &id)?;
    st.db
        .c()
        .execute(
            "DELETE FROM integrations WHERE user_id = ?1 AND id = ?2",
            [&w.uid, &id],
        )
        .map_err(e500)?;
    let d = format!("{:?} path {:?}", i.name, i.path);
    audit::log(&st.db, &w.uid, &ip(peer, &h), "integration.deleted", &d);
    Ok(empty(202))
}

// ---------- tablet ----------

async fn dev_list(State(st): State<St>, d: DevUser) -> R {
    let v: Vec<Value> = all(&st, &d.uid)?
        .iter()
        .map(|i| {
            json!({"added": i.created, "id": i.id, "issues": "", "name": i.name,
                   "provider": LOCALFS, "providerType": LOCALFS, "userID": d.uid})
        })
        .collect();
    Ok(Json(json!({ "integrations": v })).into_response())
}

/// The user's integration and its directory (canonical, inside the root).
fn dir(st: &St, uid: &str, int: &str) -> Result<(Integ, PathBuf), Response> {
    let i = one(st, uid, int)?;
    let root = root(st).map_err(e500)?;
    let d = resolve(&root, &i.path)
        .filter(|d| d.is_dir())
        .ok_or_else(|| err_json(404, "integration folder is missing"))?;
    Ok((i, d))
}

fn folder(id: &str, name: &str) -> Value {
    json!({"folderID": id, "id": id, "name": name, "path": "", "files": [], "subFolders": []})
}

/// Go `visitDir`: `rel` is `/`-rooted under `base`. Skips symlinks, dot files and non-PDF/EPUB files.
fn visit(base: &Path, rel: &str, depth: u32, out: &mut Value) -> std::io::Result<()> {
    if depth == 0 {
        return Ok(());
    }
    let mut es: Vec<_> = std::fs::read_dir(base.join(rel.trim_start_matches('/')))?
        .filter_map(Result::ok)
        .collect();
    es.sort_by_key(|e| e.file_name());
    for e in es {
        let (Ok(name), Ok(ft)) = (e.file_name().into_string(), e.file_type()) else {
            continue;
        };
        if name.starts_with('.') || ft.is_symlink() {
            continue;
        }
        let p = format!("{}/{name}", rel.trim_end_matches('/'));
        let id = enc(&p);
        if ft.is_dir() {
            let mut f = folder(&id, &name);
            visit(base, &p, depth - 1, &mut f)?;
            out["subFolders"].as_array_mut().unwrap().push(f);
        } else if let Some((stem, ext, m)) = mime(&name) {
            let md = e.metadata()?;
            let t = md
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .unwrap_or_default();
            out["files"].as_array_mut().unwrap().push(json!({
                "dateChanged": rfc3339(t.as_secs() as i64, None), "fileExtension": ext,
                "fileID": id, "fileType": ext, "id": id, "name": stem,
                "providedFileType": m, "supportedFileTypes": [m], "size": md.len(),
                "sourceFileType": m}));
        }
    }
    Ok(())
}

fn nf() -> Response {
    err_json(404, "not found")
}

async fn browse(
    State(st): State<St>,
    d: DevUser,
    P((int, id)): P<(String, String)>,
    Query(q): Query<HashMap<String, String>>,
) -> R {
    let (_, base) = dir(&st, &d.uid, &int)?;
    let p = dec(&base, &id).filter(|p| p.is_dir()).ok_or_else(nf)?;
    let rel = format!("/{}", p.strip_prefix(&base).map_err(|_| nf())?.display());
    let name = if id == ROOT_ID {
        "LocalFS root".to_string()
    } else {
        p.file_name().unwrap_or_default().to_string_lossy().into()
    };
    let depth = q
        .get("folderDepth")
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(1)
        .clamp(1, MAX_DEPTH);
    let mut out = folder(&id, &name);
    visit(&base, &rel, depth, &mut out).map_err(e500)?;
    Ok(Json(out).into_response())
}

/// A file id → existing regular file inside the integration dir.
fn file(st: &St, uid: &str, int: &str, id: &str) -> Result<PathBuf, Response> {
    let (_, base) = dir(st, uid, int)?;
    dec(&base, id).filter(|p| p.is_file()).ok_or_else(nf)
}

async fn metadata(State(st): State<St>, d: DevUser, P((int, id)): P<(String, String)>) -> R {
    let p = file(&st, &d.uid, &int, &id)?;
    let name = p.file_name().unwrap_or_default().to_string_lossy();
    let (m, ext) = mime(&name).map_or(("", ""), |(_, e, m)| (m, e));
    Ok(Json(
        json!({"id": id, "name": name, "thumbnail": "", "sourceFileType": m,
                   "providedFileType": m, "fileType": ext}),
    )
    .into_response())
}

async fn download(State(st): State<St>, d: DevUser, P((int, id)): P<(String, String)>) -> R {
    let p = file(&st, &d.uid, &int, &id)?;
    let f = tokio::fs::File::open(&p).await.map_err(e500)?;
    let len = f.metadata().await.map_err(e500)?.len();
    let s = futures::stream::unfold(Some(f), |f| async move {
        let mut f = f?;
        let mut b = vec![0; 64 * 1024];
        match f.read(&mut b).await {
            Ok(0) => None,
            Ok(n) => {
                b.truncate(n);
                Some((Ok(Bytes::from(b)), Some(f)))
            }
            Err(e) => Some((Err(e), None)),
        }
    });
    Ok((
        [
            (header::CONTENT_TYPE, "application/octet-stream".to_string()),
            (header::CONTENT_LENGTH, len.to_string()),
        ],
        Body::from_stream(s),
    )
        .into_response())
}

#[allow(clippy::too_many_arguments)]
async fn upload(
    State(st): State<St>,
    d: DevUser,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
    P((int, folder_id)): P<(String, String)>,
    Query(q): Query<HashMap<String, String>>,
    body: Body,
) -> R {
    let (i, base) = dir(&st, &d.uid, &int)?;
    let folder = dec(&base, &folder_id)
        .filter(|p| p.is_dir())
        .ok_or_else(nf)?;
    let ext: String = q
        .get("fileType")
        .map(String::as_str)
        .unwrap_or("")
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(10)
        .collect();
    if ext.is_empty() {
        return Err(err_json(400, "fileType is required"));
    }
    let stem = safe_name(q.get("name").map(String::as_str).unwrap_or(""));
    let mb = max_upload_mb();
    let cap = mb.saturating_mul(1 << 20);
    let too_big = || err_json(413, format!("File is larger than {mb} MB."));
    let declared = h
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok()?.parse::<u64>().ok());
    if declared.is_some_and(|n| n > cap) {
        return Err(too_big());
    }

    // stream to a temp file next to the target, then link it in under a free name
    let tmp = folder.join(format!(".upload-{}.tmp", uuid()));
    let mut f = tokio::fs::File::create(&tmp).await.map_err(e500)?;
    let mut size = 0u64;
    let mut s = body.into_data_stream();
    let res = async {
        while let Some(c) = s.next().await {
            let c = c.map_err(|e| err_json(400, e))?;
            size += c.len() as u64;
            if size > cap {
                return Err(too_big());
            }
            f.write_all(&c).await.map_err(e500)?;
        }
        f.sync_all().await.map_err(e500)
    }
    .await;
    drop(f);
    let placed = match res {
        Ok(()) => place(&tmp, &folder, &stem, &ext),
        Err(r) => Err(r),
    };
    let _ = std::fs::remove_file(&tmp);
    let target = placed?;

    let rel = format!("/{}", target.strip_prefix(&base).map_err(e500)?.display());
    let detail = format!("{:?} {:?} {size} bytes", i.name, rel);
    audit::log(&st.db, &d.uid, &ip(peer, &h), "integration.upload", &detail);
    Ok(Json(json!({ "id": enc(&rel) })).into_response())
}

/// Never overwrite: `stem.ext`, then `stem (2).ext`, ... A hard link fails atomically when the name
/// is taken; filesystems without hard links fall back to check-then-rename.
fn place(tmp: &Path, folder: &Path, stem: &str, ext: &str) -> Result<PathBuf, Response> {
    for n in 1..1000 {
        let name = if n == 1 {
            format!("{stem}.{ext}")
        } else {
            format!("{stem} ({n}).{ext}")
        };
        let t = folder.join(name);
        match std::fs::hard_link(tmp, &t) {
            Ok(()) => return Ok(t),
            Err(e) if e.kind() == AlreadyExists => continue,
            Err(_) if t.symlink_metadata().is_err() => {
                std::fs::rename(tmp, &t).map_err(e500)?;
                return Ok(t);
            }
            Err(e) => return Err(e500(e)),
        }
    }
    Err(err_json(409, "too many files with this name"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("rmshelf-int-{}", uuid()));
        std::fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    #[test]
    fn resolve_rules() {
        let d = tmp();
        let root = d.join("root");
        std::fs::create_dir_all(root.join("Books")).unwrap();
        std::fs::create_dir_all(d.join("outside")).unwrap();
        assert_eq!(resolve(&root, "Books"), Some(root.join("Books")));
        assert_eq!(
            resolve(&root, "Books/"),
            Some(root.join("Books")),
            "trailing slash"
        );
        assert_eq!(
            resolve(&root, "./Books/./x"),
            Some(root.join("Books/x")),
            "missing part ok"
        );
        assert_eq!(resolve(&root, ""), Some(root.clone()), "empty = root");
        assert_eq!(
            resolve(&root, "Bücher/日本"),
            Some(root.join("Bücher/日本")),
            "unicode"
        );
        assert_eq!(resolve(&root, "../outside"), None);
        assert_eq!(resolve(&root, "Books/../../outside"), None);
        assert_eq!(resolve(&root, "Books/.."), None, "any .. is refused");
        assert_eq!(resolve(&root, "/etc"), None, "absolute");
        assert_eq!(resolve(&root, d.join("outside").to_str().unwrap()), None);
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(d.join("outside"), root.join("esc")).unwrap();
            std::os::unix::fs::symlink(d.join("gone"), root.join("dangling")).unwrap();
            std::os::unix::fs::symlink(root.join("Books"), root.join("inside")).unwrap();
            assert_eq!(resolve(&root, "esc"), None, "symlink escape");
            assert_eq!(resolve(&root, "esc/new/deeper"), None, "through a symlink");
            assert_eq!(resolve(&root, "dangling"), None, "dangling symlink");
            assert_eq!(resolve(&root, "inside"), Some(root.join("Books")));
        }
        assert_eq!(clean("./a//b/"), "a/b");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn upload_names() {
        assert_eq!(safe_name("../../etc/passwd"), "etcpasswd");
        assert_eq!(safe_name("..hidden"), "hidden");
        assert_eq!(safe_name("a\\b:c\u{0}d\n"), "abcd");
        assert_eq!(safe_name("  "), "Untitled");
        assert_eq!(safe_name("Notizen über Bücher"), "Notizen über Bücher");
        assert!(safe_name(&"é".repeat(300)).len() <= 200);
    }

    #[test]
    fn ids_are_go_url_base64() {
        assert_eq!(enc("/Books/a.pdf"), "L0Jvb2tzL2EucGRm");
        assert_eq!(enc("/a"), "L2E=", "padded");
    }
}
