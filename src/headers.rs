//! Security headers on every response. CSP only on HTML; HSTS only when PUBLIC_TLS=true.
use axum::http::header::{self, HeaderName, HeaderValue};
use axum::response::Response;
use base64::Engine;
use sha2::{Digest, Sha256};
use std::sync::LazyLock;
use tower_http::compression::predicate::{DefaultPredicate, Predicate};

/// 'sha256-…' for every inline <script> in the page (the no-flash theme script).
fn script_hashes(html: &str) -> String {
    html.split("<script")
        .skip(1)
        .filter_map(|t| {
            let (attrs, rest) = t.split_once('>')?;
            let body = rest.split_once("</script>")?.0;
            (!attrs.contains("src=")).then(|| {
                format!(
                    " 'sha256-{}'",
                    base64::engine::general_purpose::STANDARD.encode(Sha256::digest(body))
                )
            })
        })
        .collect()
}

fn csp(html: &str) -> String {
    format!(
        "default-src 'self'; script-src 'self'{}; style-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; \
         connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
        script_hashes(html)
    )
}

static CSP: LazyLock<HeaderValue> = LazyLock::new(|| {
    let html = crate::embed::Ui::get("index.html")
        .map(|f| String::from_utf8_lossy(&f.data).into_owned())
        .unwrap_or_default();
    HeaderValue::from_str(&csp(&html)).unwrap()
});
static HSTS: LazyLock<bool> =
    LazyLock::new(|| std::env::var("PUBLIC_TLS").is_ok_and(|v| v.trim() == "true"));

/// br/gzip for the web UI and /ui/api only (device sync stays byte-exact). Skips already-packed
/// payloads: downloads (octet-stream), PDF, EPUB, zip, fonts, images.
pub fn compression() -> tower_http::compression::CompressionLayer<impl Predicate> {
    use tower_http::compression::predicate::NotForContentType as Not;
    let p = DefaultPredicate::new()
        .and(Not::const_new("application/octet-stream"))
        .and(Not::const_new("application/pdf"))
        .and(Not::const_new("application/epub"))
        .and(Not::const_new("application/zip"))
        .and(Not::const_new("font/"));
    tower_http::compression::CompressionLayer::new().compress_when(p)
}

pub async fn layer(mut r: Response) -> Response {
    let html = r
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.starts_with("text/html"));
    let h = r.headers_mut();
    for (k, v) in [
        ("x-content-type-options", "nosniff"),
        ("x-frame-options", "DENY"),
        ("referrer-policy", "strict-origin-when-cross-origin"),
        (
            "permissions-policy",
            "camera=(), microphone=(), geolocation=()",
        ),
    ] {
        h.insert(HeaderName::from_static(k), HeaderValue::from_static(v));
    }
    if *HSTS {
        h.insert(
            header::STRICT_TRANSPORT_SECURITY,
            HeaderValue::from_static("max-age=31536000"),
        );
    }
    if html {
        h.insert(header::CONTENT_SECURITY_POLICY, CSP.clone());
    }
    r
}

#[cfg(test)]
mod tests {
    #[test]
    fn hashes_inline_scripts_only() {
        let h = super::script_hashes(
            r#"<script>alert(1)</script><script type="module" src="/a.js"></script>"#,
        );
        // sha256("alert(1)"), base64
        assert_eq!(h, " 'sha256-bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI='");
    }
}
