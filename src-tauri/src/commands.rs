use crate::db::Database;
use crate::error::{envelope_from_result, AppError, AppResult, IpcEnvelope};
use crate::models::*;
use crate::services::{
    agent_service, ai_adapter, audio_service, backup_sync_service, epub_service,
    inbox_watcher::InboxWatcherManager, lan_drop_service::LanDropManager, media_service,
    runtime_manager, security, updater_service, vault_service,
};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tauri::{AppHandle, Emitter, State};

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
struct AgentStreamChunkEvent {
    stream_id: String,
    session_id: String,
    delta: String,
}

#[tauri::command]
pub fn cmd_vault_bootstrap(state: State<'_, AppState>) -> IpcEnvelope<VaultStateDto> {
    envelope_from_result(vault_service::load_vault_state(&state.db))
}

#[tauri::command]
pub fn cmd_vault_status(state: State<'_, AppState>) -> IpcEnvelope<VaultStatusDto> {
    envelope_from_result(vault_service::get_vault_status(
        &state.db,
        state.watcher.is_watching(),
    ))
}

#[tauri::command]
pub fn cmd_vault_reset_demo(state: State<'_, AppState>) -> IpcEnvelope<VaultStateDto> {
    envelope_from_result(vault_service::reset_demo_data(&state.db))
}

#[tauri::command]
pub fn cmd_vault_backup_snapshot(
    state: State<'_, AppState>,
    custom_dir: Option<String>,
) -> IpcEnvelope<BackupResultDto> {
    let dir_path = custom_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(std::path::Path::new);
    envelope_from_result(state.db.backup_wal_snapshot(dir_path))
}

#[tauri::command]
pub fn cmd_vault_export_to_file(
    state: State<'_, AppState>,
    file_path: String,
    mode: String,
) -> IpcEnvelope<usize> {
    envelope_from_result(vault_service::export_vault_to_file(
        &state.db,
        &file_path,
        &mode,
    ))
}

#[tauri::command]
pub fn cmd_settings_update(
    state: State<'_, AppState>,
    theme: Option<String>,
    ai_mode: Option<String>,
    hero_collapsed: Option<bool>,
    celebration_enabled: Option<bool>,
) -> IpcEnvelope<()> {
    envelope_from_result(vault_service::update_ui_settings(
        &state.db,
        theme,
        ai_mode,
        hero_collapsed,
        celebration_enabled,
    ))
}

#[tauri::command]
pub fn cmd_reality_log_upsert(
    state: State<'_, AppState>,
    log: RealityLogDto,
) -> IpcEnvelope<RealityLogDto> {
    envelope_from_result(vault_service::upsert_reality_log(&state.db, log))
}

#[tauri::command]
pub fn cmd_streak_mark_celebrated(
    state: State<'_, AppState>,
    milestone_days: i64,
) -> IpcEnvelope<Vec<i64>> {
    envelope_from_result(vault_service::mark_milestone_celebrated(
        &state.db,
        milestone_days,
    ))
}

#[tauri::command]
pub fn cmd_dream_upsert(
    state: State<'_, AppState>,
    dream: DreamRecordDto,
    sync_inline: bool,
) -> IpcEnvelope<(DreamRecordDto, Vec<EntityDto>)> {
    envelope_from_result(vault_service::upsert_dream(&state.db, dream, sync_inline))
}

#[tauri::command]
pub fn cmd_dream_delete(state: State<'_, AppState>, dream_id: String) -> IpcEnvelope<()> {
    envelope_from_result(vault_service::delete_dream(&state.db, &dream_id))
}

#[tauri::command]
pub fn cmd_dream_search(
    state: State<'_, AppState>,
    query: String,
) -> IpcEnvelope<SearchResultDto> {
    envelope_from_result(vault_service::search_vault(&state.db, &query))
}

#[tauri::command]
pub fn cmd_entity_link_manual(
    state: State<'_, AppState>,
    dream_id: String,
    entity_type: String,
    name: String,
) -> IpcEnvelope<EntityMutationDto> {
    envelope_from_result(vault_service::link_manual_entity(
        &state.db,
        &dream_id,
        &entity_type,
        &name,
    ))
}

#[tauri::command]
pub fn cmd_entity_unlink(
    state: State<'_, AppState>,
    dream_id: String,
    entity_id: String,
) -> IpcEnvelope<()> {
    envelope_from_result(vault_service::unlink_entity(&state.db, &dream_id, &entity_id))
}

#[tauri::command]
pub fn cmd_entity_ai_review(
    state: State<'_, AppState>,
    dream_id: String,
    name: String,
    entity_type: String,
    accept: bool,
) -> IpcEnvelope<(DreamRecordDto, Vec<EntityDto>)> {
    envelope_from_result(vault_service::review_ai_candidate(
        &state.db,
        &dream_id,
        &name,
        &entity_type,
        accept,
    ))
}

#[tauri::command]
pub fn cmd_series_create(
    state: State<'_, AppState>,
    dream_id: String,
    series_name: String,
) -> IpcEnvelope<DreamSeriesDto> {
    envelope_from_result(vault_service::create_series_for_dream(
        &state.db,
        &dream_id,
        &series_name,
    ))
}

#[tauri::command]
pub fn cmd_desensitize_add(
    state: State<'_, AppState>,
    find_text: String,
    replace_text: String,
    is_regex: Option<bool>,
) -> IpcEnvelope<DesensitizeRuleDto> {
    envelope_from_result(vault_service::add_desensitize_rule(
        &state.db,
        &find_text,
        &replace_text,
        is_regex.unwrap_or(false),
    ))
}

#[tauri::command]
pub fn cmd_desensitize_remove(state: State<'_, AppState>, rule_id: String) -> IpcEnvelope<()> {
    envelope_from_result(vault_service::remove_desensitize_rule(&state.db, &rule_id))
}

#[tauri::command]
pub fn cmd_desensitize_preview(
    state: State<'_, AppState>,
    dream_id: String,
) -> IpcEnvelope<DesensitizePreviewDto> {
    envelope_from_result(vault_service::preview_desensitize(&state.db, &dream_id))
}

#[tauri::command]
pub fn cmd_import_batch_paste(
    state: State<'_, AppState>,
    raw_text: String,
) -> IpcEnvelope<ImportSummaryDto> {
    envelope_from_result(vault_service::import_batch_paste(&state.db, &raw_text))
}

#[tauri::command]
pub fn cmd_import_files(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> IpcEnvelope<ImportSummaryDto> {
    envelope_from_result(vault_service::import_files(&state.db, &paths))
}

#[tauri::command]
pub fn cmd_inbox_set_watch_dir(
    app: AppHandle,
    state: State<'_, AppState>,
    dir: Option<String>,
) -> IpcEnvelope<Option<String>> {
    envelope_from_result(state.watcher.set_watch_dir(app, Arc::clone(&state.db), dir))
}

#[tauri::command]
pub fn cmd_inbox_scan_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> IpcEnvelope<ImportSummaryDto> {
    envelope_from_result(state.watcher.scan_now(&app, &state.db))
}

#[tauri::command]
pub fn cmd_square_publish(
    state: State<'_, AppState>,
    dream_id: String,
) -> IpcEnvelope<SquarePostDto> {
    envelope_from_result(vault_service::publish_to_square(&state.db, &dream_id))
}

#[tauri::command]
pub fn cmd_square_like(state: State<'_, AppState>, post_id: String) -> IpcEnvelope<i64> {
    envelope_from_result(vault_service::like_square_post(&state.db, &post_id))
}

#[tauri::command]
pub fn cmd_square_comment(
    state: State<'_, AppState>,
    post_id: String,
    text: String,
) -> IpcEnvelope<SquareCommentDto> {
    envelope_from_result(vault_service::comment_square_post(
        &state.db,
        &post_id,
        &text,
    ))
}

#[tauri::command]
pub fn cmd_atlas_get_layout(state: State<'_, AppState>) -> IpcEnvelope<Vec<AtlasNodePosDto>> {
    envelope_from_result(vault_service::get_atlas_layout(&state.db))
}

#[tauri::command]
pub fn cmd_atlas_save_positions(
    state: State<'_, AppState>,
    positions: Vec<AtlasNodePosDto>,
) -> IpcEnvelope<()> {
    envelope_from_result(vault_service::save_atlas_positions(&state.db, &positions))
}

#[tauri::command]
pub fn cmd_atlas_recompute_layout(
    state: State<'_, AppState>,
    clear_pins: Option<bool>,
) -> IpcEnvelope<Vec<AtlasNodePosDto>> {
    envelope_from_result(vault_service::recompute_atlas_layout(
        &state.db,
        clear_pins.unwrap_or(false),
    ))
}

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
pub fn cmd_security_set_pin(
    state: State<'_, AppState>,
    pin: Option<String>,
) -> IpcEnvelope<bool> {
    envelope_from_result(security::set_pin_lock(&state.db, pin.as_deref()))
}

#[tauri::command]
pub fn cmd_security_verify_pin(state: State<'_, AppState>, pin: String) -> IpcEnvelope<bool> {
    envelope_from_result(security::verify_pin_lock(&state.db, &pin))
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
pub fn cmd_agent_list_sessions(state: State<'_, AppState>) -> IpcEnvelope<Vec<AgentSessionDto>> {
    envelope_from_result(agent_service::list_sessions(&state.db))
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
pub fn cmd_agent_get_messages(
    state: State<'_, AppState>,
    session_id: String,
) -> IpcEnvelope<Vec<AgentMessageDto>> {
    envelope_from_result(agent_service::get_session_messages(&state.db, &session_id))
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
pub fn cmd_agent_list_skills(state: State<'_, AppState>) -> IpcEnvelope<Vec<AgentSkillDto>> {
    envelope_from_result(agent_service::list_skills(&state.db))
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
pub fn cmd_entity_update(
    state: State<'_, AppState>,
    entity_id: String,
    name: String,
    entity_type: String,
    aliases: Vec<String>,
    is_real_world: bool,
    description: String,
) -> IpcEnvelope<Vec<EntityDto>> {
    envelope_from_result(vault_service::update_entity(
        &state.db,
        &entity_id,
        &name,
        &entity_type,
        aliases,
        is_real_world,
        &description,
    ))
}

#[tauri::command]
pub fn cmd_entity_merge(
    state: State<'_, AppState>,
    source_id: String,
    target_id: String,
) -> IpcEnvelope<VaultStateDto> {
    envelope_from_result(vault_service::merge_entities(&state.db, &source_id, &target_id))
}

#[tauri::command]
pub fn cmd_dream_relation_add(
    state: State<'_, AppState>,
    source_dream_id: String,
    target_dream_id: String,
    relation_type: String,
) -> IpcEnvelope<Vec<DreamRelationDto>> {
    envelope_from_result(vault_service::add_dream_relation(
        &state.db,
        &source_dream_id,
        &target_dream_id,
        &relation_type,
    ))
}

#[tauri::command]
pub fn cmd_dream_relation_delete(
    state: State<'_, AppState>,
    relation_id: String,
) -> IpcEnvelope<Vec<DreamRelationDto>> {
    envelope_from_result(vault_service::delete_dream_relation(&state.db, &relation_id))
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
pub fn cmd_dream_similar(
    state: State<'_, AppState>,
    dream_id: String,
) -> IpcEnvelope<Vec<SimilarDreamDto>> {
    envelope_from_result(ai_adapter::find_similar_dreams_hybrid(&state.db, &dream_id, 5))
}

#[tauri::command]
pub fn cmd_audio_save_wav(
    state: State<'_, AppState>,
    base64_wav: String,
) -> IpcEnvelope<String> {
    envelope_from_result(audio_service::save_audio_wav(&state.db, &base64_wav))
}

#[tauri::command]
pub fn cmd_audio_read_wav(state: State<'_, AppState>, rel_path: String) -> IpcEnvelope<String> {
    envelope_from_result(audio_service::read_audio_wav_base64(&state.db, &rel_path))
}

#[tauri::command]
pub async fn cmd_audio_transcribe(
    state: State<'_, AppState>,
    rel_path: String,
) -> Result<IpcEnvelope<AudioTranscribeResultDto>, ()> {
    Ok(envelope_from_result(
        audio_service::transcribe_audio(&state.db, &rel_path).await,
    ))
}

#[tauri::command]
pub fn cmd_whisper_config_get(state: State<'_, AppState>) -> IpcEnvelope<WhisperConfigDto> {
    envelope_from_result(audio_service::get_whisper_config(&state.db))
}

#[tauri::command]
pub fn cmd_whisper_config_save(
    state: State<'_, AppState>,
    input: WhisperConfigDto,
) -> IpcEnvelope<WhisperConfigDto> {
    envelope_from_result(audio_service::save_whisper_config(&state.db, input))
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

#[tauri::command]
pub fn cmd_update_get_config(state: State<'_, AppState>) -> IpcEnvelope<UpdateConfigDto> {
    envelope_from_result(updater_service::get_update_config(&state.db))
}

#[tauri::command]
pub fn cmd_update_save_config(
    state: State<'_, AppState>,
    channel: String,
    auto_check: bool,
) -> IpcEnvelope<UpdateConfigDto> {
    envelope_from_result(updater_service::save_update_config(
        &state.db,
        &channel,
        auto_check,
    ))
}

#[tauri::command]
pub async fn cmd_update_check(
    state: State<'_, AppState>,
    channel: Option<String>,
    respect_skip: Option<bool>,
) -> Result<IpcEnvelope<UpdateCheckResultDto>, ()> {
    Ok(envelope_from_result(
        updater_service::check_for_updates(&state.db, channel, respect_skip.unwrap_or(false)).await,
    ))
}

#[tauri::command]
pub fn cmd_update_skip_version(
    state: State<'_, AppState>,
    version: Option<String>,
) -> IpcEnvelope<Option<String>> {
    envelope_from_result(updater_service::skip_update_version(
        &state.db,
        version.as_deref(),
    ))
}

#[tauri::command]
pub async fn cmd_update_download(
    app: AppHandle,
    state: State<'_, AppState>,
    asset: UpdateAssetDto,
) -> Result<IpcEnvelope<UpdateDownloadResultDto>, ()> {
    let cancel_flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut map) = state.runtime_cancels.lock() {
        map.insert("app_update".to_string(), Arc::clone(&cancel_flag));
    }
    let res = updater_service::download_update(&app, cancel_flag, asset).await;
    if let Ok(mut map) = state.runtime_cancels.lock() {
        map.remove("app_update");
    }
    Ok(envelope_from_result(res))
}

#[tauri::command]
pub fn cmd_update_cancel(state: State<'_, AppState>) -> IpcEnvelope<bool> {
    let mut cancelled = false;
    if let Ok(map) = state.runtime_cancels.lock() {
        if let Some(flag) = map.get("app_update") {
            flag.store(true, Ordering::Relaxed);
            cancelled = true;
        }
    }
    envelope_from_result(Ok(cancelled))
}

#[tauri::command]
pub fn cmd_update_apply_and_restart(
    app: AppHandle,
    state: State<'_, AppState>,
    staged_path: String,
    asset_kind: String,
) -> IpcEnvelope<()> {
    state.quitting.store(true, Ordering::Relaxed);
    envelope_from_result(updater_service::apply_downloaded_update(
        &app,
        &state.db,
        &staged_path,
        &asset_kind,
    ))
}

#[tauri::command]
pub fn cmd_vault_list_backups(state: State<'_, AppState>) -> IpcEnvelope<Vec<BackupSnapshotInfoDto>> {
    envelope_from_result(state.db.list_backups())
}

#[tauri::command]
pub fn cmd_vault_restore_backup(
    state: State<'_, AppState>,
    snapshot_path: String,
) -> IpcEnvelope<String> {
    envelope_from_result(state.db.restore_from_snapshot(Path::new(snapshot_path.trim())))
}

#[tauri::command]
pub fn cmd_webdav_get_config(state: State<'_, AppState>) -> IpcEnvelope<WebDavConfigDto> {
    envelope_from_result(backup_sync_service::get_webdav_config(&state.db))
}

#[tauri::command]
pub fn cmd_webdav_save_config(
    state: State<'_, AppState>,
    enabled: bool,
    endpoint: String,
    username: String,
    remote_path: String,
    password: Option<String>,
    passphrase: Option<String>,
    include_media: Option<bool>,
) -> IpcEnvelope<WebDavConfigDto> {
    envelope_from_result(backup_sync_service::save_webdav_config(
        &state.db,
        enabled,
        &endpoint,
        &username,
        &remote_path,
        password.as_deref(),
        passphrase.as_deref(),
        include_media,
    ))
}

#[tauri::command]
pub async fn cmd_webdav_test(state: State<'_, AppState>) -> Result<IpcEnvelope<String>, ()> {
    Ok(envelope_from_result(
        backup_sync_service::test_webdav_connection(&state.db).await,
    ))
}

#[tauri::command]
pub async fn cmd_webdav_push(
    state: State<'_, AppState>,
    passphrase: Option<String>,
    force: Option<bool>,
) -> Result<IpcEnvelope<WebDavSyncResultDto>, ()> {
    Ok(envelope_from_result(
        backup_sync_service::push_encrypted_to_webdav(
            &state.db,
            passphrase.as_deref(),
            force.unwrap_or(false),
        )
        .await,
    ))
}

#[tauri::command]
pub async fn cmd_webdav_pull(
    state: State<'_, AppState>,
    passphrase: Option<String>,
) -> Result<IpcEnvelope<WebDavSyncResultDto>, ()> {
    Ok(envelope_from_result(
        backup_sync_service::pull_encrypted_from_webdav(&state.db, passphrase.as_deref()).await,
    ))
}

#[cfg(target_os = "windows")]
fn apply_windows_autostart(enabled: bool) -> AppResult<()> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    const VALUE_NAME: &str = "DreamAtlas";

    if enabled {
        let exe = std::env::current_exe()
            .map_err(|e| AppError::Io(format!("读取当前可执行文件路径失败: {e}")))?;
        let quoted = format!("\"{}\"", exe.to_string_lossy());
        let output = std::process::Command::new("reg")
            .creation_flags(CREATE_NO_WINDOW)
            .args([
                "add",
                RUN_KEY,
                "/v",
                VALUE_NAME,
                "/t",
                "REG_SZ",
                "/d",
                &quoted,
                "/f",
            ])
            .output()
            .map_err(|e| AppError::Io(format!("写入开机自启注册表失败: {e}")))?;
        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(AppError::Io(format!("写入开机自启注册表失败: {err}")));
        }
    } else {
        let _ = std::process::Command::new("reg")
            .creation_flags(CREATE_NO_WINDOW)
            .args(["delete", RUN_KEY, "/v", VALUE_NAME, "/f"])
            .output();
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn apply_windows_autostart(_enabled: bool) -> AppResult<()> {
    Ok(())
}

#[tauri::command]
pub fn cmd_desktop_get_prefs(state: State<'_, AppState>) -> IpcEnvelope<DesktopPrefsDto> {
    let res = state.db.with_conn(|conn| {
        let close_to_tray = vault_service::get_setting(conn, "close_to_tray")?
            .is_some_and(|v| v.trim() == "1" || v.trim() == "true");
        let zen_hotkey = vault_service::get_setting(conn, "zen_hotkey")?
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Alt+Shift+D".to_string());
        let autostart = vault_service::get_setting(conn, "desktop_autostart")?
            .is_some_and(|v| v.trim() == "1" || v.trim() == "true");
        Ok(DesktopPrefsDto {
            close_to_tray,
            zen_hotkey,
            autostart,
        })
    });
    envelope_from_result(res)
}

#[tauri::command]
pub fn cmd_desktop_save_prefs(
    app: AppHandle,
    state: State<'_, AppState>,
    close_to_tray: bool,
    zen_hotkey: String,
    autostart: Option<bool>,
) -> IpcEnvelope<DesktopPrefsDto> {
    let normalized = match crate::register_zen_hotkey(&app, &zen_hotkey) {
        Ok(s) => s,
        Err(e) => return envelope_from_result(Err(AppError::Validation(e))),
    };
    let next_autostart = autostart.unwrap_or(false);
    if let Err(e) = apply_windows_autostart(next_autostart) {
        return envelope_from_result(Err(e));
    }
    let db_res = state.db.with_tx(|tx| {
        vault_service::set_setting(tx, "close_to_tray", if close_to_tray { "1" } else { "0" })?;
        vault_service::set_setting(tx, "zen_hotkey", &normalized)?;
        vault_service::set_setting(
            tx,
            "desktop_autostart",
            if next_autostart { "1" } else { "0" },
        )?;
        Ok(DesktopPrefsDto {
            close_to_tray,
            zen_hotkey: normalized,
            autostart: next_autostart,
        })
    });
    envelope_from_result(db_res)
}

#[tauri::command]
pub fn cmd_lan_drop_status(state: State<'_, AppState>) -> IpcEnvelope<LanDropStatusDto> {
    envelope_from_result(Ok(state.lan_drop.status()))
}

#[tauri::command]
pub async fn cmd_lan_drop_start(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<IpcEnvelope<LanDropStatusDto>, ()> {
    Ok(envelope_from_result(
        state
            .lan_drop
            .start(Some(app), Arc::clone(&state.db))
            .await,
    ))
}

#[tauri::command]
pub fn cmd_lan_drop_stop(state: State<'_, AppState>) -> IpcEnvelope<LanDropStatusDto> {
    envelope_from_result(Ok(state.lan_drop.stop()))
}

#[tauri::command]
pub fn cmd_media_list(
    state: State<'_, AppState>,
    dream_id: String,
) -> IpcEnvelope<Vec<DreamMediaDto>> {
    envelope_from_result(media_service::list_dream_media(&state.db, &dream_id))
}

#[tauri::command]
pub async fn cmd_media_generate(
    state: State<'_, AppState>,
    dream_id: String,
    kind: String,
    panel_no: Option<i64>,
    prompt: String,
    image_model: Option<String>,
) -> Result<IpcEnvelope<DreamMediaDto>, ()> {
    Ok(envelope_from_result(
        media_service::generate_dream_image(
            &state.db,
            &dream_id,
            &kind,
            panel_no,
            &prompt,
            image_model,
        )
        .await,
    ))
}

#[tauri::command]
pub fn cmd_media_read_data_url(
    state: State<'_, AppState>,
    rel_path: String,
) -> IpcEnvelope<String> {
    envelope_from_result(media_service::read_media_data_url(&state.db, &rel_path))
}

#[tauri::command]
pub fn cmd_media_delete(state: State<'_, AppState>, media_id: String) -> IpcEnvelope<()> {
    envelope_from_result(media_service::delete_dream_media(&state.db, &media_id))
}

#[tauri::command]
pub fn cmd_series_bible_list(
    state: State<'_, AppState>,
    series_id: String,
) -> IpcEnvelope<Vec<SeriesBibleEntryDto>> {
    envelope_from_result(epub_service::list_series_bible_entries(
        &state.db,
        &series_id,
    ))
}

#[tauri::command]
pub fn cmd_series_bible_upsert(
    state: State<'_, AppState>,
    input: SeriesBibleUpsertInput,
) -> IpcEnvelope<SeriesBibleEntryDto> {
    envelope_from_result(epub_service::upsert_series_bible_entry(&state.db, input))
}

#[tauri::command]
pub fn cmd_series_bible_delete(
    state: State<'_, AppState>,
    entry_id: String,
) -> IpcEnvelope<()> {
    envelope_from_result(epub_service::delete_series_bible_entry(
        &state.db,
        &entry_id,
    ))
}

#[tauri::command]
pub fn cmd_series_export_epub(
    state: State<'_, AppState>,
    series_id: String,
    file_path: String,
) -> IpcEnvelope<usize> {
    envelope_from_result(epub_service::export_series_epub_to_file(
        &state.db,
        &series_id,
        &file_path,
    ))
}

#[tauri::command]
pub fn cmd_series_export_book_html(
    state: State<'_, AppState>,
    series_id: String,
    file_path: String,
) -> IpcEnvelope<usize> {
    envelope_from_result(epub_service::export_series_book_html_to_file(
        &state.db,
        &series_id,
        &file_path,
    ))
}

#[tauri::command]
pub async fn cmd_agent_fetch_skill_url(url: String) -> Result<IpcEnvelope<String>, ()> {
    Ok(envelope_from_result(
        agent_service::fetch_skill_markdown_from_url(&url).await,
    ))
}

#[tauri::command]
pub fn cmd_lucid_get_prefs(state: State<'_, AppState>) -> IpcEnvelope<Option<LucidPrefsDto>> {
    let res = state.db.with_conn(|conn| {
        let raw = vault_service::get_setting(conn, "lucid_prefs_json")?;
        let parsed = raw
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .and_then(|s| serde_json::from_str::<LucidPrefsDto>(s).ok());
        Ok(parsed)
    });
    envelope_from_result(res)
}

#[tauri::command]
pub fn cmd_lucid_save_prefs(
    state: State<'_, AppState>,
    prefs: LucidPrefsDto,
) -> IpcEnvelope<LucidPrefsDto> {
    let serialized = match serde_json::to_string(&prefs) {
        Ok(s) => s,
        Err(e) => return envelope_from_result(Err(AppError::from(e))),
    };
    let res = state.db.with_tx(|tx| {
        vault_service::set_setting(tx, "lucid_prefs_json", &serialized)?;
        Ok(prefs)
    });
    envelope_from_result(res)
}

#[cfg(target_os = "windows")]
fn spawn_windows_balloon_notification(title: &str, body: &str) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let esc_title = title.replace('\'', "''").replace(['\r', '\n'], " ");
    let esc_body = body.replace('\'', "''").replace(['\r', '\n'], " ");
    let script = format!(
        "Add-Type -AssemblyName System.Windows.Forms; \
         Add-Type -AssemblyName System.Drawing; \
         $ni = New-Object System.Windows.Forms.NotifyIcon; \
         $ni.Icon = [System.Drawing.SystemIcons]::Information; \
         $ni.Visible = $true; \
         $ni.BalloonTipTitle = '{esc_title}'; \
         $ni.BalloonTipText = '{esc_body}'; \
         $ni.ShowBalloonTip(5000); \
         Start-Sleep -Milliseconds 5200; \
         $ni.Dispose()"
    );
    let _ = std::process::Command::new("powershell")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &script])
        .spawn();
}

#[tauri::command]
pub fn cmd_desktop_notify(title: String, body: String) -> IpcEnvelope<()> {
    #[cfg(target_os = "windows")]
    {
        spawn_windows_balloon_notification(&title, &body);
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (&title, &body);
    envelope_from_result(Ok(()))
}
