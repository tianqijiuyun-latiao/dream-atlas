use super::{run_blocking_ipc, AgentStreamChunkEvent, AppState};
use crate::error::{envelope_from_result, IpcEnvelope};
use crate::models::*;
use crate::services::agent_service;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub async fn cmd_agent_list_sessions(
    state: State<'_, AppState>,
) -> Result<IpcEnvelope<Vec<AgentSessionDto>>, ()> {
    let db = Arc::clone(&state.db);
    run_blocking_ipc(move || agent_service::list_sessions(&db)).await
}

#[tauri::command]
pub fn cmd_agent_create_session(
    state: State<'_, AppState>,
    title: Option<String>,
    skill_mode: Option<String>,
    linked_dream_id: Option<String>,
) -> IpcEnvelope<AgentSessionDto> {
    envelope_from_result(agent_service::create_session(
        &state.db,
        title,
        skill_mode,
        linked_dream_id,
    ))
}

#[tauri::command]
pub fn cmd_agent_delete_session(
    state: State<'_, AppState>,
    session_id: String,
) -> IpcEnvelope<()> {
    envelope_from_result(agent_service::delete_session(&state.db, &session_id))
}

#[tauri::command]
pub async fn cmd_agent_get_messages(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<IpcEnvelope<Vec<AgentMessageDto>>, ()> {
    let db = Arc::clone(&state.db);
    run_blocking_ipc(move || agent_service::get_session_messages(&db, &session_id)).await
}

#[tauri::command]
pub async fn cmd_agent_send_message(
    state: State<'_, AppState>,
    input: AgentSendInput,
) -> Result<IpcEnvelope<AgentReplyDto>, ()> {
    Ok(envelope_from_result(
        agent_service::send_agent_message(&state.db, input).await,
    ))
}

#[tauri::command]
pub async fn cmd_agent_send_message_stream(
    app: AppHandle,
    state: State<'_, AppState>,
    input: AgentSendInput,
) -> Result<IpcEnvelope<AgentReplyDto>, ()> {
    let stream_id = input
        .stream_id
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("st_{}", uuid::Uuid::new_v4().simple()));
    let session_id = input.session_id.clone();
    let cancel_flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut map) = state.agent_cancels.lock() {
        map.insert(stream_id.clone(), Arc::clone(&cancel_flag));
    }

    let app_clone = app.clone();
    let sid_clone = stream_id.clone();
    let res = agent_service::send_agent_message_stream(&state.db, input, cancel_flag, move |delta| {
        let _ = app_clone.emit(
            "agent://stream-chunk",
            AgentStreamChunkEvent {
                stream_id: sid_clone.clone(),
                session_id: session_id.clone(),
                delta: delta.to_string(),
            },
        );
    })
    .await;

    if let Ok(mut map) = state.agent_cancels.lock() {
        map.remove(&stream_id);
    }

    Ok(envelope_from_result(res))
}

#[tauri::command]
pub fn cmd_agent_cancel_stream(state: State<'_, AppState>, stream_id: String) -> IpcEnvelope<bool> {
    let mut cancelled = false;
    if let Ok(map) = state.agent_cancels.lock() {
        if let Some(flag) = map.get(&stream_id) {
            flag.store(true, Ordering::Relaxed);
            cancelled = true;
        }
    }
    envelope_from_result(Ok(cancelled))
}

#[tauri::command]
pub async fn cmd_agent_list_skills(
    state: State<'_, AppState>,
) -> Result<IpcEnvelope<Vec<AgentSkillDto>>, ()> {
    let db = Arc::clone(&state.db);
    run_blocking_ipc(move || agent_service::list_skills(&db)).await
}

#[tauri::command]
pub fn cmd_agent_upsert_skill(
    state: State<'_, AppState>,
    input: AgentSkillSaveInput,
) -> IpcEnvelope<AgentSkillDto> {
    envelope_from_result(agent_service::upsert_skill(&state.db, input))
}

#[tauri::command]
pub fn cmd_agent_delete_skill(
    state: State<'_, AppState>,
    skill_id: String,
) -> IpcEnvelope<()> {
    envelope_from_result(agent_service::delete_skill(&state.db, &skill_id))
}

#[tauri::command]
pub fn cmd_agent_reset_skill(
    state: State<'_, AppState>,
    skill_id: String,
) -> IpcEnvelope<AgentSkillDto> {
    envelope_from_result(agent_service::reset_builtin_skill(&state.db, &skill_id))
}

#[tauri::command]

pub async fn cmd_agent_fetch_skill_url(url: String) -> Result<IpcEnvelope<String>, ()> {
    Ok(envelope_from_result(
        agent_service::fetch_skill_markdown_from_url(&url).await,
    ))
}

