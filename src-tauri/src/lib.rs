pub mod commands;
pub mod core;
pub mod db;
pub mod error;
pub mod models;
pub mod services;

use commands::AppState;
use db::Database;
use services::{
    inbox_watcher::InboxWatcherManager, lan_drop_service::LanDropManager, vault_service,
};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn parse_zen_hotkey(raw: &str) -> Result<(Shortcut, String), String> {
    let trimmed = raw.trim();
    let input = if trimmed.is_empty() { "Alt+Shift+D" } else { trimmed };
    let mut mods = Modifiers::empty();
    let mut key_code: Option<Code> = None;
    let mut labels: Vec<&'static str> = Vec::new();
    let mut key_label = String::new();

    for token in input.split('+').map(str::trim).filter(|s| !s.is_empty()) {
        let lower = token.to_ascii_lowercase();
        match lower.as_str() {
            "alt" | "option" => {
                if !mods.contains(Modifiers::ALT) {
                    mods |= Modifiers::ALT;
                    labels.push("Alt");
                }
            }
            "ctrl" | "control" => {
                if !mods.contains(Modifiers::CONTROL) {
                    mods |= Modifiers::CONTROL;
                    labels.push("Ctrl");
                }
            }
            "shift" => {
                if !mods.contains(Modifiers::SHIFT) {
                    mods |= Modifiers::SHIFT;
                    labels.push("Shift");
                }
            }
            "super" | "win" | "cmd" | "meta" => {
                if !mods.contains(Modifiers::SUPER) {
                    mods |= Modifiers::SUPER;
                    labels.push("Super");
                }
            }
            _ => {
                let c = match lower.as_str() {
                    "a" => Code::KeyA,
                    "b" => Code::KeyB,
                    "c" => Code::KeyC,
                    "d" => Code::KeyD,
                    "e" => Code::KeyE,
                    "f" => Code::KeyF,
                    "g" => Code::KeyG,
                    "h" => Code::KeyH,
                    "i" => Code::KeyI,
                    "j" => Code::KeyJ,
                    "k" => Code::KeyK,
                    "l" => Code::KeyL,
                    "m" => Code::KeyM,
                    "n" => Code::KeyN,
                    "o" => Code::KeyO,
                    "p" => Code::KeyP,
                    "q" => Code::KeyQ,
                    "r" => Code::KeyR,
                    "s" => Code::KeyS,
                    "t" => Code::KeyT,
                    "u" => Code::KeyU,
                    "v" => Code::KeyV,
                    "w" => Code::KeyW,
                    "x" => Code::KeyX,
                    "y" => Code::KeyY,
                    "z" => Code::KeyZ,
                    "space" => Code::Space,
                    _ => return Err(format!("暂不支持热键键值: {token}（支持 A-Z 或 Space）")),
                };
                key_code = Some(c);
                key_label = if lower == "space" {
                    "Space".into()
                } else {
                    lower.to_ascii_uppercase()
                };
            }
        }
    }

    let code = key_code.ok_or_else(|| "热键格式缺少字母或 Space 主键，例如 Alt+Shift+D".to_string())?;
    if mods.is_empty() {
        return Err("全局热键至少需包含一个修饰键（Alt / Ctrl / Shift）".into());
    }
    labels.push("KEY");
    let mut normalized = labels[..labels.len() - 1].join("+");
    normalized.push('+');
    normalized.push_str(&key_label);
    Ok((Shortcut::new(Some(mods), code), normalized))
}

pub fn register_zen_hotkey(app: &tauri::AppHandle, raw: &str) -> Result<String, String> {
    let (shortcut, normalized) = parse_zen_hotkey(raw)?;
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    gs.on_shortcut(shortcut, |app, _sc, ev| {
        if ev.state() == ShortcutState::Pressed {
            show_main_window(app);
            let _ = app.emit("app://open-zen-capture", ());
        }
    })
    .map_err(|e| format!("注册全局快捷键 {normalized} 失败（可能与其他软件冲突）: {e}"))?;
    Ok(normalized)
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
                db: Arc::clone(&db),
                watcher,
                lan_drop: Arc::new(LanDropManager::new()),
                quitting: Arc::new(AtomicBool::new(false)),
                agent_cancels: Default::default(),
                runtime_cancels: Default::default(),
            });

            // 每日首次启动自动生成并轮转保留最近 7 份 WAL 快照
            let _ = db.rotate_auto_backup_if_due(7);
            services::updater_service::cleanup_stale_update_artifacts();

            // 系统托盘图标与快捷菜单
            let show_item = MenuItem::with_id(app, "show", "打开 Dream Atlas", true, None::<&str>)?;
            let zen_item = MenuItem::with_id(
                app,
                "zen",
                "🌙 晨间 60s 速记",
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
                    "quit" => {
                        if let Some(st) = app.try_state::<AppState>() {
                            st.quitting.store(true, Ordering::Relaxed);
                        }
                        app.exit(0);
                    }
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

            // 读取并注册全局速记热键（默认 Alt+Shift+D）
            let saved_hotkey = db
                .with_conn(|conn| vault_service::get_setting(conn, "zen_hotkey"))
                .ok()
                .flatten()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "Alt+Shift+D".to_string());
            if register_zen_hotkey(app.handle(), &saved_hotkey).is_err() {
                let _ = register_zen_hotkey(app.handle(), "Alt+Shift+D");
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                if let Some(st) = app.try_state::<AppState>() {
                    if !st.quitting.load(Ordering::Relaxed) {
                        let hide_to_tray = st
                            .db
                            .with_conn(|conn| vault_service::get_setting(conn, "close_to_tray"))
                            .ok()
                            .flatten()
                            .is_some_and(|v| v.trim() == "1" || v.trim() == "true");
                        if hide_to_tray {
                            api.prevent_close();
                            let _ = window.hide();
                        }
                    }
                }
            }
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
            commands::cmd_update_skip_version,
            commands::cmd_update_download,
            commands::cmd_update_cancel,
            commands::cmd_update_apply_and_restart,
            commands::cmd_vault_list_backups,
            commands::cmd_vault_restore_backup,
            commands::cmd_webdav_get_config,
            commands::cmd_webdav_save_config,
            commands::cmd_webdav_test,
            commands::cmd_webdav_push,
            commands::cmd_webdav_pull,
            commands::cmd_desktop_get_prefs,
            commands::cmd_desktop_save_prefs,
            commands::cmd_desktop_notify,
            commands::cmd_lucid_get_prefs,
            commands::cmd_lucid_save_prefs,
            commands::cmd_lan_drop_status,
            commands::cmd_lan_drop_start,
            commands::cmd_lan_drop_stop,
            commands::cmd_media_list,
            commands::cmd_media_generate,
            commands::cmd_media_read_data_url,
            commands::cmd_media_delete,
            commands::cmd_series_bible_list,
            commands::cmd_series_bible_upsert,
            commands::cmd_series_bible_delete,
            commands::cmd_series_export_epub,
            commands::cmd_series_export_book_html,
            commands::cmd_agent_fetch_skill_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
