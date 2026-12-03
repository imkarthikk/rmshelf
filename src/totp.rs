//! Opt-in TOTP 2FA for web sign-in (RFC 6238: SHA1, 6 digits, 30 s, ±1 step) and one-time recovery codes.
//! The base32 secret is stored as-is in the users table: DATADIR's file permissions protect it.
//! Device/tablet tokens never pass through here.
use crate::auth::{check_password, WebUser};
use crate::db::Db;
use crate::util::*;
use crate::{audit, St};
use axum::body::Bytes;
use axum::extract::{ConnectInfo, Path, State};
use axum::http::HeaderMap;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use hmac::{Hmac, Mac};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::json;
use std::collections::HashSet;
use std::net::SocketAddr;

type R = Result<Response, Response>;
const B32: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

pub fn b32_encode(b: &[u8]) -> String {
    let (mut out, mut buf, mut bits) = (String::new(), 0u32, 0);
    for &x in b {
        buf = buf << 8 | x as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(B32[(buf >> bits & 31) as usize] as char);
        }
    }
    if bits > 0 {
        out.push(B32[(buf << (5 - bits) & 31) as usize] as char);
    }
    out
}

pub fn b32_decode(s: &str) -> Option<Vec<u8>> {
    let (mut out, mut buf, mut bits) = (vec![], 0u32, 0);
    for c in s.bytes().filter(|c| !matches!(c, b'=' | b' ')) {
        buf = buf << 5 | B32.iter().position(|&x| x == c.to_ascii_uppercase())? as u32;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    Some(out)
}

/// HOTP value for one 30 s step.
pub fn code(key: &[u8], step: u64) -> u32 {
    let mut m = Hmac::<sha1::Sha1>::new_from_slice(key).expect("hmac takes any key");
    m.update(&step.to_be_bytes());
    let h = m.finalize().into_bytes();
    let o = (h[19] & 15) as usize;
    (u32::from_be_bytes([h[o], h[o + 1], h[o + 2], h[o + 3]]) & 0x7fff_ffff) % 1_000_000
}

/// The step whose code is `input` (±1 step around `now`), only if newer than `last` (replay guard).
pub fn verify(secret: &str, input: &str, now: u64, last: i64) -> Option<i64> {
    let key = b32_decode(secret)?;
    if input.len() != 6 || !input.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n: u32 = input.parse().ok()?;
    let t = (now / 30) as i64;
    (t - 1..=t + 1).find(|&s| s > last && code(&key, s as u64) == n)
}

fn norm(c: &str) -> String {
    c.chars()
        .filter(char::is_ascii_alphanumeric)
        .collect::<String>()
        .to_lowercase()
}

/// 8 codes `xxxxx-xxxxx` (50 bits each) and the stored form: comma-joined SHA-256 hashes.
pub fn recovery_codes() -> (Vec<String>, String) {
    let codes: Vec<String> = (0..8)
        .map(|_| {
            let s = b32_encode(&rand::random::<[u8; 7]>()).to_lowercase();
            format!("{}-{}", &s[..5], &s[5..10])
        })
        .collect();
    let stored = codes
        .iter()
        .map(|c| sha256_hex(norm(c).as_bytes()))
        .collect::<Vec<_>>()
        .join(",");
    (codes, stored)
}

/// The stored list without `input`, when `input` is one of its codes.
pub fn use_recovery(stored: &str, input: &str) -> Option<String> {
    let h = sha256_hex(norm(input).as_bytes());
    let left: Vec<&str> = stored
        .split(',')
        .filter(|x| !x.is_empty() && *x != h)
        .collect();
    (left.len() < stored.split(',').filter(|x| !x.is_empty()).count()).then(|| left.join(","))
}

fn uri_enc(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-._@".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

/// QR as a standalone SVG (black on white, 4-module quiet zone).
fn qr_svg(text: &str) -> String {
    let q = qrcodegen::QrCode::encode_text(text, qrcodegen::QrCodeEcc::Medium)
        .expect("otpauth URI fits a QR code");
    let n = q.size();
    let mut d = String::new();
    for y in 0..n {
        for x in 0..n {
            if q.get_module(x, y) {
                d += &format!("M{},{}h1v1h-1z", x + 4, y + 4);
            }
        }
    }
    let w = n + 8;
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {w}" shape-rendering="crispEdges"><rect width="{w}" height="{w}" fill="#fff"/><path d="{d}" fill="#000"/></svg>"##
    )
}

// ---------- storage ----------

/// Additive, idempotent: ALTER fails with "duplicate column" on a second run, which is ignored.
pub fn migrate(c: &rusqlite::Connection) {
    for col in [
        "totp_secret TEXT",
        "totp_enabled INTEGER NOT NULL DEFAULT 0",
        "totp_pending TEXT",
        "totp_step INTEGER NOT NULL DEFAULT 0",
        "totp_recovery TEXT NOT NULL DEFAULT ''",
    ] {
        let _ = c.execute(&format!("ALTER TABLE users ADD COLUMN {col}"), []);
    }
}

impl Db {
    pub fn totp_enabled_users(&self) -> rusqlite::Result<HashSet<String>> {
        let c = self.c();
        let mut s = c.prepare("SELECT id FROM users WHERE totp_enabled = 1")?;
        let v = s.query_map([], |r| r.get(0))?.collect();
        v
    }

    /// `(enabled, recovery codes left)`.
    fn totp_status(&self, uid: &str) -> rusqlite::Result<(bool, usize)> {
        self.c().query_row(
            "SELECT totp_enabled, totp_recovery FROM users WHERE id = ?1",
            [uid],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get::<_, String>(1)?
                        .split(',')
                        .filter(|x| !x.is_empty())
                        .count(),
                ))
            },
        )
    }

    fn totp_clear(&self, uid: &str) -> rusqlite::Result<usize> {
        self.c().execute(
            "UPDATE users SET totp_secret = NULL, totp_enabled = 0, totp_pending = NULL, totp_step = 0, totp_recovery = '' WHERE id = ?1",
            [uid],
        )
    }

    /// Checks a TOTP code or a recovery code and burns it, under one lock (no double use).
    /// `Ok(true)` = accepted. Users without 2FA always get `Ok(false)`.
    pub fn totp_check(&self, uid: &str, input: &str) -> rusqlite::Result<bool> {
        let c = self.c();
        let row: Option<(String, i64, String)> = c
            .query_row("SELECT totp_secret, totp_step, totp_recovery FROM users WHERE id = ?1 AND totp_enabled = 1", [uid], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })
            .optional()?;
        let Some((secret, last, rec)) = row else {
            return Ok(false);
        };
        let input = input.trim().replace(' ', "");
        if let Some(step) = verify(&secret, &input, now().as_secs(), last) {
            c.execute(
                "UPDATE users SET totp_step = ?2 WHERE id = ?1",
                params![uid, step],
            )?;
            return Ok(true);
        }
        if let Some(left) = use_recovery(&rec, &input) {
            c.execute(
                "UPDATE users SET totp_recovery = ?2 WHERE id = ?1",
                params![uid, left],
            )?;
            return Ok(true);
        }
        Ok(false)
    }
}

/// Login gate, called only after the password matched. `Err` = 401 `2fa_required` (no code, or a wrong one).
pub fn login_gate(st: &St, uid: &str, code: &str, ip: &str) -> Result<(), Response> {
    if !st.db.totp_status(uid).map_err(e500)?.0 {
        return Ok(());
    }
    if !code.trim().is_empty() && st.db.totp_check(uid, code).map_err(e500)? {
        return Ok(());
    }
    if !code.trim().is_empty() {
        audit::log(&st.db, uid, ip, "2fa.failure", "login");
    }
    Err(err_json(401, "2fa_required"))
}

// ---------- routes ----------

pub fn routes() -> Router<St> {
    Router::new()
        .route("/ui/api/2fa", get(status))
        .route("/ui/api/2fa/setup", post(setup))
        .route("/ui/api/2fa/enable", post(enable))
        .route("/ui/api/2fa/disable", post(disable))
        .route("/ui/api/users/{id}/2fa", delete(admin_disable))
}

#[derive(Deserialize)]
struct Req {
    #[serde(default)]
    code: String,
    #[serde(default)]
    password: String,
}

fn req(b: &[u8]) -> Result<Req, Response> {
    serde_json::from_slice(b).map_err(|e| err_json(400, e))
}

async fn status(State(st): State<St>, w: WebUser) -> R {
    let (on, left) = st.db.totp_status(&w.uid).map_err(e500)?;
    Ok(Json(json!({"enabled": on, "recoveryCodesLeft": left})).into_response())
}

async fn setup(State(st): State<St>, w: WebUser) -> R {
    if st.db.totp_status(&w.uid).map_err(e500)?.0 {
        return Err(err_json(400, "two-factor authentication is already on"));
    }
    let secret = b32_encode(&rand::random::<[u8; 20]>());
    st.db
        .c()
        .execute(
            "UPDATE users SET totp_pending = ?2 WHERE id = ?1",
            params![w.uid, secret],
        )
        .map_err(e500)?;
    let uri = format!("otpauth://totp/rmshelf:{}?secret={secret}&issuer=rmshelf&algorithm=SHA1&digits=6&period=30", uri_enc(&w.uid));
    Ok(Json(json!({"secret": secret, "otpauthUri": uri, "qrSvg": qr_svg(&uri)})).into_response())
}

async fn enable(
    State(st): State<St>,
    w: WebUser,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
    b: Bytes,
) -> R {
    let r = req(&b)?;
    let (codes, stored) = recovery_codes();
    let c = st.db.c();
    let pending: Option<String> = c
        .query_row(
            "SELECT totp_pending FROM users WHERE id = ?1 AND totp_enabled = 0",
            [&w.uid],
            |r| r.get(0),
        )
        .optional()
        .map_err(e500)?
        .flatten();
    let pending = pending.ok_or_else(|| err_json(400, "start setup first"))?;
    let step = verify(&pending, r.code.trim(), now().as_secs(), 0)
        .ok_or_else(|| err_json(400, "That code is not correct"))?;
    c.execute(
        "UPDATE users SET totp_secret = totp_pending, totp_pending = NULL, totp_enabled = 1, totp_step = ?2, totp_recovery = ?3 WHERE id = ?1",
        params![w.uid, step, stored],
    )
    .map_err(e500)?;
    drop(c); // audit::log takes the same DB lock
    audit::log(
        &st.db,
        &w.uid,
        &audit::client_ip(peer, &h),
        "2fa.enabled",
        "",
    );
    Ok(Json(json!({"recoveryCodes": codes})).into_response())
}

async fn disable(
    State(st): State<St>,
    w: WebUser,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
    b: Bytes,
) -> R {
    let ip = audit::client_ip(peer, &h);
    let r = req(&b)?;
    let u = st
        .db
        .user(&w.uid)
        .map_err(e500)?
        .ok_or_else(|| err_json(401, "unauthorized"))?;
    if !check_password(&r.password, &u.password) {
        return Err(err_json(400, "That password is not correct"));
    }
    if !st.db.totp_check(&w.uid, &r.code).map_err(e500)? {
        audit::log(&st.db, &w.uid, &ip, "2fa.failure", "disable");
        return Err(err_json(400, "That code is not correct"));
    }
    st.db.totp_clear(&w.uid).map_err(e500)?;
    audit::log(&st.db, &w.uid, &ip, "2fa.disabled", "");
    Ok(empty(200))
}

async fn admin_disable(
    State(st): State<St>,
    w: WebUser,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> R {
    if !w.is_admin {
        return Err(err_json(403, "forbidden"));
    }
    if st.db.totp_clear(&id).map_err(e500)? == 0 {
        return Err(err_json(404, "user not found"));
    }
    audit::log(
        &st.db,
        &id,
        &audit::client_ip(peer, &h),
        "2fa.disabled",
        &format!("by admin {}", w.uid),
    );
    Ok(empty(200))
}

#[cfg(test)]
mod tests {
    use super::*;

    // RFC 6238 Appendix B, SHA1 seed "12345678901234567890", last 6 digits.
    #[test]
    fn rfc6238_vectors() {
        let key = b"12345678901234567890";
        for (t, want) in [
            (59u64, 287082),
            (1111111109, 81804),
            (1111111111, 50471),
            (1234567890, 5924),
            (2000000000, 279037),
            (20000000000, 353130),
        ] {
            assert_eq!(code(key, t / 30), want, "t={t}");
        }
        let s = b32_encode(key);
        assert_eq!(s, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        assert_eq!(b32_decode(&s.to_lowercase()).unwrap(), key);
    }

    #[test]
    fn skew_and_replay() {
        let s = b32_encode(b"12345678901234567890");
        let at = |t: u64| format!("{:06}", code(b"12345678901234567890", t / 30));
        let now = 1111111109;
        assert_eq!(verify(&s, &at(now), now, 0), Some(37037036));
        assert!(verify(&s, &at(now - 30), now, 0).is_some(), "one step back");
        assert!(
            verify(&s, &at(now + 30), now, 0).is_some(),
            "one step ahead"
        );
        assert!(verify(&s, &at(now - 90), now, 0).is_none(), "too old");
        assert!(verify(&s, &at(now), now, 37037036).is_none(), "replay");
        assert!(verify(&s, "12345", now, 0).is_none() && verify(&s, "abcdef", now, 0).is_none());
    }

    #[test]
    fn recovery_single_use() {
        let (codes, stored) = recovery_codes();
        assert_eq!(codes.len(), 8);
        let left = use_recovery(&stored, &codes[3].to_uppercase()).expect("case-insensitive");
        assert!(use_recovery(&left, &codes[3]).is_none(), "used once");
        assert!(
            use_recovery(&left, &codes[0].replace('-', "")).is_some(),
            "dash optional"
        );
        assert!(use_recovery("", "abcde-fghij").is_none());
    }

    #[test]
    fn db_flow() {
        let db = Db::open(":memory:");
        migrate(&db.c());
        migrate(&db.c()); // idempotent
        db.create_user("a@x", "h").unwrap();
        assert!(!db.totp_check("a@x", "000000").unwrap(), "2FA off");
        let (codes, stored) = recovery_codes();
        let s = b32_encode(b"12345678901234567890");
        db.c()
            .execute(
                "UPDATE users SET totp_secret = ?1, totp_enabled = 1, totp_recovery = ?2",
                params![s, stored],
            )
            .unwrap();
        let now_code = format!("{:06}", code(b"12345678901234567890", now().as_secs() / 30));
        assert!(db.totp_check("a@x", &now_code).unwrap());
        assert!(!db.totp_check("a@x", &now_code).unwrap(), "replay rejected");
        assert!(db.totp_check("a@x", &codes[0]).unwrap());
        assert!(
            !db.totp_check("a@x", &codes[0]).unwrap(),
            "recovery code burnt"
        );
        assert_eq!(db.totp_status("a@x").unwrap(), (true, 7));
        assert_eq!(db.totp_enabled_users().unwrap().len(), 1);
        db.totp_clear("a@x").unwrap();
        assert_eq!(db.totp_status("a@x").unwrap(), (false, 0));
    }
}
