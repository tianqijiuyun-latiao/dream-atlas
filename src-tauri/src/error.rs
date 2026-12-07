use serde::Serialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppErrorPayload {
    pub code: String,
    pub message: String,
    pub recoverable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fallback_action: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<HashMap<String, serde_json::Value>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IpcEnvelope<T> {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<T>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<AppErrorPayload>,
}

impl<T> IpcEnvelope<T> {
    pub fn ok(data: T) -> Self {
        Self {
            ok: true,
            data: Some(data),
            error: None,
        }
    }

    pub fn err(err: AppError) -> Self {
        Self {
            ok: false,
            data: None,
            error: Some(err.into_payload()),
        }
    }
}

#[derive(Debug, Clone)]
pub enum AppError {
    AiDisabled(String),
    AiContentFiltered(String),
    AiTimeout(String),
    DbLocked(String),
    Validation(String),
    Io(String),
    VaultLocked(String),
    Internal(String),
}

impl AppError {
    pub fn into_payload(self) -> AppErrorPayload {
        match self {
            AppError::AiDisabled(message) => AppErrorPayload {
                code: "ERR_AI_DISABLED".into(),
                message,
                recoverable: true,
                fallback_action: Some("switch_local_ai".into()),
                details: None,
            },
            AppError::AiContentFiltered(message) => AppErrorPayload {
                code: "ERR_AI_CONTENT_FILTERED".into(),
                message,
                recoverable: true,
                fallback_action: Some("switch_local_ai".into()),
                details: None,
            },
            AppError::AiTimeout(message) => AppErrorPayload {
                code: "ERR_AI_TIMEOUT".into(),
                message,
                recoverable: true,
                fallback_action: Some("switch_offline".into()),
                details: None,
            },
            AppError::DbLocked(message) => AppErrorPayload {
                code: "ERR_DB_LOCKED".into(),
                message,
                recoverable: true,
                fallback_action: None,
                details: None,
            },
            AppError::Validation(message) => AppErrorPayload {
                code: "ERR_VALIDATION".into(),
                message,
                recoverable: true,
                fallback_action: None,
                details: None,
            },
            AppError::Io(message) => AppErrorPayload {
                code: "ERR_IO".into(),
                message,
                recoverable: false,
                fallback_action: Some("manual_export".into()),
                details: None,
            },
            AppError::VaultLocked(message) => AppErrorPayload {
                code: "ERR_VAULT_LOCKED".into(),
                message,
                recoverable: true,
                fallback_action: Some("unlock_vault".into()),
                details: None,
            },
            AppError::Internal(message) => AppErrorPayload {
                code: "ERR_INTERNAL".into(),
                message,
                recoverable: false,
                fallback_action: None,
                details: None,
            },
        }
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AppError::AiDisabled(m)
            | AppError::AiContentFiltered(m)
            | AppError::AiTimeout(m)
            | AppError::DbLocked(m)
            | AppError::Validation(m)
            | AppError::Io(m)
            | AppError::VaultLocked(m)
            | AppError::Internal(m) => write!(f, "{m}"),
        }
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(err: rusqlite::Error) -> Self {
        let msg = err.to_string();
        if msg.contains("database is locked") || msg.contains("SQLITE_BUSY") {
            AppError::DbLocked(format!("本地数据库繁忙，请稍后重试: {msg}"))
        } else {
            AppError::Internal(format!("SQLite 操作失败: {msg}"))
        }
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        AppError::Io(format!("本地文件读写失败: {err}"))
    }
}

impl From<serde_json::Error> for AppError {
    fn from(err: serde_json::Error) -> Self {
        AppError::Validation(format!("JSON 解析/序列化失败: {err}"))
    }
}

pub type AppResult<T> = Result<T, AppError>;

pub fn envelope_from_result<T>(res: AppResult<T>) -> IpcEnvelope<T> {
    match res {
        Ok(data) => IpcEnvelope::ok(data),
        Err(err) => IpcEnvelope::err(err),
    }
}
