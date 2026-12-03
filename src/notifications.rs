//! Websocket hub: one JSON text frame per event, fan-out to the user's other devices.
use crate::auth::DevUser;
use crate::util::now;
use crate::St;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::response::Response;
use axum::routing::get;
use axum::Router;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tokio::sync::mpsc;

type Subs = HashMap<String, Vec<(u64, String, mpsc::Sender<String>)>>;

#[derive(Default)]
pub struct Hub {
    subs: Mutex<Subs>,
    next: AtomicU64,
}

impl Hub {
    fn add(&self, uid: &str, dev: &str, tx: mpsc::Sender<String>) -> u64 {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        self.subs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(uid.into())
            .or_default()
            .push((id, dev.into(), tx));
        id
    }

    fn remove(&self, uid: &str, id: u64) {
        if let Some(v) = self
            .subs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get_mut(uid)
        {
            v.retain(|s| s.0 != id);
        }
    }

    /// Skips sockets of the source device. A full queue (64) drops the message.
    fn publish(&self, uid: &str, src: &str, msg: &str) {
        if let Some(v) = self.subs.lock().unwrap_or_else(|e| e.into_inner()).get(uid) {
            for (_, dev, tx) in v.iter().filter(|s| s.1 != src) {
                if tx.try_send(msg.to_string()).is_err() {
                    tracing::debug!("ws queue full for {uid}/{dev}, dropped");
                }
            }
        }
    }
}

/// Sends `SyncComplete` and returns its message id (Unix ns).
pub fn sync_complete(st: &St, uid: &str, src_device: &str) -> String {
    let id = now().as_nanos().to_string();
    let msg = serde_json::json!({"message": {"attributes": {
        "auth0UserID": uid, "event": "SyncComplete", "sourceDeviceDesc": "", "sourceDeviceID": src_device
    }, "messageid": id}});
    st.hub.publish(uid, src_device, &msg.to_string());
    id
}

pub fn routes() -> Router<St> {
    Router::new().route("/notifications/ws/json/1", get(ws))
}

async fn ws(State(st): State<St>, u: DevUser, up: WebSocketUpgrade) -> Response {
    up.on_upgrade(move |sock| run(st, u, sock))
}

async fn run(st: St, u: DevUser, mut sock: WebSocket) {
    let (tx, mut rx) = mpsc::channel::<String>(64);
    let id = st.hub.add(&u.uid, &u.device_id, tx);
    tracing::info!("ws connected: {} {}", u.uid, u.device_id);
    loop {
        tokio::select! {
            m = rx.recv() => {
                let Some(m) = m else { break };
                let sent = tokio::time::timeout(Duration::from_secs(10), sock.send(Message::Text(m.into()))).await;
                if !matches!(sent, Ok(Ok(()))) { break; }
            }
            r = sock.recv() => if matches!(r, None | Some(Err(_)) | Some(Ok(Message::Close(_)))) { break },
        }
    }
    st.hub.remove(&u.uid, id);
    tracing::info!("ws closed: {} {}", u.uid, u.device_id);
}
