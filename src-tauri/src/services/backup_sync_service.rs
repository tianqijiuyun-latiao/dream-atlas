use crate::core::zip_util::{build_zip_stored, read_zip_stored};
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{WebDavConfigDto, WebDavSyncResultDto};
use crate::services::{security, vault_service};
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::Argon2;
use chrono::Utc;
use reqwest::header::HeaderMap;
use reqwest::{Client, Method, StatusCode};
use rusqlite::params;
use std::path::Path;
use std::time::Duration;

const MAGIC_HEADER: &[u8; 7] = b"DAENC01";
const MAGIC_HEADER_V2: &[u8; 7] = b"DAENC02";
const KEYRING_WEBDAV_PASSWORD: &str = "webdav-password";
const KEYRING_WEBDAV_PASSPHRASE: &str = "webdav-sync-passphrase";

const SETTING_WD_ENABLED: &str = "webdav_enabled";
const SETTING_WD_ENDPOINT: &str = "webdav_endpoint";
const SETTING_WD_USERNAME: &str = "webdav_username";
const SETTING_WD_REMOTE_PATH: &str = "webdav_remote_path";
const SETTING_WD_INCLUDE_MEDIA: &str = "webdav_include_media";
const SETTING_WD_LAST_ETAG: &str = "webdav_last_remote_etag";
const SETTING_WD_LAST_SYNC_AT: &str = "webdav_last_sync_at";
const SETTING_WD_LAST_STATUS: &str = "webdav_last_status";
const MAX_MEDIA_BUNDLE_BYTES: usize = 200 * 1024 * 1024;

const MACHINE_LOCAL_SETTING_KEYS: &[&str] = &[
    "watch_dir",
    "whisper_bin_path",
    "whisper_model_path",
    "ollama_path",
    "webdav_enabled",
    "webdav_endpoint",
    "webdav_username",
    "webdav_remote_path",
    "webdav_include_media",
    "close_to_tray",
    "zen_hotkey",
    "desktop_autostart",
    "update_channel",
    "auto_check_updates",
    "update_skipped_version",
];

/// 使用 Argon2id 从用户主口令派生 256-bit 对称密钥，并以 AES-256-GCM 封装端到端加密载荷。
/// 格式: `[7B MAGIC ("DAENC01" | "DAENC02")] [16B Salt] [12B Nonce] [Ciphertext + 16B Tag]`
pub fn encrypt_bytes_e2e_with_magic(
    plaintext: &[u8],
    passphrase: &str,
    magic: &[u8; 7],
) -> AppResult<Vec<u8>> {
    let clean_pass = passphrase.trim();
    if clean_pass.chars().count() < 6 {
        return Err(AppError::Validation(
            "端到端加密口令至少需要 6 位字符".into(),
        ));
    }

    let salt = *uuid::Uuid::new_v4().as_bytes();
    let nonce_uuid = *uuid::Uuid::new_v4().as_bytes();
    let mut nonce_bytes = [0u8; 12];
    nonce_bytes.copy_from_slice(&nonce_uuid[..12]);

    let mut key = [0u8; 32];
    Argon2::default()
        .hash_password_into(clean_pass.as_bytes(), &salt, &mut key)
        .map_err(|e| AppError::Internal(format!("Argon2 密钥派生失败: {e}")))?;

    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| AppError::Internal(format!("初始化 AES-GCM 失败: {e}")))?;
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), plaintext)
        .map_err(|e| AppError::Internal(format!("AES-GCM 加密失败: {e}")))?;

    let mut out = Vec::with_capacity(7 + 16 + 12 + ciphertext.len());
    out.extend_from_slice(magic);
    out.extend_from_slice(&salt);
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

pub fn encrypt_bytes_e2e(plaintext: &[u8], passphrase: &str) -> AppResult<Vec<u8>> {
    encrypt_bytes_e2e_with_magic(plaintext, passphrase, MAGIC_HEADER)
}

/// 解密 `DAENC01` (纯 SQLite) 或 `DAENC02` (含多媒体的 Stored ZIP) 端到端加密载荷。
/// 返回 `(is_v2_bundle, plaintext)`。
pub fn decrypt_bytes_e2e_versioned(blob: &[u8], passphrase: &str) -> AppResult<(bool, Vec<u8>)> {
    let clean_pass = passphrase.trim();
    if clean_pass.is_empty() {
        return Err(AppError::Validation("请输入加密同步口令以解密远端备份".into()));
    }
    if blob.len() < 7 + 16 + 12 + 16 {
        return Err(AppError::Validation(
            "远端文件体积过小，不是有效的 Dream Atlas 加密快照".into(),
        ));
    }
    let is_v2 = match &blob[..7] {
        m if m == MAGIC_HEADER => false,
        m if m == MAGIC_HEADER_V2 => true,
        _ => {
            return Err(AppError::Validation(
                "远端文件不是有效的 Dream Atlas 加密快照 (MAGIC 不匹配)".into(),
            ))
        }
    };

    let salt = &blob[7..23];
    let nonce_bytes = &blob[23..35];
    let ciphertext = &blob[35..];

    let mut key = [0u8; 32];
    Argon2::default()
        .hash_password_into(clean_pass.as_bytes(), salt, &mut key)
        .map_err(|e| AppError::Internal(format!("Argon2 密钥派生失败: {e}")))?;

    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| AppError::Internal(format!("初始化 AES-GCM 失败: {e}")))?;
    let plain = cipher
        .decrypt(Nonce::from_slice(nonce_bytes), ciphertext)
        .map_err(|_| AppError::Validation("解密失败：加密口令错误或远端文件已损坏".into()))?;
    Ok((is_v2, plain))
}

/// 解密 `DAENC01` / `DAENC02` 格式的端到端加密载荷，口令错误或密文遭篡改会明确报错。
pub fn decrypt_bytes_e2e(blob: &[u8], passphrase: &str) -> AppResult<Vec<u8>> {
    decrypt_bytes_e2e_versioned(blob, passphrase).map(|(_, data)| data)
}

fn collect_subdir_files(root: &Path, sub_rel: &str, out: &mut Vec<(String, Vec<u8>)>) {
    let target_dir = root.join(sub_rel);
    let Ok(entries) = std::fs::read_dir(target_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(fname) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if let Ok(bytes) = std::fs::read(&path) {
            out.push((format!("{sub_rel}/{fname}"), bytes));
        }
    }
}

pub fn pack_vault_bundle_zip(db: &Database, snapshot_path: &Path) -> AppResult<(Vec<u8>, usize)> {
    let db_bytes = std::fs::read(snapshot_path)
        .map_err(|e| AppError::Io(format!("读取本地快照失败: {e}")))?;
    let mut media_entries: Vec<(String, Vec<u8>)> = Vec::new();
    if let Some(root) = db.data_dir() {
        collect_subdir_files(&root, "audio", &mut media_entries);
        collect_subdir_files(&root, "media/images", &mut media_entries);
    }
    let total_bytes: usize = db_bytes.len() + media_entries.iter().map(|(_, b)| b.len()).sum::<usize>();
    if total_bytes > MAX_MEDIA_BUNDLE_BYTES {
        return Err(AppError::Validation(
            "待同步的语音与图像总体积超过 200 MB 上限，建议清理旧录音或暂时关闭「同步媒体文件」后再上传".into(),
        ));
    }
    let media_count = media_entries.len();

    let mut refs: Vec<(&str, &[u8])> = Vec::with_capacity(1 + media_entries.len());
    refs.push(("vault.db", db_bytes.as_slice()));
    for (name, bytes) in &media_entries {
        refs.push((name.as_str(), bytes.as_slice()));
    }
    Ok((build_zip_stored(&refs), media_count))
}

pub fn unpack_vault_bundle_zip(db: &Database, zip_bytes: &[u8]) -> AppResult<usize> {
    let entries = read_zip_stored(zip_bytes)?;
    let vault_bytes = entries
        .iter()
        .find(|(name, _)| name == "vault.db")
        .map(|(_, data)| data)
        .ok_or_else(|| AppError::Validation("加密媒体包中缺少 vault.db 主库".into()))?;

    let temp_restore = db
        .backup_dir()
        .join(format!("webdav-pull-{}.db", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(db.backup_dir())?;
    std::fs::write(&temp_restore, vault_bytes)?;
    let restore_res = db.restore_from_snapshot(&temp_restore);
    let _ = std::fs::remove_file(&temp_restore);
    restore_res?;

    let mut restored_media = 0usize;
    if let Some(root) = db.data_dir() {
        for (name, data) in &entries {
            let valid_sub = if let Some(rest) = name.strip_prefix("audio/") {
                !rest.is_empty() && !rest.contains('/')
            } else if let Some(rest) = name.strip_prefix("media/images/") {
                !rest.is_empty() && !rest.contains('/')
            } else {
                false
            };
            if !valid_sub {
                continue;
            }
            let target = root.join(name);
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::write(&target, data)?;
            restored_media += 1;
        }
    }
    Ok(restored_media)
}

fn extract_etag_token(headers: &HeaderMap) -> Option<String> {
    if let Some(val) = headers.get(reqwest::header::ETAG).and_then(|v| v.to_str().ok()) {
        let trimmed = val.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    if let Some(val) = headers
        .get(reqwest::header::LAST_MODIFIED)
        .and_then(|v| v.to_str().ok())
    {
        let trimmed = val.trim();
        if !trimmed.is_empty() {
            return Some(format!("lm:{trimmed}"));
        }
    }
    None
}

pub fn detect_remote_conflict(
    stored_etag: Option<&str>,
    remote_etag: Option<&str>,
    remote_exists: bool,
    force: bool,
) -> AppResult<()> {
    if force || !remote_exists {
        return Ok(());
    }
    match (stored_etag.map(str::trim).filter(|s| !s.is_empty()), remote_etag.map(str::trim).filter(|s| !s.is_empty())) {
        (Some(prev), Some(curr)) if prev != curr => Err(AppError::Validation(
            "CONFLICT: 远端备份已被其他设备更新，请先拉取合并或点击强制覆盖上传".into(),
        )),
        (None, _) => Err(AppError::Validation(
            "CONFLICT: 远端已存在未与本机关联的备份文件，请先拉取或点击强制覆盖上传".into(),
        )),
        _ => Ok(()),
    }
}

fn upsert_setting(tx: &rusqlite::Transaction<'_>, key: &str, value: &str) -> AppResult<()> {
    let now = Utc::now().to_rfc3339();
    tx.execute(
        "INSERT INTO app_settings(key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, value, now],
    )?;
    Ok(())
}

fn normalize_remote_url(endpoint: &str, remote_path: &str) -> AppResult<String> {
    let base = endpoint.trim().trim_end_matches('/');
    if !(base.starts_with("https://") || base.starts_with("http://")) {
        return Err(AppError::Validation(
            "WebDAV 服务器地址必须以 https:// 或 http:// 开头".into(),
        ));
    }
    let clean_path = remote_path.trim().trim_start_matches('/');
    let rel = if clean_path.is_empty() {
        "dream-atlas-sync.daenc"
    } else {
        clean_path
    };
    Ok(format!("{base}/{rel}"))
}

pub fn get_webdav_config(db: &Database) -> AppResult<WebDavConfigDto> {
    db.with_conn(|conn| {
        let enabled = vault_service::get_setting(conn, SETTING_WD_ENABLED)?
            .is_some_and(|v| v.trim() == "1" || v.trim() == "true");
        let endpoint = vault_service::get_setting(conn, SETTING_WD_ENDPOINT)?.unwrap_or_default();
        let username = vault_service::get_setting(conn, SETTING_WD_USERNAME)?.unwrap_or_default();
        let remote_path = vault_service::get_setting(conn, SETTING_WD_REMOTE_PATH)?
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "/DreamAtlas/dream-atlas-vault.daenc".to_string());
        let include_media = vault_service::get_setting(conn, SETTING_WD_INCLUDE_MEDIA)?
            .is_some_and(|v| v.trim() == "1" || v.trim() == "true");
        let last_remote_etag = vault_service::get_setting(conn, SETTING_WD_LAST_ETAG)?
            .filter(|s| !s.trim().is_empty());
        let last_sync_at = vault_service::get_setting(conn, SETTING_WD_LAST_SYNC_AT)?;
        let last_sync_status = vault_service::get_setting(conn, SETTING_WD_LAST_STATUS)?;

        Ok(WebDavConfigDto {
            enabled,
            endpoint,
            username,
            remote_path,
            has_password: security::has_named_secret(KEYRING_WEBDAV_PASSWORD),
            has_passphrase: security::has_named_secret(KEYRING_WEBDAV_PASSPHRASE),
            last_sync_at,
            last_sync_status,
            include_media,
            last_remote_etag,
        })
    })
}

pub fn save_webdav_config(
    db: &Database,
    enabled: bool,
    endpoint: &str,
    username: &str,
    remote_path: &str,
    password: Option<&str>,
    passphrase: Option<&str>,
    include_media: Option<bool>,
) -> AppResult<WebDavConfigDto> {
    let clean_endpoint = endpoint.trim().trim_end_matches('/').to_string();
    if enabled && !clean_endpoint.is_empty() {
        let _ = normalize_remote_url(&clean_endpoint, remote_path)?;
    }

    if let Some(pw) = password {
        if !pw.trim().is_empty() {
            security::set_named_secret(KEYRING_WEBDAV_PASSWORD, pw)?;
        }
    }
    if let Some(pp) = passphrase {
        if !pp.trim().is_empty() {
            if pp.trim().chars().count() < 6 {
                return Err(AppError::Validation(
                    "端到端加密口令至少需要 6 位字符".into(),
                ));
            }
            security::set_named_secret(KEYRING_WEBDAV_PASSPHRASE, pp)?;
        }
    }

    let clean_path = if remote_path.trim().is_empty() {
        "/DreamAtlas/dream-atlas-vault.daenc".to_string()
    } else {
        remote_path.trim().to_string()
    };

    db.with_tx(|tx| {
        upsert_setting(tx, SETTING_WD_ENABLED, if enabled { "1" } else { "0" })?;
        upsert_setting(tx, SETTING_WD_ENDPOINT, &clean_endpoint)?;
        upsert_setting(tx, SETTING_WD_USERNAME, username.trim())?;
        upsert_setting(tx, SETTING_WD_REMOTE_PATH, &clean_path)?;
        if let Some(inc) = include_media {
            upsert_setting(tx, SETTING_WD_INCLUDE_MEDIA, if inc { "1" } else { "0" })?;
        }
        Ok(())
    })?;

    get_webdav_config(db)
}

fn webdav_client(timeout_secs: u64) -> AppResult<Client> {
    Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent("DreamAtlas-WebDAV-Sync/2.0")
        .build()
        .map_err(|e| AppError::Io(format!("初始化 WebDAV 客户端失败: {e}")))
}

fn snapshot_machine_local_settings(db: &Database) -> AppResult<Vec<(String, Option<String>)>> {
    db.with_conn(|conn| {
        let mut out = Vec::with_capacity(MACHINE_LOCAL_SETTING_KEYS.len());
        for &key in MACHINE_LOCAL_SETTING_KEYS {
            let val = vault_service::get_setting(conn, key)?;
            out.push((key.to_string(), val));
        }
        Ok(out)
    })
}

fn restore_machine_local_settings(
    db: &Database,
    saved: &[(String, Option<String>)],
) -> AppResult<()> {
    db.with_tx(|tx| {
        for (key, val_opt) in saved {
            match val_opt {
                Some(v) => upsert_setting(tx, key, v)?,
                None => {
                    tx.execute("DELETE FROM app_settings WHERE key = ?1", params![key])?;
                }
            }
        }
        Ok(())
    })
}

pub fn restore_bundle_preserving_local_settings(
    db: &Database,
    is_v2_bundle: bool,
    plaintext: &[u8],
) -> AppResult<usize> {
    let local_snapshot = snapshot_machine_local_settings(db)?;
    let restored_media = if is_v2_bundle {
        unpack_vault_bundle_zip(db, plaintext)?
    } else {
        let temp_restore = db
            .backup_dir()
            .join(format!("webdav-pull-{}.db", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(db.backup_dir())?;
        std::fs::write(&temp_restore, plaintext)?;
        let restore_res = db.restore_from_snapshot(&temp_restore);
        let _ = std::fs::remove_file(&temp_restore);
        restore_res?;
        0
    };
    restore_machine_local_settings(db, &local_snapshot)?;
    Ok(restored_media)
}

fn load_credentials_for_request(
    db: &Database,
    passphrase_override: Option<&str>,
) -> AppResult<(WebDavConfigDto, String, Option<String>)> {
    let cfg = get_webdav_config(db)?;
    if cfg.endpoint.trim().is_empty() || cfg.username.trim().is_empty() {
        return Err(AppError::Validation(
            "请先填写 WebDAV 服务器地址与用户名".into(),
        ));
    }
    let password = security::get_named_secret(KEYRING_WEBDAV_PASSWORD)?
        .ok_or_else(|| AppError::Validation("请先填写 WebDAV 应用密码".into()))?;
    let passphrase = passphrase_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| security::get_named_secret(KEYRING_WEBDAV_PASSPHRASE).ok().flatten());
    Ok((cfg, password, passphrase))
}

async fn ensure_remote_parent_dirs(
    client: &Client,
    endpoint: &str,
    remote_path: &str,
    username: &str,
    password: &str,
) {
    let base = endpoint.trim().trim_end_matches('/');
    let parts: Vec<&str> = remote_path
        .trim()
        .trim_start_matches('/')
        .split('/')
        .filter(|s| !s.is_empty())
        .collect();
    if parts.len() <= 1 {
        return;
    }
    let mut acc = String::new();
    for dir_seg in &parts[..parts.len() - 1] {
        acc.push('/');
        acc.push_str(dir_seg);
        let dir_url = format!("{base}{acc}/");
        if let Ok(method) = Method::from_bytes(b"MKCOL") {
            let _ = client
                .request(method, &dir_url)
                .basic_auth(username, Some(password))
                .send()
                .await;
        }
    }
}

pub async fn test_webdav_connection(db: &Database) -> AppResult<String> {
    let (cfg, password, _) = load_credentials_for_request(db, None)?;
    let url = format!("{}/", cfg.endpoint.trim().trim_end_matches('/'));
    let client = webdav_client(15)?;
    let method = Method::from_bytes(b"OPTIONS")
        .map_err(|e| AppError::Internal(format!("WebDAV 方法无效: {e}")))?;
    let resp = client
        .request(method, &url)
        .basic_auth(&cfg.username, Some(&password))
        .send()
        .await
        .map_err(|e| AppError::Io(format!("连接 WebDAV 服务器失败: {e}")))?;

    let status = resp.status();
    if status.is_success() || status == StatusCode::NO_CONTENT || status == StatusCode::MULTI_STATUS {
        Ok(format!("WebDAV 连接正常 (HTTP {})", status.as_u16()))
    } else if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        Err(AppError::Validation(
            "WebDAV 认证失败，请检查账号或应用专用密码".into(),
        ))
    } else {
        Err(AppError::Io(format!(
            "WebDAV 返回异常状态码 HTTP {}",
            status.as_u16()
        )))
    }
}

fn record_sync_status(db: &Database, status_msg: &str, remote_etag: Option<&str>) {
    let now = Utc::now().to_rfc3339();
    let _ = db.with_tx(|tx| {
        upsert_setting(tx, SETTING_WD_LAST_SYNC_AT, &now)?;
        upsert_setting(tx, SETTING_WD_LAST_STATUS, status_msg)?;
        if let Some(etag) = remote_etag {
            upsert_setting(tx, SETTING_WD_LAST_ETAG, etag)?;
        }
        Ok(())
    });
}

pub async fn push_encrypted_to_webdav(
    db: &Database,
    passphrase_override: Option<&str>,
    force: bool,
) -> AppResult<WebDavSyncResultDto> {
    let (cfg, password, passphrase_opt) = load_credentials_for_request(db, passphrase_override)?;
    let passphrase = passphrase_opt
        .ok_or_else(|| AppError::Validation("请先设置 6 位以上的端到端加密口令".into()))?;
    let target_url = normalize_remote_url(&cfg.endpoint, &cfg.remote_path)?;

    let meta_client = webdav_client(15)?;
    if let Ok(head_resp) = meta_client
        .head(&target_url)
        .basic_auth(&cfg.username, Some(&password))
        .send()
        .await
    {
        let remote_exists = head_resp.status().is_success();
        let remote_etag = extract_etag_token(head_resp.headers());
        detect_remote_conflict(
            cfg.last_remote_etag.as_deref(),
            remote_etag.as_deref(),
            remote_exists,
            force,
        )?;
    }
    let client = webdav_client(180)?;

    // 生成干净一致性 SQLite 快照，并按配置打包 DAENC02 媒体归档或 DAENC01 纯数据库
    let snap = db.backup_wal_snapshot(None)?;
    let (encrypted_blob, media_count) = if cfg.include_media {
        let (bundle_zip, count) = pack_vault_bundle_zip(db, Path::new(&snap.snapshot_path))?;
        let _ = std::fs::remove_file(&snap.snapshot_path);
        (
            encrypt_bytes_e2e_with_magic(&bundle_zip, &passphrase, MAGIC_HEADER_V2)?,
            count,
        )
    } else {
        let raw_bytes = std::fs::read(&snap.snapshot_path)
            .map_err(|e| AppError::Io(format!("读取本地快照失败: {e}")))?;
        let _ = std::fs::remove_file(&snap.snapshot_path);
        (encrypt_bytes_e2e(&raw_bytes, &passphrase)?, 0)
    };
    let blob_len = encrypted_blob.len() as u64;

    ensure_remote_parent_dirs(
        &client,
        &cfg.endpoint,
        &cfg.remote_path,
        &cfg.username,
        &password,
    )
    .await;

    let resp = client
        .put(&target_url)
        .basic_auth(&cfg.username, Some(&password))
        .header("Content-Type", "application/octet-stream")
        .body(encrypted_blob)
        .send()
        .await
        .map_err(|e| AppError::Io(format!("上传加密快照到 WebDAV 失败: {e}")))?;

    if !(resp.status().is_success() || resp.status() == StatusCode::CREATED || resp.status() == StatusCode::NO_CONTENT) {
        let code = resp.status().as_u16();
        let msg = format!("上传失败 (HTTP {code})");
        record_sync_status(db, &msg, None);
        return Err(AppError::Io(msg));
    }

    let mut next_etag = extract_etag_token(resp.headers());
    if next_etag.is_none() {
        if let Ok(head_after) = client
            .head(&target_url)
            .basic_auth(&cfg.username, Some(&password))
            .send()
            .await
        {
            if head_after.status().is_success() {
                next_etag = extract_etag_token(head_after.headers());
            }
        }
    }

    let now = Utc::now().to_rfc3339();
    let msg = if cfg.include_media {
        format!(
            "已端到端加密上传含 {media_count} 个语音/插画资源 ({:.1} KB)",
            (blob_len as f64) / 1024.0
        )
    } else {
        format!("已端到端加密上传 ({:.1} KB)", (blob_len as f64) / 1024.0)
    };
    record_sync_status(db, &msg, next_etag.as_deref());

    Ok(WebDavSyncResultDto {
        ok: true,
        direction: "push".into(),
        message: msg,
        synced_at: now,
        remote_size_bytes: Some(blob_len),
    })
}

pub async fn pull_encrypted_from_webdav(
    db: &Database,
    passphrase_override: Option<&str>,
) -> AppResult<WebDavSyncResultDto> {
    let (cfg, password, passphrase_opt) = load_credentials_for_request(db, passphrase_override)?;
    let passphrase = passphrase_opt
        .ok_or_else(|| AppError::Validation("请输入加密同步口令以解密拉取".into()))?;
    let target_url = normalize_remote_url(&cfg.endpoint, &cfg.remote_path)?;

    let client = webdav_client(180)?;
    let resp = client
        .get(&target_url)
        .basic_auth(&cfg.username, Some(&password))
        .send()
        .await
        .map_err(|e| AppError::Io(format!("从 WebDAV 拉取备份失败: {e}")))?;

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let msg = if code == 404 {
            "远端尚无加密备份文件，请先在源设备执行上传".into()
        } else {
            format!("远端拉取失败 (HTTP {code})")
        };
        record_sync_status(db, &msg, None);
        return Err(AppError::Io(msg));
    }

    let remote_etag = extract_etag_token(resp.headers());
    let encrypted_blob = resp
        .bytes()
        .await
        .map_err(|e| AppError::Io(format!("读取远端响应失败: {e}")))?;
    let remote_size = encrypted_blob.len() as u64;
    let (is_v2_bundle, plaintext) = decrypt_bytes_e2e_versioned(&encrypted_blob, &passphrase)?;

    let restored_media = restore_bundle_preserving_local_settings(db, is_v2_bundle, &plaintext)?;

    let now = Utc::now().to_rfc3339();
    let msg = if is_v2_bundle {
        format!(
            "已解密并恢复远端库与 {restored_media} 个媒体文件 ({:.1} KB)",
            (remote_size as f64) / 1024.0
        )
    } else {
        format!(
            "已解密并恢复远端加密备份 ({:.1} KB)",
            (remote_size as f64) / 1024.0
        )
    };
    record_sync_status(db, &msg, remote_etag.as_deref());

    Ok(WebDavSyncResultDto {
        ok: true,
        direction: "pull".into(),
        message: msg,
        synced_at: now,
        remote_size_bytes: Some(remote_size),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn e2e_encryption_round_trips_and_rejects_bad_passphrase_or_tamper() {
        let payload = b"SQLite format 3\0dream-atlas-secret-vault-data-1234567890";
        let blob = encrypt_bytes_e2e(payload, "dream-secret-pass").expect("encrypt");
        assert!(blob.starts_with(b"DAENC01"));
        assert_ne!(&blob[35..], payload);

        let dec = decrypt_bytes_e2e(&blob, "dream-secret-pass").expect("decrypt");
        assert_eq!(dec, payload);

        // 错误口令必须失败
        assert!(decrypt_bytes_e2e(&blob, "wrong-pass").is_err());

        // 篡改密文必须校验失败
        let mut tampered = blob.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 0xFF;
        assert!(decrypt_bytes_e2e(&tampered, "dream-secret-pass").is_err());
    }

    #[test]
    fn daenc02_media_bundle_round_trip() {
        let tmp = std::env::temp_dir().join(format!(
            "dream_atlas_daenc02_test_{}",
            uuid::Uuid::new_v4().simple()
        ));
        let db = Database::open(&tmp).expect("open disk db");
        std::fs::create_dir_all(tmp.join("audio")).unwrap();
        std::fs::create_dir_all(tmp.join("media/images")).unwrap();
        std::fs::write(tmp.join("audio/voice_1.wav"), b"RIFFdemo").unwrap();
        std::fs::write(tmp.join("media/images/cover_1.png"), b"\x89PNG\r\n\x1a\ndemo").unwrap();

        let snap = db.backup_wal_snapshot(None).unwrap();
        let (zip_bytes, count) =
            pack_vault_bundle_zip(&db, Path::new(&snap.snapshot_path)).unwrap();
        let _ = std::fs::remove_file(&snap.snapshot_path);
        assert_eq!(count, 2);

        let encrypted =
            encrypt_bytes_e2e_with_magic(&zip_bytes, "sync-pass-v2", MAGIC_HEADER_V2).unwrap();
        assert!(encrypted.starts_with(b"DAENC02"));

        // 删除原媒体，验证解密解包能完整重建
        let _ = std::fs::remove_file(tmp.join("audio/voice_1.wav"));
        let _ = std::fs::remove_file(tmp.join("media/images/cover_1.png"));

        let (is_v2, decrypted) = decrypt_bytes_e2e_versioned(&encrypted, "sync-pass-v2").unwrap();
        assert!(is_v2);
        let restored = unpack_vault_bundle_zip(&db, &decrypted).unwrap();
        assert_eq!(restored, 2);
        assert_eq!(
            std::fs::read(tmp.join("audio/voice_1.wav")).unwrap(),
            b"RIFFdemo"
        );
        assert_eq!(
            std::fs::read(tmp.join("media/images/cover_1.png")).unwrap(),
            b"\x89PNG\r\n\x1a\ndemo"
        );

        drop(db);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn etag_conflict_detection_logic() {
        assert!(detect_remote_conflict(None, None, false, false).is_ok());
        assert!(detect_remote_conflict(Some("\"e1\""), Some("\"e1\""), true, false).is_ok());
        let err = detect_remote_conflict(Some("\"e1\""), Some("\"e2\""), true, false).unwrap_err();
        assert!(err.into_payload().message.starts_with("CONFLICT:"));
        assert!(detect_remote_conflict(Some("\"e1\""), Some("\"e2\""), true, true).is_ok());
        assert!(detect_remote_conflict(None, Some("\"e2\""), true, false).is_err());
        assert!(detect_remote_conflict(None, Some("\"e2\""), true, true).is_ok());
    }

    #[test]
    fn pull_restore_preserves_machine_local_settings() {
        let tmp_a = std::env::temp_dir().join(format!(
            "dream_atlas_wd_a_{}",
            uuid::Uuid::new_v4().simple()
        ));
        let tmp_b = std::env::temp_dir().join(format!(
            "dream_atlas_wd_b_{}",
            uuid::Uuid::new_v4().simple()
        ));
        let db_a = Database::open(&tmp_a).unwrap();
        let db_b = Database::open(&tmp_b).unwrap();

        db_a.with_tx(|tx| {
            upsert_setting(tx, "watch_dir", r"C:\Users\Alice\Dreams")?;
            upsert_setting(tx, "desktop_autostart", "0")?;
            upsert_setting(tx, "webdav_endpoint", "https://dav.alice.example/")?;
            upsert_setting(tx, "lucid_prefs_json", r#"{"enabled":true,"intervalMinutes":60,"startHour":8,"endHour":23,"pinnedSigns":["镜子"]}"#)?;
            Ok(())
        })
        .unwrap();

        db_b.with_tx(|tx| {
            upsert_setting(tx, "watch_dir", r"D:\Bob\Inbox")?;
            upsert_setting(tx, "desktop_autostart", "1")?;
            upsert_setting(tx, "webdav_endpoint", "https://dav.bob.example/")?;
            Ok(())
        })
        .unwrap();

        let snap_a = db_a.backup_wal_snapshot(None).unwrap();
        let raw_a = std::fs::read(&snap_a.snapshot_path).unwrap();
        let _ = std::fs::remove_file(&snap_a.snapshot_path);

        restore_bundle_preserving_local_settings(&db_b, false, &raw_a).unwrap();

        db_b.with_conn(|conn| {
            // 本机路径与开关保持 Device B 原值
            assert_eq!(
                vault_service::get_setting(conn, "watch_dir")?.as_deref(),
                Some(r"D:\Bob\Inbox")
            );
            assert_eq!(
                vault_service::get_setting(conn, "desktop_autostart")?.as_deref(),
                Some("1")
            );
            assert_eq!(
                vault_service::get_setting(conn, "webdav_endpoint")?.as_deref(),
                Some("https://dav.bob.example/")
            );
            // 非本机独占的清醒梦偏好随云端同步过来
            assert!(vault_service::get_setting(conn, "lucid_prefs_json")?
                .unwrap_or_default()
                .contains("镜子"));
            Ok(())
        })
        .unwrap();

        drop(db_a);
        drop(db_b);
        let _ = std::fs::remove_dir_all(&tmp_a);
        let _ = std::fs::remove_dir_all(&tmp_b);
    }
}
