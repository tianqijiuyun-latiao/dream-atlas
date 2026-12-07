use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{WebDavConfigDto, WebDavSyncResultDto};
use crate::services::{security, vault_service};
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::Argon2;
use chrono::Utc;
use reqwest::{Client, Method, StatusCode};
use rusqlite::params;
use std::time::Duration;

const MAGIC_HEADER: &[u8; 7] = b"DAENC01";
const KEYRING_WEBDAV_PASSWORD: &str = "webdav-password";
const KEYRING_WEBDAV_PASSPHRASE: &str = "webdav-sync-passphrase";

const SETTING_WD_ENABLED: &str = "webdav_enabled";
const SETTING_WD_ENDPOINT: &str = "webdav_endpoint";
const SETTING_WD_USERNAME: &str = "webdav_username";
const SETTING_WD_REMOTE_PATH: &str = "webdav_remote_path";
const SETTING_WD_LAST_SYNC_AT: &str = "webdav_last_sync_at";
const SETTING_WD_LAST_STATUS: &str = "webdav_last_status";

/// 使用 Argon2id 从用户主口令派生 256-bit 对称密钥，并以 AES-256-GCM 封装端到端加密载荷。
/// 格式: `[7B MAGIC "DAENC01"] [16B Salt] [12B Nonce] [Ciphertext + 16B Tag]`
pub fn encrypt_bytes_e2e(plaintext: &[u8], passphrase: &str) -> AppResult<Vec<u8>> {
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
    out.extend_from_slice(MAGIC_HEADER);
    out.extend_from_slice(&salt);
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

/// 解密 `DAENC01` 格式的端到端加密载荷，口令错误或密文遭篡改会明确报错。
pub fn decrypt_bytes_e2e(blob: &[u8], passphrase: &str) -> AppResult<Vec<u8>> {
    let clean_pass = passphrase.trim();
    if clean_pass.is_empty() {
        return Err(AppError::Validation("请输入加密同步口令以解密远端备份".into()));
    }
    if blob.len() < 7 + 16 + 12 + 16 || &blob[..7] != MAGIC_HEADER {
        return Err(AppError::Validation(
            "远端文件不是有效的 Dream Atlas 加密快照 (MAGIC 不匹配)".into(),
        ));
    }

    let salt = &blob[7..23];
    let nonce_bytes = &blob[23..35];
    let ciphertext = &blob[35..];

    let mut key = [0u8; 32];
    Argon2::default()
        .hash_password_into(clean_pass.as_bytes(), salt, &mut key)
        .map_err(|e| AppError::Internal(format!("Argon2 密钥派生失败: {e}")))?;

    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| AppError::Internal(format!("初始化 AES-GCM 失败: {e}")))?;
    cipher
        .decrypt(Nonce::from_slice(nonce_bytes), ciphertext)
        .map_err(|_| AppError::Validation("解密失败：加密口令错误或远端文件已损坏".into()))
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
        Ok(())
    })?;

    get_webdav_config(db)
}

fn webdav_client() -> AppResult<Client> {
    Client::builder()
        .timeout(Duration::from_secs(30))
        .user_agent("DreamAtlas-WebDAV-Sync/2.0")
        .build()
        .map_err(|e| AppError::Io(format!("初始化 WebDAV 客户端失败: {e}")))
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
    let client = webdav_client()?;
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

fn record_sync_status(db: &Database, status_msg: &str) {
    let now = Utc::now().to_rfc3339();
    let _ = db.with_tx(|tx| {
        upsert_setting(tx, SETTING_WD_LAST_SYNC_AT, &now)?;
        upsert_setting(tx, SETTING_WD_LAST_STATUS, status_msg)?;
        Ok(())
    });
}

pub async fn push_encrypted_to_webdav(
    db: &Database,
    passphrase_override: Option<&str>,
) -> AppResult<WebDavSyncResultDto> {
    let (cfg, password, passphrase_opt) = load_credentials_for_request(db, passphrase_override)?;
    let passphrase = passphrase_opt
        .ok_or_else(|| AppError::Validation("请先设置 6 位以上的端到端加密口令".into()))?;
    let target_url = normalize_remote_url(&cfg.endpoint, &cfg.remote_path)?;

    // 生成干净一致性 SQLite 快照并读出字节
    let snap = db.backup_wal_snapshot(None)?;
    let raw_bytes = std::fs::read(&snap.snapshot_path)
        .map_err(|e| AppError::Io(format!("读取本地快照失败: {e}")))?;
    let encrypted_blob = encrypt_bytes_e2e(&raw_bytes, &passphrase)?;
    let blob_len = encrypted_blob.len() as u64;

    let client = webdav_client()?;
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
        record_sync_status(db, &msg);
        return Err(AppError::Io(msg));
    }

    let now = Utc::now().to_rfc3339();
    let msg = format!("已端到端加密上传 ({:.1} KB)", (blob_len as f64) / 1024.0);
    record_sync_status(db, &msg);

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

    let client = webdav_client()?;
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
        record_sync_status(db, &msg);
        return Err(AppError::Io(msg));
    }

    let encrypted_blob = resp
        .bytes()
        .await
        .map_err(|e| AppError::Io(format!("读取远端响应失败: {e}")))?;
    let remote_size = encrypted_blob.len() as u64;
    let plaintext = decrypt_bytes_e2e(&encrypted_blob, &passphrase)?;

    let temp_restore = db
        .backup_dir()
        .join(format!("webdav-pull-{}.db", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(db.backup_dir())?;
    std::fs::write(&temp_restore, &plaintext)?;
    let restore_res = db.restore_from_snapshot(&temp_restore);
    let _ = std::fs::remove_file(&temp_restore);
    restore_res?;

    let now = Utc::now().to_rfc3339();
    let msg = format!(
        "已解密并恢复远端加密备份 ({:.1} KB)",
        (remote_size as f64) / 1024.0
    );
    record_sync_status(db, &msg);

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
}
