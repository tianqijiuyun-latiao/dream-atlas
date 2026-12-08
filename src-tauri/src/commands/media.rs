use super::{run_blocking_ipc, AppState};
use crate::error::{envelope_from_result, IpcEnvelope};
use crate::models::*;
use crate::services::{audio_service, epub_service, media_service};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn cmd_audio_save_wav(
    state: State<'_, AppState>,
    base64_wav: String,
) -> Result<IpcEnvelope<String>, ()> {
    let db = Arc::clone(&state.db);
    run_blocking_ipc(move || audio_service::save_audio_wav(&db, &base64_wav)).await
}

#[tauri::command]
pub async fn cmd_audio_read_wav(
    state: State<'_, AppState>,
    rel_path: String,
) -> Result<IpcEnvelope<String>, ()> {
    let db = Arc::clone(&state.db);
    run_blocking_ipc(move || audio_service::read_audio_wav_base64(&db, &rel_path)).await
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
pub async fn cmd_media_list(
    state: State<'_, AppState>,
    dream_id: String,
) -> Result<IpcEnvelope<Vec<DreamMediaDto>>, ()> {
    let db = Arc::clone(&state.db);
    run_blocking_ipc(move || media_service::list_dream_media(&db, &dream_id)).await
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
pub async fn cmd_media_read_data_url(
    state: State<'_, AppState>,
    rel_path: String,
) -> Result<IpcEnvelope<String>, ()> {
    let db = Arc::clone(&state.db);
    run_blocking_ipc(move || media_service::read_media_data_url(&db, &rel_path)).await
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
pub async fn cmd_series_export_epub(
    state: State<'_, AppState>,
    series_id: String,
    file_path: String,
) -> Result<IpcEnvelope<usize>, ()> {
    let db = Arc::clone(&state.db);
    run_blocking_ipc(move || epub_service::export_series_epub_to_file(&db, &series_id, &file_path))
        .await
}

#[tauri::command]
pub async fn cmd_series_export_book_html(
    state: State<'_, AppState>,
    series_id: String,
    file_path: String,
) -> Result<IpcEnvelope<usize>, ()> {
    let db = Arc::clone(&state.db);
    run_blocking_ipc(move || {
        epub_service::export_series_book_html_to_file(&db, &series_id, &file_path)
    })
    .await
}

