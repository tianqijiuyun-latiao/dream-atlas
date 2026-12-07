use super::AppState;
use crate::error::{envelope_from_result, IpcEnvelope};
use crate::models::*;
use crate::services::{ai_adapter, runtime_manager};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, State};

#[tauri::command]
pub fn cmd_ai_get_config(state: State<'_, AppState>) -> IpcEnvelope<AiConfigDto> {
    envelope_from_result(ai_adapter::get_ai_config(&state.db))
}

#[tauri::command]
pub fn cmd_ai_save_config(
    state: State<'_, AppState>,
    input: AiSaveConfigInput,
) -> IpcEnvelope<AiConfigDto> {
    envelope_from_result(ai_adapter::save_ai_config(&state.db, input))
}

#[tauri::command]
pub async fn cmd_ai_test_connection(state: State<'_, AppState>) -> Result<IpcEnvelope<String>, ()> {
    Ok(envelope_from_result(
        ai_adapter::test_ai_connection(&state.db).await,
    ))
}

#[tauri::command]
pub async fn cmd_ai_extract_entities(
    state: State<'_, AppState>,
    dream_id: String,
) -> Result<IpcEnvelope<(Vec<AiCandidateDto>, Vec<EntityDto>)>, ()> {
    Ok(envelope_from_result(
        ai_adapter::extract_entities_for_dream(&state.db, &dream_id).await,
    ))
}

#[tauri::command]
pub async fn cmd_ai_interpret_reply(
    state: State<'_, AppState>,
    dream_id: String,
    perspective: String,
    user_message: String,
) -> Result<IpcEnvelope<Vec<AiChatMessageDto>>, ()> {
    Ok(envelope_from_result(
        ai_adapter::interpret_reply_for_dream(&state.db, &dream_id, &perspective, &user_message)
            .await,
    ))
}

#[tauri::command]

pub fn cmd_ai_list_providers(state: State<'_, AppState>) -> IpcEnvelope<Vec<AiProviderDto>> {
    envelope_from_result(ai_adapter::list_providers(&state.db))
}

#[tauri::command]
pub fn cmd_ai_upsert_provider(
    state: State<'_, AppState>,
    input: AiProviderSaveInput,
) -> IpcEnvelope<Vec<AiProviderDto>> {
    envelope_from_result(ai_adapter::upsert_provider(&state.db, input))
}

#[tauri::command]
pub fn cmd_ai_delete_provider(
    state: State<'_, AppState>,
    provider_id: String,
) -> IpcEnvelope<Vec<AiProviderDto>> {
    envelope_from_result(ai_adapter::delete_provider(&state.db, &provider_id))
}

#[tauri::command]
pub fn cmd_ai_activate_provider(
    state: State<'_, AppState>,
    provider_id: String,
) -> IpcEnvelope<Vec<AiProviderDto>> {
    envelope_from_result(ai_adapter::activate_provider(&state.db, &provider_id))
}

#[tauri::command]
pub async fn cmd_ai_test_provider(
    state: State<'_, AppState>,
    provider_id: String,
) -> Result<IpcEnvelope<ProviderTestResultDto>, ()> {
    Ok(envelope_from_result(
        ai_adapter::test_provider_connection(&state.db, &provider_id).await,
    ))
}

#[tauri::command]
pub async fn cmd_ai_fetch_models(
    state: State<'_, AppState>,
    provider_id: String,
) -> Result<IpcEnvelope<Vec<String>>, ()> {
    Ok(envelope_from_result(
        ai_adapter::fetch_provider_models(&state.db, &provider_id).await,
    ))
}

#[tauri::command]
pub async fn cmd_ai_probe_models(
    state: State<'_, AppState>,
    input: ProbeModelsInput,
) -> Result<IpcEnvelope<Vec<ProviderModelItemDto>>, ()> {
    Ok(envelope_from_result(
        ai_adapter::probe_provider_models(&state.db, input).await,
    ))
}

#[tauri::command]

pub async fn cmd_ai_story_branch(
    state: State<'_, AppState>,
    input: StoryBranchInput,
) -> Result<IpcEnvelope<StoryBranchResultDto>, ()> {
    Ok(envelope_from_result(
        ai_adapter::generate_story_branch(&state.db, input).await,
    ))
}

#[tauri::command]
pub async fn cmd_ai_generate_storyboard(
    state: State<'_, AppState>,
    dream_id: String,
) -> Result<IpcEnvelope<StoryboardResultDto>, ()> {
    Ok(envelope_from_result(
        ai_adapter::generate_storyboard(&state.db, &dream_id).await,
    ))
}

#[tauri::command]
pub async fn cmd_ai_rebuild_embeddings(
    state: State<'_, AppState>,
) -> Result<IpcEnvelope<VectorIndexStatusDto>, ()> {
    Ok(envelope_from_result(
        ai_adapter::rebuild_all_embeddings(&state.db).await,
    ))
}

#[tauri::command]
pub fn cmd_ai_vector_status(state: State<'_, AppState>) -> IpcEnvelope<VectorIndexStatusDto> {
    envelope_from_result(ai_adapter::get_vector_status(&state.db))
}

#[tauri::command]

pub async fn cmd_ai_probe_embeddings(
    state: State<'_, AppState>,
) -> Result<IpcEnvelope<EmbedProbeResultDto>, ()> {
    Ok(envelope_from_result(
        ai_adapter::probe_embedding_capabilities(&state.db).await,
    ))
}

#[tauri::command]
pub fn cmd_ai_set_embed_model(
    state: State<'_, AppState>,
    embed_model: String,
) -> IpcEnvelope<AiProviderDto> {
    envelope_from_result(ai_adapter::set_active_provider_embed_model(
        &state.db,
        &embed_model,
    ))
}

#[tauri::command]
pub async fn cmd_runtime_get_status(
    state: State<'_, AppState>,
) -> Result<IpcEnvelope<RuntimeStatusDto>, ()> {
    Ok(envelope_from_result(
        runtime_manager::get_runtime_status(&state.db).await,
    ))
}

#[tauri::command]
pub async fn cmd_runtime_install_whisper(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
    model_tier: String,
) -> Result<IpcEnvelope<RuntimeStatusDto>, ()> {
    let tid = if task_id.trim().is_empty() {
        format!("rt_{}", uuid::Uuid::new_v4().simple())
    } else {
        task_id
    };
    let cancel_flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut map) = state.runtime_cancels.lock() {
        map.insert(tid.clone(), Arc::clone(&cancel_flag));
    }
    let res = runtime_manager::install_whisper_runtime(
        &app,
        &state.db,
        &tid,
        &model_tier,
        cancel_flag,
    )
    .await;
    if let Ok(mut map) = state.runtime_cancels.lock() {
        map.remove(&tid);
    }
    Ok(envelope_from_result(res))
}

#[tauri::command]
pub async fn cmd_runtime_uninstall_whisper(
    state: State<'_, AppState>,
) -> Result<IpcEnvelope<RuntimeStatusDto>, ()> {
    Ok(envelope_from_result(
        runtime_manager::uninstall_whisper_runtime(&state.db).await,
    ))
}

#[tauri::command]
pub async fn cmd_runtime_install_ollama(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<IpcEnvelope<RuntimeStatusDto>, ()> {
    let tid = if task_id.trim().is_empty() {
        format!("rt_{}", uuid::Uuid::new_v4().simple())
    } else {
        task_id
    };
    let cancel_flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut map) = state.runtime_cancels.lock() {
        map.insert(tid.clone(), Arc::clone(&cancel_flag));
    }
    let res = runtime_manager::install_ollama_runtime(&app, &state.db, &tid, cancel_flag).await;
    if let Ok(mut map) = state.runtime_cancels.lock() {
        map.remove(&tid);
    }
    Ok(envelope_from_result(res))
}

#[tauri::command]
pub async fn cmd_runtime_start_ollama(
    state: State<'_, AppState>,
) -> Result<IpcEnvelope<RuntimeStatusDto>, ()> {
    Ok(envelope_from_result(
        runtime_manager::start_ollama_service(&state.db).await,
    ))
}

#[tauri::command]
pub async fn cmd_runtime_pull_ollama_model(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
    model_name: String,
) -> Result<IpcEnvelope<RuntimeStatusDto>, ()> {
    let tid = if task_id.trim().is_empty() {
        format!("rt_{}", uuid::Uuid::new_v4().simple())
    } else {
        task_id
    };
    let cancel_flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut map) = state.runtime_cancels.lock() {
        map.insert(tid.clone(), Arc::clone(&cancel_flag));
    }
    let res = runtime_manager::pull_ollama_model(
        &app,
        &state.db,
        &tid,
        &model_name,
        cancel_flag,
    )
    .await;
    if let Ok(mut map) = state.runtime_cancels.lock() {
        map.remove(&tid);
    }
    Ok(envelope_from_result(res))
}

#[tauri::command]
pub fn cmd_runtime_cancel_task(state: State<'_, AppState>, task_id: String) -> IpcEnvelope<bool> {
    let mut cancelled = false;
    if let Ok(map) = state.runtime_cancels.lock() {
        if let Some(flag) = map.get(&task_id) {
            flag.store(true, Ordering::Relaxed);
            cancelled = true;
        }
    }
    envelope_from_result(Ok(cancelled))
}

