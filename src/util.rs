use axum::http::{header::CONTENT_TYPE, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::{engine::general_purpose::STANDARD, Engine};
use sha2::{Digest, Sha256};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const B64: base64::engine::GeneralPurpose = STANDARD;

pub fn now() -> Duration {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
}

/// RFC 3339 UTC. `nanos: Some(_)` adds 9 fractional digits (Go RFC3339Nano style).
pub fn rfc3339(secs: i64, nanos: Option<u32>) -> String {
    // civil-from-days (Howard Hinnant)
    let (days, sod) = (secs.div_euclid(86400), secs.rem_euclid(86400));
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    let (hh, mm, ss) = (sod / 3600, sod % 3600 / 60, sod % 60);
    match nanos {
        Some(n) => format!("{y:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}.{n:09}Z"),
        None => format!("{y:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}Z"),
    }
}

pub fn now_rfc3339() -> String {
    let n = now();
    rfc3339(n.as_secs() as i64, Some(n.subsec_nanos()))
}

pub fn sha256_hex(b: &[u8]) -> String {
    hex::encode(Sha256::digest(b))
}

/// CRC-32C (Castagnoli), big-endian, base64: the `x-goog-hash` value.
pub fn crc32c_b64(b: &[u8]) -> String {
    B64.encode(crc32c::crc32c(b).to_be_bytes())
}

pub fn goog(b: &[u8]) -> (&'static str, String) {
    ("x-goog-hash", format!("crc32c={}", crc32c_b64(b)))
}

fn status(code: u16) -> StatusCode {
    StatusCode::from_u16(code).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR)
}

/// Empty body. Content-Type is set so the UI's error handler never sees a missing header.
pub fn empty(code: u16) -> Response {
    (
        status(code),
        [(CONTENT_TYPE, "text/plain; charset=utf-8")],
        "",
    )
        .into_response()
}

pub fn err_json(code: u16, msg: impl std::fmt::Display) -> Response {
    (
        status(code),
        Json(serde_json::json!({ "error": msg.to_string() })),
    )
        .into_response()
}

pub fn e500(e: impl std::fmt::Display) -> Response {
    tracing::error!("{e}");
    err_json(500, e)
}

/// If-None-Match matches `tag` (weak comparison: proxies may add or drop the W/ prefix).
pub fn fresh(h: &axum::http::HeaderMap, tag: &str) -> bool {
    let bare = |t: &str| t.trim().trim_start_matches("W/").to_string();
    h.get(axum::http::header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(',').any(|t| bare(t) == bare(tag)))
}

pub fn uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc32c_examples() {
        assert_eq!(crc32c::crc32c(b"123456789"), 0xE306_9283);
        assert_eq!(crc32c_b64(b"3\n"), "7irl8A==");
        let body = br#"{"generation":1,"hash":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855","schemaVersion":3}"#;
        assert_eq!(crc32c_b64(body), "+9fU5Q==");
    }

    #[test]
    fn if_none_match() {
        let h = |v: &str| {
            let mut m = axum::http::HeaderMap::new();
            m.insert(axum::http::header::IF_NONE_MATCH, v.parse().unwrap());
            m
        };
        assert!(fresh(&h(r#"W/"a""#), r#"W/"a""#));
        assert!(fresh(&h(r#""x", "a""#), r#"W/"a""#), "list, strong form");
        assert!(!fresh(&h(r#"W/"b""#), r#"W/"a""#));
        assert!(!fresh(&axum::http::HeaderMap::new(), r#"W/"a""#));
    }

    #[test]
    fn rfc3339_format() {
        assert_eq!(rfc3339(0, None), "1970-01-01T00:00:00Z");
        assert_eq!(
            rfc3339(1_764_759_600, Some(5)),
            "2025-12-03T11:00:00.000000005Z"
        );
        assert_eq!(rfc3339(951_782_400, None), "2000-02-29T00:00:00Z");
    }
}
