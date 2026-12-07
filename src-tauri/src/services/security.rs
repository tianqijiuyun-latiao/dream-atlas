use crate::db::Database;
use crate::error::{AppError, AppResult};
use argon2::password_hash::SaltString;
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier};
use chrono::Utc;
use keyring::Entry;
use rusqlite::{params, OptionalExtension};

const KEYRING_SERVICE: &str = "dream-atlas";
const KEYRING_CLOUD_KEY: &str = "cloud-api-key";
const SETTING_PIN_HASH: &str = "app_pin_hash";

pub fn set_cloud_api_key(api_key: &str) -> AppResult<()> {
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        return clear_cloud_api_key();
    }
    let entry = Entry::new(KEYRING_SERVICE, KEYRING_CLOUD_KEY)
        .map_err(|e| AppError::Io(format!("无法访问系统凭据管理器: {e}")))?;
    entry
        .set_password(trimmed)
        .map_err(|e| AppError::Io(format!("保存 API Key 到系统密钥链失败: {e}")))?;
    Ok(())
}

pub fn get_cloud_api_key() -> AppResult<Option<String>> {
    let entry = Entry::new(KEYRING_SERVICE, KEYRING_CLOUD_KEY)
        .map_err(|e| AppError::Io(format!("无法访问系统凭据管理器: {e}")))?;
    match entry.get_password() {
        Ok(pw) if !pw.trim().is_empty() => Ok(Some(pw)),
        Ok(_) => Ok(None),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::Io(format!("读取系统密钥链失败: {e}"))),
    }
}

pub fn clear_cloud_api_key() -> AppResult<()> {
    let entry = Entry::new(KEYRING_SERVICE, KEYRING_CLOUD_KEY)
        .map_err(|e| AppError::Io(format!("无法访问系统凭据管理器: {e}")))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Io(format!("清除系统密钥链失败: {e}"))),
    }
}

pub fn has_cloud_api_key() -> bool {
    matches!(get_cloud_api_key(), Ok(Some(_)))
}

pub fn set_provider_api_key(provider_id: &str, api_key: &str) -> AppResult<()> {
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        return clear_provider_api_key(provider_id);
    }
    let key_name = format!("provider-key-{provider_id}");
    let entry = Entry::new(KEYRING_SERVICE, &key_name)
        .map_err(|e| AppError::Io(format!("无法访问系统凭据管理器: {e}")))?;
    entry
        .set_password(trimmed)
        .map_err(|e| AppError::Io(format!("保存供应商密钥失败: {e}")))?;
    Ok(())
}

pub fn get_provider_api_key(provider_id: &str) -> AppResult<Option<String>> {
    let key_name = format!("provider-key-{provider_id}");
    let entry = Entry::new(KEYRING_SERVICE, &key_name)
        .map_err(|e| AppError::Io(format!("无法访问系统凭据管理器: {e}")))?;
    match entry.get_password() {
        Ok(pw) if !pw.trim().is_empty() => Ok(Some(pw)),
        Ok(_) => Ok(None),
        Err(keyring::Error::NoEntry) => {
            if provider_id == "prov_openai" {
                return get_cloud_api_key();
            }
            Ok(None)
        }
        Err(e) => Err(AppError::Io(format!("读取供应商密钥失败: {e}"))),
    }
}

pub fn clear_provider_api_key(provider_id: &str) -> AppResult<()> {
    let key_name = format!("provider-key-{provider_id}");
    let entry = Entry::new(KEYRING_SERVICE, &key_name)
        .map_err(|e| AppError::Io(format!("无法访问系统凭据管理器: {e}")))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Io(format!("清除供应商密钥失败: {e}"))),
    }
}

pub fn has_provider_api_key(provider_id: &str) -> bool {
    matches!(get_provider_api_key(provider_id), Ok(Some(_)))
}

pub fn set_named_secret(key_name: &str, value: &str) -> AppResult<()> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return clear_named_secret(key_name);
    }
    let entry = Entry::new(KEYRING_SERVICE, key_name)
        .map_err(|e| AppError::Io(format!("无法访问系统凭据管理器: {e}")))?;
    entry
        .set_password(trimmed)
        .map_err(|e| AppError::Io(format!("保存密钥到系统凭据链失败: {e}")))?;
    Ok(())
}

pub fn get_named_secret(key_name: &str) -> AppResult<Option<String>> {
    let entry = Entry::new(KEYRING_SERVICE, key_name)
        .map_err(|e| AppError::Io(format!("无法访问系统凭据管理器: {e}")))?;
    match entry.get_password() {
        Ok(pw) if !pw.trim().is_empty() => Ok(Some(pw)),
        Ok(_) => Ok(None),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::Io(format!("读取系统凭据失败: {e}"))),
    }
}

pub fn clear_named_secret(key_name: &str) -> AppResult<()> {
    let entry = Entry::new(KEYRING_SERVICE, key_name)
        .map_err(|e| AppError::Io(format!("无法访问系统凭据管理器: {e}")))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Io(format!("清除系统凭据失败: {e}"))),
    }
}

pub fn has_named_secret(key_name: &str) -> bool {
    matches!(get_named_secret(key_name), Ok(Some(_)))
}

pub fn has_pin_lock(db: &Database) -> AppResult<bool> {
    db.with_conn(|conn| {
        let val: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![SETTING_PIN_HASH],
                |r| r.get(0),
            )
            .optional()?;
        Ok(val.is_some_and(|s| !s.trim().is_empty()))
    })
}

pub fn set_pin_lock(db: &Database, pin: Option<&str>) -> AppResult<bool> {
    let now = Utc::now().to_rfc3339();
    match pin.map(str::trim).filter(|p| !p.is_empty()) {
        None => {
            db.with_tx(|tx| {
                tx.execute(
                    "DELETE FROM app_settings WHERE key = ?1",
                    params![SETTING_PIN_HASH],
                )?;
                Ok(())
            })?;
            Ok(false)
        }
        Some(raw_pin) => {
            if raw_pin.chars().count() < 4 {
                return Err(AppError::Validation("应用锁 PIN 至少需要 4 位字符".into()));
            }
            let salt = SaltString::encode_b64(uuid::Uuid::new_v4().as_bytes())
                .map_err(|e| AppError::Internal(format!("生成盐值失败: {e}")))?;
            let hash = Argon2::default()
                .hash_password(raw_pin.as_bytes(), &salt)
                .map_err(|e| AppError::Internal(format!("Argon2id 哈希失败: {e}")))?
                .to_string();
            db.with_tx(|tx| {
                tx.execute(
                    "INSERT INTO app_settings(key, value, updated_at) VALUES (?1, ?2, ?3)
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                    params![SETTING_PIN_HASH, hash, now],
                )?;
                Ok(())
            })?;
            Ok(true)
        }
    }
}

pub fn verify_pin_lock(db: &Database, pin: &str) -> AppResult<bool> {
    let stored: Option<String> = db.with_conn(|conn| {
        Ok(conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![SETTING_PIN_HASH],
                |r| r.get(0),
            )
            .optional()?)
    })?;
    let Some(hash_str) = stored else {
        return Ok(true);
    };
    let parsed = PasswordHash::new(&hash_str)
        .map_err(|e| AppError::Internal(format!("读取 PIN 哈希格式异常: {e}")))?;
    Ok(Argon2::default()
        .verify_password(pin.trim().as_bytes(), &parsed)
        .is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn argon2_pin_set_and_verify() {
        let db = Database::open_in_memory().unwrap();
        assert!(!has_pin_lock(&db).unwrap());
        assert!(set_pin_lock(&db, Some("2468")).unwrap());
        assert!(has_pin_lock(&db).unwrap());
        assert!(verify_pin_lock(&db, "2468").unwrap());
        assert!(!verify_pin_lock(&db, "0000").unwrap());
        assert!(!set_pin_lock(&db, None).unwrap());
        assert!(!has_pin_lock(&db).unwrap());
    }
}
