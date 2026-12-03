//! The built React app (ui/dist), compiled into the binary. SPA fallback to index.html.
use crate::util::{empty, err_json};
use axum::http::{header, Method, Uri};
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

fn serve(path: &str) -> Option<Response> {
    let f = Ui::get(path)?;
    let cache = if path.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    Some(
        (
            [
                (header::CONTENT_TYPE, f.metadata.mimetype().to_string()),
                (header::CACHE_CONTROL, cache.into()),
            ],
            f.data,
        )
            .into_response(),
    )
}

pub async fn fallback(method: Method, uri: Uri) -> Response {
    let path = uri.path();
    if method != Method::GET && method != Method::HEAD {
        return empty(404);
    }
    let p = path.trim_start_matches('/');
    if let Some(r) = (!p.is_empty()).then(|| serve(p)).flatten() {
        return r;
    }
    if is_api(path) {
        return err_json(404, "not found");
    }
    serve("index.html").unwrap_or_else(|| empty(404))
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
