//! EPUB reader state for the web viewer: reading position and highlights per doc. Rows are scoped
//! by user and live in their own tables, so an older binary simply ignores them.
use crate::auth::WebUser;
use crate::db::Db;
use crate::util::*;
use crate::St;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::Json;
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

type R = Result<Response, Response>;

const MAX_CFI: usize = 2048;
const MAX_TEXT: usize = 20_000; // a long passage, never a whole chapter
const COLORS: [&str; 4] = ["yellow", "green", "blue", "pink"];

fn body<T: serde::de::DeserializeOwned>(b: &[u8]) -> Result<T, Response> {
    serde_json::from_slice(b).map_err(|e| err_json(400, e))
}

fn check_doc(id: &str) -> Result<(), Response> {
    if id.is_empty() || id.len() > 128 {
        return Err(err_json(400, "bad document id"));
    }
    Ok(())
}

fn check_cfi(cfi: &str) -> Result<(), Response> {
    if !cfi.starts_with("epubcfi(") || cfi.len() > MAX_CFI {
        return Err(err_json(400, "bad location"));
    }
    Ok(())
}

impl Db {
    pub fn position(&self, uid: &str, doc: &str) -> rusqlite::Result<Option<(String, f64)>> {
        self.c()
            .query_row(
                "SELECT cfi, pct FROM reading_positions WHERE user_id = ?1 AND doc_id = ?2",
                [uid, doc],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
    }

    pub fn set_position(&self, uid: &str, doc: &str, cfi: &str, pct: f64) -> rusqlite::Result<()> {
        self.c().execute(
            "INSERT INTO reading_positions(user_id, doc_id, cfi, pct, updated) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(user_id, doc_id) DO UPDATE SET cfi = excluded.cfi, pct = excluded.pct, updated = excluded.updated",
            params![uid, doc, cfi, pct, now_rfc3339()],
        )?;
        Ok(())
    }
}

pub struct Highlight {
    pub id: i64,
    pub cfi: String,
    pub text: String,
    pub color: String,
    pub note: String,
    created: String,
}

impl Highlight {
    fn json(&self) -> Value {
        json!({"id": self.id, "cfi": self.cfi, "text": self.text, "color": self.color,
               "note": self.note, "created": self.created})
    }
}

const HL_COLS: &str = "id, cfi, text, color, note, created";
fn row_hl(r: &rusqlite::Row) -> rusqlite::Result<Highlight> {
    Ok(Highlight {
        id: r.get(0)?,
        cfi: r.get(1)?,
        text: r.get(2)?,
        color: r.get(3)?,
        note: r.get(4)?,
        created: r.get(5)?,
    })
}

impl Db {
    pub fn highlights(&self, uid: &str, doc: &str) -> rusqlite::Result<Vec<Highlight>> {
        let c = self.c();
        let mut q = c.prepare(&format!(
            "SELECT {HL_COLS} FROM highlights WHERE user_id = ?1 AND doc_id = ?2 ORDER BY id"
        ))?;
        let v = q.query_map([uid, doc], row_hl)?.collect();
        v
    }

    fn highlight(&self, uid: &str, id: i64) -> rusqlite::Result<Option<Highlight>> {
        self.c()
            .query_row(
                &format!("SELECT {HL_COLS} FROM highlights WHERE user_id = ?1 AND id = ?2"),
                params![uid, id],
                row_hl,
            )
            .optional()
    }
}

fn check_color(c: &str) -> Result<(), Response> {
    if !COLORS.contains(&c) {
        return Err(err_json(400, "bad color"));
    }
    Ok(())
}

fn check_len(s: &str, what: &str) -> Result<(), Response> {
    if s.chars().count() > MAX_TEXT {
        return Err(err_json(400, format!("{what} is too long")));
    }
    Ok(())
}

pub async fn highlights(State(st): State<St>, w: WebUser, Path(id): Path<String>) -> R {
    check_doc(&id)?;
    let v: Vec<Value> = st
        .db
        .highlights(&w.uid, &id)
        .map_err(e500)?
        .iter()
        .map(Highlight::json)
        .collect();
    Ok(Json(v).into_response())
}

#[derive(Deserialize)]
struct NewHighlight {
    cfi: String,
    text: String,
    color: String,
    #[serde(default)]
    note: String,
}

pub async fn add_highlight(
    State(st): State<St>,
    w: WebUser,
    Path(id): Path<String>,
    b: Bytes,
) -> R {
    check_doc(&id)?;
    let h: NewHighlight = body(&b)?;
    check_cfi(&h.cfi)?;
    check_color(&h.color)?;
    check_len(&h.note, "note")?;
    let text = h.text.trim();
    if text.is_empty() {
        return Err(err_json(400, "nothing selected"));
    }
    check_len(text, "selection")?;
    let row = {
        let c = st.db.c();
        c.execute(
            "INSERT INTO highlights(user_id, doc_id, cfi, text, color, note, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![w.uid, id, h.cfi, text, h.color, h.note.trim(), now_rfc3339()],
        )
        .map_err(e500)?;
        c.last_insert_rowid()
    };
    let h = st
        .db
        .highlight(&w.uid, row)
        .map_err(e500)?
        .ok_or_else(|| empty(404))?;
    Ok((axum::http::StatusCode::CREATED, Json(h.json())).into_response())
}

#[derive(Deserialize)]
struct EditHighlight {
    color: Option<String>,
    note: Option<String>,
}

/// Colour and note only: the passage itself never changes.
pub async fn edit_highlight(State(st): State<St>, w: WebUser, Path(hid): Path<i64>, b: Bytes) -> R {
    let e: EditHighlight = body(&b)?;
    if let Some(c) = &e.color {
        check_color(c)?;
    }
    if let Some(n) = &e.note {
        check_len(n, "note")?;
    }
    let n = st
        .db
        .c()
        .execute(
            "UPDATE highlights SET color = COALESCE(?3, color), note = COALESCE(?4, note) WHERE user_id = ?1 AND id = ?2",
            params![w.uid, hid, e.color, e.note.as_deref().map(str::trim)],
        )
        .map_err(e500)?;
    if n == 0 {
        return Err(err_json(404, "highlight not found"));
    }
    let h = st
        .db
        .highlight(&w.uid, hid)
        .map_err(e500)?
        .ok_or_else(|| empty(404))?;
    Ok(Json(h.json()).into_response())
}

pub async fn remove_highlight(State(st): State<St>, w: WebUser, Path(hid): Path<i64>) -> R {
    let n = st
        .db
        .c()
        .execute(
            "DELETE FROM highlights WHERE user_id = ?1 AND id = ?2",
            params![w.uid, hid],
        )
        .map_err(e500)?;
    if n == 0 {
        return Err(err_json(404, "highlight not found"));
    }
    Ok(empty(204))
}

/// `null` until the doc has been opened once.
pub async fn get_position(State(st): State<St>, w: WebUser, Path(id): Path<String>) -> R {
    check_doc(&id)?;
    let p = st.db.position(&w.uid, &id).map_err(e500)?;
    Ok(Json(p.map_or(Value::Null, |(cfi, pct)| json!({"cfi": cfi, "pct": pct}))).into_response())
}

#[derive(Deserialize)]
struct Position {
    cfi: String,
    #[serde(default)]
    pct: f64,
}

pub async fn put_position(State(st): State<St>, w: WebUser, Path(id): Path<String>, b: Bytes) -> R {
    check_doc(&id)?;
    let p: Position = body(&b)?;
    check_cfi(&p.cfi)?;
    let pct = if p.pct.is_finite() {
        p.pct.clamp(0.0, 1.0)
    } else {
        0.0
    };
    st.db.set_position(&w.uid, &id, &p.cfi, pct).map_err(e500)?;
    Ok(empty(204))
}

/// Highlights made on the tablet, read from the doc's per-page `.rm` files: `[{page, text, color}]`
/// in page order. Read-only: nothing is ever written back.
pub async fn tablet_highlights(State(st): State<St>, w: WebUser, Path(id): Path<String>) -> R {
    check_doc(&id)?;
    let (root, _) = crate::sync::root_entries(&st, &w.uid).await?;
    let e = root
        .iter()
        .find(|e| e.name == id)
        .ok_or_else(|| err_json(404, "document not found"))?;
    let files =
        crate::sync::parse(&crate::blobs::read(&st, &w.uid, &e.hash).await?).map_err(e500)?;
    let out: Vec<Value> = tablet_list(&st, &w.uid, &id, &files)
        .await?
        .into_iter()
        .map(|(n, text, color)| json!({"page": n, "text": text, "color": color}))
        .collect();
    Ok(Json(out).into_response())
}

/// (page, text, colour) of every tablet highlight in doc `id`, whose index lists `files`.
pub async fn tablet_list(
    st: &St,
    uid: &str,
    id: &str,
    files: &[crate::sync::Entry],
) -> Result<Vec<(usize, String, &'static str)>, Response> {
    use futures::StreamExt;
    let ids = match files.iter().find(|f| f.name.ends_with(".content")) {
        Some(f) => crate::notebook::page_ids(&crate::blobs::read(st, uid, &f.hash).await?),
        None => vec![],
    };
    // only pages the tablet wrote on have a .rm file
    let wanted: Vec<(usize, String)> = ids
        .iter()
        .enumerate()
        .filter_map(|(n, (p, _))| {
            let rm = format!("{id}/{p}.rm");
            files
                .iter()
                .find(|f| f.name == rm)
                .map(|f| (n + 1, f.hash.clone()))
        })
        .collect();
    let pages = futures::stream::iter(wanted)
        .map(|(n, h)| async move {
            crate::blobs::read(st, uid, &h)
                .await
                .map(|b| (n, crate::notebook::highlights(&b)))
        })
        .buffered(16)
        .collect::<Vec<Result<_, Response>>>()
        .await;
    let mut out = vec![];
    for p in pages {
        let (n, hs) = p?;
        out.extend(hs.into_iter().map(|(text, color)| (n, text, color)));
    }
    Ok(out)
}
