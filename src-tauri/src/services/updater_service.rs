use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    UpdateAssetDto, UpdateCheckResultDto, UpdateConfigDto, UpdateDownloadResultDto,
    UpdateProgressEvent,
};
use crate::services::vault_service;
use reqwest::Client;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;

const SETTING_UPDATE_CHANNEL: &str = "update_channel";
const SETTING_AUTO_CHECK_UPDATES: &str = "auto_check_updates";
const SETTING_SKIPPED_VERSION: &str = "update_skipped_version";

const DEV_MANIFEST_URL: &str =
    "https://github.com/tianqijiuyun-latiao/dream-atlas/releases/download/dev-latest/latest-dev.json";
const STABLE_MANIFEST_URL: &str =
    "https://github.com/tianqijiuyun-latiao/dream-atlas/releases/latest/download/latest.json";

const WINDOWS_UPDATE_PS1: &str = include_str!("windows_update.ps1");
#[cfg_attr(windows, allow(dead_code))]
const UNIX_UPDATE_SH: &str = include_str!("unix_update.sh");

pub fn current_build_version() -> &'static str {
    option_env!("DREAM_ATLAS_BUILD_VERSION").unwrap_or(env!("CARGO_PKG_VERSION"))
}

pub fn current_build_sha() -> &'static str {
    option_env!("DREAM_ATLAS_BUILD_SHA").unwrap_or("local")
}

pub fn current_build_channel() -> &'static str {
    option_env!("DREAM_ATLAS_BUILD_CHANNEL").unwrap_or("dev")
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteUpdateManifest {
    #[allow(dead_code)]
    #[serde(default)]
    schema_version: u32,
    #[serde(default)]
    channel: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    tag: String,
    #[serde(default)]
    build_sha: String,
    #[serde(default)]
    published_at: String,
    #[serde(default)]
    release_notes: String,
    #[serde(default)]
    html_url: String,
    #[serde(default)]
    assets: Vec<UpdateAssetDto>,
}

fn current_os_arch() -> (&'static str, &'static str) {
    let os = match std::env::consts::OS {
        "windows" => "windows",
        "macos" => "macos",
        _ => "linux",
    };
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        _ => "x64",
    };
    (os, arch)
}

pub fn cleanup_stale_update_artifacts() {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let old_path = PathBuf::from(format!("{}.old", exe.to_string_lossy()));
    if old_path.is_file() {
        let _ = std::fs::remove_file(old_path);
    }
}

pub fn is_dir_writable(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    let probe = dir.join(format!(".da_write_probe_{}", std::process::id()));
    match std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
    {
        Ok(_) => {
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn current_exe_info() -> (String, String, bool) {
    match std::env::current_exe() {
        Ok(exe) => {
            let dir = exe
                .parent()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();
            let writable = cfg!(target_os = "windows")
                && exe.parent().map(is_dir_writable).unwrap_or(false);
            (exe.to_string_lossy().to_string(), dir, writable)
        }
        Err(_) => (String::new(), String::new(), false),
    }
}

pub fn normalize_channel(raw: &str) -> String {
    if raw.trim().eq_ignore_ascii_case("stable") {
        "stable".to_string()
    } else {
        "dev".to_string()
    }
}

pub fn get_update_config(db: &Database) -> AppResult<UpdateConfigDto> {
    let (channel, auto_check) = db.with_conn(|conn| {
        let ch = vault_service::get_setting(conn, SETTING_UPDATE_CHANNEL)?
            .map(|s| normalize_channel(&s))
            .unwrap_or_else(|| "dev".to_string());
        let auto = vault_service::get_setting(conn, SETTING_AUTO_CHECK_UPDATES)?
            .map(|s| s.trim() != "false")
            .unwrap_or(true);
        Ok((ch, auto))
    })?;

    let (exe_path, exe_dir, can_in_place) = current_exe_info();

    Ok(UpdateConfigDto {
        channel,
        auto_check,
        current_version: current_build_version().to_string(),
        current_sha: current_build_sha().to_string(),
        build_channel: current_build_channel().to_string(),
        current_exe_path: exe_path,
        current_exe_dir: exe_dir,
        can_in_place_update: can_in_place,
    })
}

pub fn save_update_config(
    db: &Database,
    channel: &str,
    auto_check: bool,
) -> AppResult<UpdateConfigDto> {
    let clean_channel = normalize_channel(channel);
    let now = chrono::Utc::now().to_rfc3339();
    db.with_tx(|tx| {
        for (k, v) in [
            (SETTING_UPDATE_CHANNEL, clean_channel.as_str()),
            (
                SETTING_AUTO_CHECK_UPDATES,
                if auto_check { "true" } else { "false" },
            ),
        ] {
            tx.execute(
                "INSERT INTO app_settings(key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                rusqlite::params![k, v, now],
            )?;
        }
        Ok(())
    })?;
    get_update_config(db)
}

pub fn skip_update_version(db: &Database, version: Option<&str>) -> AppResult<Option<String>> {
    let now = chrono::Utc::now().to_rfc3339();
    let clean = version.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    db.with_tx(|tx| {
        if let Some(ref ver) = clean {
            tx.execute(
                "INSERT INTO app_settings(key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                rusqlite::params![SETTING_SKIPPED_VERSION, ver, now],
            )?;
        } else {
            tx.execute(
                "DELETE FROM app_settings WHERE key = ?1",
                rusqlite::params![SETTING_SKIPPED_VERSION],
            )?;
        }
        Ok(())
    })?;
    Ok(clean)
}

fn parse_semver_tuple(raw: &str) -> ((u64, u64, u64), bool, String) {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let mut parts = trimmed.splitn(2, '-');
    let core = parts.next().unwrap_or("0.0.0");
    let pre = parts.next().unwrap_or("").to_string();
    let mut nums = core.split('.');
    let major = nums.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let minor = nums.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let patch = nums.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    ((major, minor, patch), !pre.is_empty(), pre)
}

pub fn compare_semver(left: &str, right: &str) -> std::cmp::Ordering {
    let (l_core, l_has_pre, l_pre) = parse_semver_tuple(left);
    let (r_core, r_has_pre, r_pre) = parse_semver_tuple(right);
    match l_core.cmp(&r_core) {
        std::cmp::Ordering::Equal => match (l_has_pre, r_has_pre) {
            (false, true) => std::cmp::Ordering::Greater, // 1.0.0 > 1.0.0-dev.1
            (true, false) => std::cmp::Ordering::Less,
            (true, true) => l_pre.cmp(&r_pre),
            (false, false) => std::cmp::Ordering::Equal,
        },
        other => other,
    }
}

pub fn evaluate_update_available(
    channel: &str,
    current_version: &str,
    current_sha: &str,
    current_build_channel: &str,
    remote_version: &str,
    remote_sha: &str,
) -> bool {
    if channel == "dev" {
        if current_build_channel != "dev" {
            // Switching from stable to dev channel or mismatch SHA -> check SHA/version
            if !remote_sha.is_empty() && !current_sha.is_empty() && current_sha != "local" {
                return !remote_sha.eq_ignore_ascii_case(current_sha);
            }
            return remote_version != current_version;
        }
        if !remote_sha.is_empty() && !current_sha.is_empty() && current_sha != "local" {
            return !remote_sha.eq_ignore_ascii_case(current_sha);
        }
        return !remote_version.is_empty() && remote_version != current_version;
    }

    // Stable channel: compare semver (1.0.0 > 1.0.0-dev.*)
    compare_semver(remote_version, current_version) == std::cmp::Ordering::Greater
}

pub fn select_best_asset(
    assets: &[UpdateAssetDto],
    os: &str,
    arch: &str,
    can_in_place_windows: bool,
) -> Option<UpdateAssetDto> {
    let platform_matches: Vec<&UpdateAssetDto> = assets
        .iter()
        .filter(|a| a.platform == os && a.arch == arch)
        .collect();
    if platform_matches.is_empty() {
        return None;
    }

    let order: &[&str] = match os {
        "windows" => {
            if can_in_place_windows {
                &["portable", "nsis", "msi"]
            } else {
                &["nsis", "msi", "portable"]
            }
        }
        "macos" => &["dmg", "app"],
        _ => &["appimage", "deb"],
    };

    for kind in order {
        if let Some(found) = platform_matches.iter().find(|a| a.kind == *kind) {
            return Some((*found).clone());
        }
    }
    Some(platform_matches[0].clone())
}

pub async fn check_for_updates(
    db: &Database,
    channel_override: Option<String>,
    respect_skip: bool,
) -> AppResult<UpdateCheckResultDto> {
    let cfg = get_update_config(db)?;
    let skipped_ver = db.with_conn(|conn| vault_service::get_setting(conn, SETTING_SKIPPED_VERSION))?;
    let channel = channel_override
        .as_deref()
        .map(normalize_channel)
        .unwrap_or_else(|| cfg.channel.clone());

    let url = if channel == "stable" {
        STABLE_MANIFEST_URL
    } else {
        DEV_MANIFEST_URL
    };

    let client = Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("DreamAtlas-Updater/1.0")
        .build()
        .map_err(|e| AppError::Io(format!("构建更新请求客户端失败: {e}")))?;

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| AppError::Io(format!("无法连接 GitHub 检查更新: {e}")))?;

    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(UpdateCheckResultDto {
            has_update: false,
            channel: channel.clone(),
            current_version: cfg.current_version,
            current_sha: cfg.current_sha,
            latest_version: String::new(),
            latest_sha: String::new(),
            tag: if channel == "dev" {
                "dev-latest".to_string()
            } else {
                "latest".to_string()
            },
            published_at: String::new(),
            release_notes: String::new(),
            html_url: format!(
                "https://github.com/tianqijiuyun-latiao/dream-atlas/releases/{}",
                if channel == "dev" {
                    "tag/dev-latest"
                } else {
                    "latest"
                }
            ),
            asset: None,
            can_in_place_update: cfg.can_in_place_update,
            install_dir: cfg.current_exe_dir,
            message: format!(
                "当前 {} 通道尚未检测到已发布版本，请稍后再试或切换通道。",
                if channel == "dev" { "Dev 测试" } else { "Stable 稳定" }
            ),
        });
    }

    if !resp.status().is_success() {
        return Err(AppError::Io(format!(
            "检查更新失败：远端返回状态码 {}",
            resp.status()
        )));
    }

    let manifest: RemoteUpdateManifest = resp
        .json()
        .await
        .map_err(|e| AppError::Io(format!("解析更新清单失败: {e}")))?;

    let effective_channel = if manifest.channel.trim().is_empty() {
        channel.clone()
    } else {
        normalize_channel(&manifest.channel)
    };

    let (os, arch) = current_os_arch();
    let best_asset = select_best_asset(&manifest.assets, os, arch, cfg.can_in_place_update);
    let raw_has_update = evaluate_update_available(
        &effective_channel,
        &cfg.current_version,
        &cfg.current_sha,
        &cfg.build_channel,
        &manifest.version,
        &manifest.build_sha,
    );
    let is_skipped = respect_skip
        && raw_has_update
        && skipped_ver
            .as_deref()
            .is_some_and(|s| !s.is_empty() && s == manifest.version);
    let has_update = raw_has_update && !is_skipped;

    let message = if is_skipped {
        format!("已按你的设置跳过版本 {}", manifest.version)
    } else if has_update {
        format!(
            "发现新版本 {}（{} 通道）",
            manifest.version,
            if effective_channel == "dev" {
                "Dev 测试版"
            } else {
                "Stable 稳定版"
            }
        )
    } else {
        format!(
            "当前已是 {} 通道最新版本（{}）",
            if effective_channel == "dev" {
                "Dev 测试"
            } else {
                "Stable 稳定"
            },
            cfg.current_version
        )
    };

    Ok(UpdateCheckResultDto {
        has_update,
        channel: effective_channel,
        current_version: cfg.current_version,
        current_sha: cfg.current_sha,
        latest_version: manifest.version,
        latest_sha: manifest.build_sha,
        tag: manifest.tag,
        published_at: manifest.published_at,
        release_notes: manifest.release_notes,
        html_url: manifest.html_url,
        asset: best_asset,
        can_in_place_update: cfg.can_in_place_update,
        install_dir: cfg.current_exe_dir,
        message,
    })
}

fn emit_update_progress(
    app: &AppHandle,
    stage: &str,
    message: String,
    downloaded: u64,
    total: Option<u64>,
    percent: u8,
) {
    let _ = app.emit(
        "updater://progress",
        UpdateProgressEvent {
            stage: stage.to_string(),
            message,
            downloaded_bytes: downloaded,
            total_bytes: total,
            percent,
        },
    );
}

pub async fn download_update(
    app: &AppHandle,
    cancel_flag: Arc<AtomicBool>,
    asset: UpdateAssetDto,
) -> AppResult<UpdateDownloadResultDto> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Io(format!("无法获取应用数据目录: {e}")))?;
    let staged_dir = app_data_dir.join("updates").join("staged");
    std::fs::create_dir_all(&staged_dir)?;

    let safe_name = Path::new(&asset.name)
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| AppError::Validation("无效的更新包文件名".into()))?
        .to_string();
    let part_path = staged_dir.join(format!("{safe_name}.part"));
    let final_path = staged_dir.join(&safe_name);
    let _ = std::fs::remove_file(&part_path);
    let _ = std::fs::remove_file(&final_path);

    emit_update_progress(
        app,
        "downloading",
        format!("正在连接下载 {}…", safe_name),
        0,
        if asset.size > 0 { Some(asset.size) } else { None },
        2,
    );

    let client = Client::builder()
        .timeout(Duration::from_secs(600))
        .user_agent("DreamAtlas-Updater/1.0")
        .build()
        .map_err(|e| AppError::Io(format!("创建下载客户端失败: {e}")))?;

    let mut resp = client
        .get(&asset.download_url)
        .send()
        .await
        .map_err(|e| AppError::Io(format!("下载更新包失败: {e}")))?;

    if !resp.status().is_success() {
        return Err(AppError::Io(format!(
            "下载更新包失败，HTTP 状态码 {}",
            resp.status()
        )));
    }

    let total = resp
        .content_length()
        .or_else(|| if asset.size > 0 { Some(asset.size) } else { None });

    let mut file = tokio::fs::File::create(&part_path).await?;
    let mut hasher = Sha256::new();
    let mut downloaded = 0u64;
    let mut last_emit = Instant::now();

    loop {
        if cancel_flag.load(Ordering::Relaxed) {
            drop(file);
            let _ = std::fs::remove_file(&part_path);
            return Err(AppError::Validation("已取消下载更新包".into()));
        }
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                file.write_all(&chunk).await?;
                hasher.update(&chunk);
                downloaded = downloaded.saturating_add(chunk.len() as u64);
                if last_emit.elapsed() >= Duration::from_millis(140) {
                    let pct = total
                        .filter(|&t| t > 0)
                        .map(|t| ((downloaded.saturating_mul(92) / t).min(94)) as u8)
                        .unwrap_or(50);
                    let mb_done = downloaded as f64 / (1024.0 * 1024.0);
                    let msg = if let Some(t) = total {
                        let mb_tot = t as f64 / (1024.0 * 1024.0);
                        format!("正在下载更新包 {mb_done:.1} / {mb_tot:.1} MB…")
                    } else {
                        format!("正在下载更新包 {mb_done:.1} MB…")
                    };
                    emit_update_progress(app, "downloading", msg, downloaded, total, pct);
                    last_emit = Instant::now();
                }
            }
            Ok(None) => break,
            Err(e) => {
                drop(file);
                let _ = std::fs::remove_file(&part_path);
                return Err(AppError::Io(format!("下载传输中断: {e}")));
            }
        }
    }

    file.flush().await?;
    drop(file);

    emit_update_progress(
        app,
        "verifying",
        "下载完成，正在核对 SHA256 完整性…".into(),
        downloaded,
        total,
        96,
    );

    let actual_sha = hex::encode(hasher.finalize());
    let expected_sha = asset.sha256.trim().to_lowercase();
    if !expected_sha.is_empty() && actual_sha != expected_sha {
        let _ = std::fs::remove_file(&part_path);
        return Err(AppError::Validation(format!(
            "更新包 SHA256 校验未通过（预期 {}，实际 {}），已自动清理防止损坏程序",
            &expected_sha[..expected_sha.len().min(12)],
            &actual_sha[..actual_sha.len().min(12)]
        )));
    }

    std::fs::rename(&part_path, &final_path)?;

    emit_update_progress(
        app,
        "ready",
        "校验通过！准备关闭当前程序并原地替换更新".into(),
        downloaded,
        Some(downloaded),
        100,
    );

    Ok(UpdateDownloadResultDto {
        staged_path: final_path.to_string_lossy().to_string(),
        sha256: actual_sha,
        size: downloaded,
        asset_name: safe_name,
        asset_kind: asset.kind,
    })
}

pub fn apply_downloaded_update(
    app: &AppHandle,
    db: &Database,
    staged_path: &str,
    asset_kind: &str,
) -> AppResult<()> {
    let source = PathBuf::from(staged_path);
    if !source.is_file() {
        return Err(AppError::Validation("未找到已下载的更新安装包".into()));
    }

    // 强制刷盘 SQLite WAL，确保退出的瞬间所有梦境和设置已安全落盘
    let _ = db.with_conn(|conn| {
        conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
        Ok(())
    });

    #[cfg(target_os = "windows")]
    {
        if asset_kind == "portable" {
            let current_exe = std::env::current_exe()
                .map_err(|e| AppError::Io(format!("无法定位当前程序路径: {e}")))?;
            let current_dir = current_exe
                .parent()
                .ok_or_else(|| AppError::Io("无法获取当前程序所在目录".into()))?;
            if !is_dir_writable(current_dir) {
                return Err(AppError::Validation(format!(
                    "当前目录（{}）无写入权限，请使用安装版或在可写目录运行便携版",
                    current_dir.to_string_lossy()
                )));
            }

            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| AppError::Io(format!("无法获取应用数据目录: {e}")))?;
            let updates_dir = app_data_dir.join("updates");
            std::fs::create_dir_all(&updates_dir)?;
            let script_path = updates_dir.join("apply-update.ps1");
            let log_path = updates_dir.join("update.log");
            let staged_dir = source
                .parent()
                .map(|p| p.to_path_buf())
                .unwrap_or_else(|| updates_dir.join("staged"));

            let normalized_ps1 = WINDOWS_UPDATE_PS1.replace("\r\n", "\n").replace('\n', "\r\n");
            std::fs::write(&script_path, normalized_ps1)?;

            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            const DETACHED_PROCESS: u32 = 0x00000008;

            let mut cmd = Command::new("powershell.exe");
            cmd.args([
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "RemoteSigned",
                "-WindowStyle",
                "Hidden",
                "-File",
                &script_path.to_string_lossy(),
            ])
            .env("DA_UPDATE_SOURCE", &source)
            .env("DA_UPDATE_TARGET", &current_exe)
            .env("DA_UPDATE_PID", std::process::id().to_string())
            .env("DA_UPDATE_STAGED_DIR", &staged_dir)
            .env("DA_UPDATE_LOG_PATH", &log_path)
            .creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS);

            cmd.spawn()
                .map_err(|e| AppError::Io(format!("拉起原地更新器失败: {e}")))?;

            let handle = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(160));
                handle.exit(0);
            });
            return Ok(());
        }

        // 安装包模式 (-setup.exe / .msi)
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", "start", "", &source.to_string_lossy()])
            .creation_flags(CREATE_NO_WINDOW);
        cmd.spawn()
            .map_err(|e| AppError::Io(format!("启动安装程序失败: {e}")))?;

        let handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(180));
            handle.exit(0);
        });
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        if asset_kind == "app" {
            if let Ok(current_exe) = std::env::current_exe() {
                if let Some(app_bundle) = current_exe
                    .ancestors()
                    .find(|p| p.extension().and_then(|e| e.to_str()) == Some("app"))
                {
                    let updates_dir = app
                        .path()
                        .app_data_dir()
                        .unwrap_or_else(|_| std::env::temp_dir())
                        .join("updates");
                    let _ = std::fs::create_dir_all(&updates_dir);
                    let script_path = updates_dir.join("apply-update.sh");
                    let log_path = updates_dir.join("update.log");
                    std::fs::write(&script_path, UNIX_UPDATE_SH)?;
                    Command::new("bash")
                        .arg(&script_path)
                        .env("DA_UPDATE_SOURCE", &source)
                        .env("DA_UPDATE_TARGET", app_bundle)
                        .env("DA_UPDATE_PID", std::process::id().to_string())
                        .env("DA_UPDATE_KIND", "app")
                        .env("DA_UPDATE_LOG_PATH", &log_path)
                        .spawn()
                        .map_err(|e| AppError::Io(format!("启动 macOS 原地更新失败: {e}")))?;
                    let handle = app.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(160));
                        handle.exit(0);
                    });
                    return Ok(());
                }
            }
        }
        Command::new("open")
            .arg(&source)
            .spawn()
            .map_err(|e| AppError::Io(format!("打开更新包失败: {e}")))?;
        return Ok(());
    }

    #[cfg(target_os = "linux")]
    {
        if asset_kind == "appimage" {
            if let Ok(appimage_env) = std::env::var("APPIMAGE") {
                if !appimage_env.trim().is_empty() {
                    let updates_dir = app
                        .path()
                        .app_data_dir()
                        .unwrap_or_else(|_| std::env::temp_dir())
                        .join("updates");
                    let _ = std::fs::create_dir_all(&updates_dir);
                    let script_path = updates_dir.join("apply-update.sh");
                    let log_path = updates_dir.join("update.log");
                    std::fs::write(&script_path, UNIX_UPDATE_SH)?;
                    Command::new("bash")
                        .arg(&script_path)
                        .env("DA_UPDATE_SOURCE", &source)
                        .env("DA_UPDATE_TARGET", appimage_env)
                        .env("DA_UPDATE_PID", std::process::id().to_string())
                        .env("DA_UPDATE_KIND", "appimage")
                        .env("DA_UPDATE_LOG_PATH", &log_path)
                        .spawn()
                        .map_err(|e| AppError::Io(format!("启动 Linux AppImage 更新失败: {e}")))?;
                    let handle = app.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(160));
                        handle.exit(0);
                    });
                    return Ok(());
                }
            }
        }
        Command::new("xdg-open")
            .arg(source.parent().unwrap_or(&source))
            .spawn()
            .map_err(|e| AppError::Io(format!("打开下载目录失败: {e}")))?;
        return Ok(());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_handles_prerelease_and_double_digits() {
        assert_eq!(compare_semver("1.0.1", "1.0.0"), std::cmp::Ordering::Greater);
        assert_eq!(compare_semver("1.10.0", "1.2.0"), std::cmp::Ordering::Greater);
        assert_eq!(
            compare_semver("1.0.0", "1.0.0-dev.20261207.abc1234"),
            std::cmp::Ordering::Greater
        );
        assert_eq!(compare_semver("v1.0.0", "1.0.0"), std::cmp::Ordering::Equal);
    }

    #[test]
    fn evaluates_dev_and_stable_channels_accurately() {
        // Dev 通道同基线版本但不同 commit SHA -> 检测到更新
        assert!(evaluate_update_available(
            "dev",
            "1.0.0-dev.20261207.aaaa111",
            "aaaa111",
            "dev",
            "1.0.0-dev.20261207.bbbb222",
            "bbbb222"
        ));
        // Dev 通道同 SHA -> 无更新
        assert!(!evaluate_update_available(
            "dev",
            "1.0.0-dev.20261207.aaaa111",
            "aaaa111",
            "dev",
            "1.0.0-dev.20261207.aaaa111",
            "aaaa111"
        ));
        // 稳定通道比较 semver
        assert!(evaluate_update_available(
            "stable",
            "1.0.0",
            "aaaa111",
            "stable",
            "1.0.1",
            "cccc333"
        ));
        assert!(!evaluate_update_available(
            "stable",
            "1.0.1",
            "cccc333",
            "stable",
            "1.0.0",
            "aaaa111"
        ));
    }

    #[test]
    fn asset_selector_prefers_in_place_portable_on_writable_windows() {
        let assets = vec![
            UpdateAssetDto {
                name: "Dream-Atlas_1.0.0_windows-x64-setup.exe".into(),
                platform: "windows".into(),
                arch: "x64".into(),
                kind: "nsis".into(),
                size: 100,
                sha256: "a".into(),
                download_url: "u1".into(),
            },
            UpdateAssetDto {
                name: "Dream-Atlas_1.0.0_windows-x64-portable.zip".into(),
                platform: "windows".into(),
                arch: "x64".into(),
                kind: "portable".into(),
                size: 100,
                sha256: "b".into(),
                download_url: "u2".into(),
            },
            UpdateAssetDto {
                name: "Dream-Atlas_1.0.0_macos-arm64.dmg".into(),
                platform: "macos".into(),
                arch: "arm64".into(),
                kind: "dmg".into(),
                size: 100,
                sha256: "c".into(),
                download_url: "u3".into(),
            },
        ];

        let writable_pick = select_best_asset(&assets, "windows", "x64", true).unwrap();
        assert_eq!(writable_pick.kind, "portable");

        let readonly_pick = select_best_asset(&assets, "windows", "x64", false).unwrap();
        assert_eq!(readonly_pick.kind, "nsis");

        let mac_pick = select_best_asset(&assets, "macos", "arm64", false).unwrap();
        assert_eq!(mac_pick.kind, "dmg");
    }

    #[test]
    fn embedded_windows_script_has_rollback_and_target_env() {
        assert!(WINDOWS_UPDATE_PS1.contains("DA_UPDATE_TARGET"));
        assert!(WINDOWS_UPDATE_PS1.contains("Restore-OldExecutable"));
        assert!(WINDOWS_UPDATE_PS1.contains("WorkingDirectory $TargetDir"));
    }

    #[test]
    fn embedded_unix_script_has_rollback_and_kinds() {
        assert!(UNIX_UPDATE_SH.contains("DA_UPDATE_TARGET"));
        assert!(UNIX_UPDATE_SH.contains("restore_backup"));
        assert!(UNIX_UPDATE_SH.contains("appimage"));
        assert!(UNIX_UPDATE_SH.contains("open -n"));
    }
}
