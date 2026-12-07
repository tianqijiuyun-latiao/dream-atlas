pub mod commands;
pub mod core;
pub mod db;
pub mod error;
pub mod models;
pub mod services;

use commands::AppState;
use db::Database;
use services::{inbox_watcher::InboxWatcherManager, vault_service};
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("无法获取应用数据目录: {e}"))?;
            let db = Arc::new(
                Database::open(&app_data_dir)
                    .map_err(|e| format!("初始化本地 SQLite 数据库失败: {e}"))?,
            );
            let watcher = Arc::new(InboxWatcherManager::new());

            // 恢复上次配置的同步目录监听
            if let Ok(Some(saved_dir)) =
                db.with_conn(|conn| vault_service::get_setting(conn, "watch_dir"))
            {
                if !saved_dir.trim().is_empty() && std::path::Path::new(&saved_dir).is_dir() {
                    let _ = watcher.set_watch_dir(
                        app.handle().clone(),
                        Arc::clone(&db),
                        Some(saved_dir),
                    );
                }
            }

            app.manage(AppState {
                db,
                watcher,
                agent_cancels: Default::default(),
                runtime_cancels: Default::default(),
            });

            services::updater_service::cleanup_stale_update_artifacts();

            // 系统托盘图标与快捷菜单
            let show_item = MenuItem::with_id(app, "show", "打开 Dream Atlas", true, None::<&str>)?;
            let zen_item = MenuItem::with_id(
                app,
                "zen",
                "🌙 晨间 60s 速记 (Alt+Shift+D)",
                true,
                None::<&str>,
            )?;
            let quit_item = MenuItem::with_id(app, "quit", "退出程序", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &zen_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new().menu(&menu).tooltip("Dream Atlas");
            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _tray = tray_builder
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main_window(app),
                    "zen" => {
                        show_main_window(app);
                        let _ = app.emit("app://open-zen-capture", ());
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                })
                .build(app)?;

            // 全局快捷键 Alt+Shift+D：唤醒主窗并打开 60s 暗光速记
            let zen_shortcut = Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::KeyD);
            let _ = app.global_shortcut().on_shortcut(zen_shortcut, |app, _sc, ev| {
                if ev.state() == ShortcutState::Pressed {
                    show_main_window(app);
                    let _ = app.emit("app://open-zen-capture", ());
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::cmd_vault_bootstrap,
            commands::cmd_vault_status,
            commands::cmd_vault_reset_demo,
            commands::cmd_vault_backup_snapshot,
            commands::cmd_vault_export_to_file,
            commands::cmd_settings_update,
            commands::cmd_reality_log_upsert,
            commands::cmd_streak_mark_celebrated,
            commands::cmd_dream_upsert,
            commands::cmd_dream_delete,
            commands::cmd_dream_search,
            commands::cmd_entity_link_manual,
            commands::cmd_entity_unlink,
            commands::cmd_entity_ai_review,
            commands::cmd_series_create,
            commands::cmd_desensitize_add,
            commands::cmd_desensitize_remove,
            commands::cmd_desensitize_preview,
            commands::cmd_import_batch_paste,
            commands::cmd_import_files,
            commands::cmd_inbox_set_watch_dir,
            commands::cmd_inbox_scan_now,
            commands::cmd_square_publish,
            commands::cmd_square_like,
            commands::cmd_square_comment,
            commands::cmd_atlas_get_layout,
            commands::cmd_atlas_save_positions,
            commands::cmd_atlas_recompute_layout,
            commands::cmd_ai_get_config,
            commands::cmd_ai_save_config,
            commands::cmd_ai_test_connection,
            commands::cmd_ai_extract_entities,
            commands::cmd_ai_interpret_reply,
            commands::cmd_security_set_pin,
            commands::cmd_security_verify_pin,
            commands::cmd_ai_list_providers,
            commands::cmd_ai_upsert_provider,
            commands::cmd_ai_delete_provider,
            commands::cmd_ai_activate_provider,
            commands::cmd_ai_test_provider,
            commands::cmd_ai_fetch_models,
            commands::cmd_ai_probe_models,
            commands::cmd_agent_list_sessions,
            commands::cmd_agent_create_session,
            commands::cmd_agent_delete_session,
            commands::cmd_agent_get_messages,
            commands::cmd_agent_send_message,
            commands::cmd_agent_send_message_stream,
            commands::cmd_agent_cancel_stream,
            commands::cmd_agent_list_skills,
            commands::cmd_agent_upsert_skill,
            commands::cmd_agent_delete_skill,
            commands::cmd_agent_reset_skill,
            commands::cmd_entity_update,
            commands::cmd_entity_merge,
            commands::cmd_dream_relation_add,
            commands::cmd_dream_relation_delete,
            commands::cmd_ai_story_branch,
            commands::cmd_ai_generate_storyboard,
            commands::cmd_ai_rebuild_embeddings,
            commands::cmd_ai_vector_status,
            commands::cmd_dream_similar,
            commands::cmd_audio_save_wav,
            commands::cmd_audio_read_wav,
            commands::cmd_audio_transcribe,
            commands::cmd_whisper_config_get,
            commands::cmd_whisper_config_save,
            commands::cmd_ai_probe_embeddings,
            commands::cmd_ai_set_embed_model,
            commands::cmd_runtime_get_status,
            commands::cmd_runtime_install_whisper,
            commands::cmd_runtime_uninstall_whisper,
            commands::cmd_runtime_install_ollama,
            commands::cmd_runtime_start_ollama,
            commands::cmd_runtime_pull_ollama_model,
            commands::cmd_runtime_cancel_task,
            commands::cmd_update_get_config,
            commands::cmd_update_save_config,
            commands::cmd_update_check,
            commands::cmd_update_download,
            commands::cmd_update_cancel,
            commands::cmd_update_apply_and_restart,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
