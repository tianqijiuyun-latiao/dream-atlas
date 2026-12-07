use super::AppState;
use crate::error::{envelope_from_result, IpcEnvelope};
use crate::models::*;
use crate::services::{ai_adapter, vault_service};
use std::path::Path;
use std::sync::Arc;
use tauri::{AppHandle, State};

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

pub fn cmd_dream_similar(
    state: State<'_, AppState>,
    dream_id: String,
) -> IpcEnvelope<Vec<SimilarDreamDto>> {
    envelope_from_result(ai_adapter::find_similar_dreams_hybrid(&state.db, &dream_id, 5))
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

