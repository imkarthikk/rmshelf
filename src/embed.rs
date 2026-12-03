//! The built React app (ui/dist), compiled into the binary. SPA fallback to index.html.
use crate::util::{empty, err_json};
use axum::http::{header, HeaderMap, Method, Uri};
use axum::response::{IntoResponse, Response};
use rust_embed::RustEmbed;

#[derive(RustEmbed)]
#[folder = "ui/dist"]
pub(crate) struct Ui;

/// Paths that never fall back to index.html.
const API: &[&str] = &[
    "/api",
    "/ui/api",
    "/sync",
    "/doc",
    "/token",
    "/discovery",
    "/service",
    "/notifications",
    "/blobstorage",
    "/settings/v1",
    "/analytics",
    "/integrations/v1",
    "/integrations/v2",
    "/passcode",
    "/screenshare",
    "/document-storage",
    "/storage",
    "/share",
    "/convert",
    "/health",
    "/v1",
    "/v2",
    "/report",
];

fn serve(path: &str, h: &HeaderMap) -> Option<Response> {
    let f = Ui::get(path)?;
    // weak: the compression layer may re-encode the body
    let tag = format!("W/\"{}\"", hex::encode(&f.metadata.sha256_hash()[..8]));
    let cache = if path.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    let hs = [
        (header::CONTENT_TYPE, f.metadata.mimetype().to_string()),
        (header::CACHE_CONTROL, cache.into()),
        (header::ETAG, tag.clone()),
    ];
    if crate::util::fresh(h, &tag) {
        return Some((axum::http::StatusCode::NOT_MODIFIED, hs).into_response());
    }
    Some((hs, f.data).into_response())
}

pub async fn fallback(method: Method, uri: Uri, h: HeaderMap) -> Response {
    let path = uri.path();
    if method != Method::GET && method != Method::HEAD {
        return empty(404);
    }
    let p = path.trim_start_matches('/');
    if let Some(r) = (!p.is_empty()).then(|| serve(p, &h)).flatten() {
        return r;
    }
    if is_api(path) {
        return err_json(404, "not found");
    }
    serve("index.html", &h).unwrap_or_else(|| empty(404))
}

fn is_api(path: &str) -> bool {
    API.iter()
        .any(|a| path == *a || path.starts_with(&format!("{a}/")))
}

#[cfg(test)]
mod tests {
    #[test]
    fn ui_routes_share_prefixes_with_device_apis() {
        for p in ["/settings", "/settings/storage", "/integrations", "/admin"] {
            assert!(!super::is_api(p), "{p} is a UI route");
        }
        for p in [
            "/settings/v1/beta",
            "/integrations/v1/",
            "/integrations/v2/instances",
            "/ui/api/x",
        ] {
            assert!(super::is_api(p), "{p} is an API path");
        }
    }
}
