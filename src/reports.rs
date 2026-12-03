//! Discovery, health, device reports and the stubbed endpoints (PROTOCOL 4, 8.9, 10, 11).
use crate::util::empty;
use crate::St;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde_json::json;

async fn ok() -> Response {
    empty(200)
}
async fn bad() -> Response {
    empty(400)
}
async fn fail() -> Response {
    empty(500)
}
async fn none() -> Json<serde_json::Value> {
    Json(json!([]))
}

pub fn routes() -> Router<St> {
    Router::new()
        .route("/health", get(|| async { "ok" }))
        .route(
            "/discovery/v1/endpoints",
            get(|State(st): State<St>| async move {
                Json(json!({"notifications": st.cfg.host, "webapp": st.cfg.host}))
            }),
        )
        .route(
            "/discovery/v1/webapp",
            get(|State(st): State<St>| async move {
                Json(json!({"Host": st.cfg.host, "Status": "OK"}))
            }),
        )
        .route("/service/json/1/{service}", get(service))
        .route("/sync/reports/v1", post(report))
        .route(
            "/settings/v1/beta",
            get(|| async { Json(json!({"enrolled": false, "available": true})) }).post(ok),
        )
        .route(
            "/analytics/v2/events",
            post(|| async { (StatusCode::CREATED, Json(json!({"message": "Success"}))) }),
        )
        .route("/v1/reports", post(ok))
        .route("/v2/reports", post(ok))
        .route("/report/v1", post(ok))
        .route("/v2/events", post(ok))
        .route("/api/v2/document", post(fail))
        .route("/share/v1/email", post(fail))
        .route("/api/v1/page", post(bad))
        .route("/convert/v1/handwriting", post(bad))
        .route(
            "/passcode/v1/resets/{id}",
            post(|| async { empty(201) }).get(|| async { empty(404) }),
        )
        .route("/document-storage/json/2/docs", get(none))
        .route("/document-storage/json/2/upload/request", put(none))
        .route("/document-storage/json/2/upload/update-status", put(none))
        .route("/document-storage/json/2/delete", put(none))
        .route("/storage/{token}", get(bad).put(bad))
}

/// Old firmware: always the literal default host, the proxy resolves it.
async fn service(Path(s): Path<String>) -> Response {
    let host = if s == "blob-storage" {
        "https://local.appspot.com"
    } else {
        "local.appspot.com"
    };
    Json(json!({"Host": host, "Status": "OK"})).into_response()
}

async fn report(body: Bytes) -> Response {
    tracing::info!("device report: {}", String::from_utf8_lossy(&body));
    empty(200)
}
