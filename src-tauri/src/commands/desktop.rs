use super::{run_blocking_ipc, AppState};
use crate::error::{envelope_from_result, AppError, AppResult, IpcEnvelope};
use crate::models::*;
use crate::services::{backup_sync_service, security, updater_service, vault_service};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, State};

#[tauri::command]
pub async fn cmd_security_set_pin(
    state: State<'_, AppState>,
    pin: Option<String>,
) -> Result<IpcEnvelope<bool>, ()> {
    let db = Arc::clone(&state.db);
    run_blocking_ipc(move || security::set_pin_lock(&db, pin.as_deref())).await
}

#[tauri::command]
pub async fn cmd_security_verify_pin(
    state: State<'_, AppState>,
    pin: String,
) -> Result<IpcEnvelope<bool>, ()> {
    let db = Arc::clone(&state.db);
    run_blocking_ipc(move || security::verify_pin_lock(&db, &pin)).await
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
pub(crate) fn apply_windows_autostart(enabled: bool) -> AppResult<()> {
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
pub(crate) fn apply_windows_autostart(_enabled: bool) -> AppResult<()> {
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
static LAST_NOTIFY_EPOCH_SECS: AtomicU64 = AtomicU64::new(0);

#[cfg(target_os = "windows")]
fn xml_escape_ps(raw: &str) -> String {
    raw.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
        .replace(['\r', '\n'], " ")
}

#[cfg(target_os = "windows")]
fn spawn_windows_balloon_notification(title: &str, body: &str) {
    use std::os::windows::process::CommandExt;
    use std::time::{SystemTime, UNIX_EPOCH};

    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let prev = LAST_NOTIFY_EPOCH_SECS.load(Ordering::Relaxed);
    if now_secs.saturating_sub(prev) < 2 {
        return;
    }
    LAST_NOTIFY_EPOCH_SECS.store(now_secs, Ordering::Relaxed);

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let esc_title_ps = title.replace('\'', "''").replace(['\r', '\n'], " ");
    let esc_body_ps = body.replace('\'', "''").replace(['\r', '\n'], " ");
    let esc_title_xml = xml_escape_ps(title).replace('\'', "''");
    let esc_body_xml = xml_escape_ps(body).replace('\'', "''");
    let exe_ps = std::env::current_exe()
        .ok()
        .map(|p| p.to_string_lossy().replace('\'', "''"))
        .unwrap_or_default();

    let script = format!(
        "$shown = $false; \
         try {{ \
           [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; \
           [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null; \
           $xml = New-Object Windows.Data.Xml.Dom.XmlDocument; \
           $xml.LoadXml('<toast><visual><binding template=\"ToastGeneric\"><text>{esc_title_xml}</text><text>{esc_body_xml}</text></binding></visual></toast>'); \
           $toast = [Windows.UI.Notifications.ToastNotification]::new($xml); \
           $appId = '{{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}}\\WindowsPowerShell\\v1.0\\powershell.exe'; \
           [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast); \
           $shown = $true; \
         }} catch {{ $shown = $false }} \
         if (-not $shown) {{ \
           Add-Type -AssemblyName System.Windows.Forms; \
           Add-Type -AssemblyName System.Drawing; \
           $ni = New-Object System.Windows.Forms.NotifyIcon; \
           try {{ \
             if ('{exe_ps}' -and (Test-Path '{exe_ps}')) {{ $ni.Icon = [System.Drawing.Icon]::ExtractAssociatedIcon('{exe_ps}') }} \
             else {{ $ni.Icon = [System.Drawing.SystemIcons]::Information }} \
           }} catch {{ $ni.Icon = [System.Drawing.SystemIcons]::Information }}; \
           $ni.Visible = $true; \
           $ni.BalloonTipTitle = '{esc_title_ps}'; \
           $ni.BalloonTipText = '{esc_body_ps}'; \
           $ni.ShowBalloonTip(4500); \
           Start-Sleep -Milliseconds 4700; \
           $ni.Dispose(); \
         }}"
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
