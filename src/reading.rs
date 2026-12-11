//! EPUB reader state for the web viewer: the reading position per doc. Rows are scoped by user and
//! live in their own table, so an older binary simply ignores them.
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

pub async fn put_position(
    State(st): State<St>,
    w: WebUser,
    Path(id): Path<String>,
    b: Bytes,
) -> R {
    check_doc(&id)?;
    let p: Position = body(&b)?;
    check_cfi(&p.cfi)?;
    let pct = if p.pct.is_finite() { p.pct.clamp(0.0, 1.0) } else { 0.0 };
    st.db.set_position(&w.uid, &id, &p.cfi, pct).map_err(e500)?;
    Ok(empty(204))
}
