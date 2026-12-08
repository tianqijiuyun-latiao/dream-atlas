use crate::db::Database;
use crate::services::{inbox_watcher::InboxWatcherManager, lan_drop_service::LanDropManager};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{atomic::AtomicBool, Arc, Mutex};

pub struct AppState {
    pub db: Arc<Database>,
    pub watcher: Arc<InboxWatcherManager>,
    pub lan_drop: Arc<LanDropManager>,
    pub quitting: Arc<AtomicBool>,
    pub agent_cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
    pub runtime_cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AgentStreamChunkEvent {
    stream_id: String,
    session_id: String,
    delta: String,
}

pub(crate) async fn run_blocking_ipc<T, F>(f: F) -> Result<crate::error::IpcEnvelope<T>, ()>
where
    T: Send + 'static,
    F: FnOnce() -> crate::error::AppResult<T> + Send + 'static,
{
    let res = tauri::async_runtime::spawn_blocking(f)
        .await
        .unwrap_or_else(|e| {
            Err(crate::error::AppError::Internal(format!(
                "后台任务异常: {e}"
            )))
        });
    Ok(crate::error::envelope_from_result(res))
}

pub mod agent;
pub mod ai;
pub mod desktop;
pub mod media;
pub mod vault;
