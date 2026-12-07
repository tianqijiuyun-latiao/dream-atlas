use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::ImportSummaryDto;
use crate::services::vault_service;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

struct WatcherHolder {
    watch_dir: Option<PathBuf>,
    watcher: Option<RecommendedWatcher>,
}

pub struct InboxWatcherManager {
    inner: Mutex<WatcherHolder>,
}

impl InboxWatcherManager {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(WatcherHolder {
                watch_dir: None,
                watcher: None,
            }),
        }
    }

    pub fn is_watching(&self) -> bool {
        self.inner
            .lock()
            .map(|g| g.watcher.is_some())
            .unwrap_or(false)
    }

    pub fn set_watch_dir(
        &self,
        app_handle: AppHandle,
        db: Arc<Database>,
        dir: Option<String>,
    ) -> AppResult<Option<String>> {
        let cleaned = dir
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        db.with_tx(|tx| {
            vault_service::set_setting(
                tx,
                "watch_dir",
                cleaned.as_deref().unwrap_or(""),
            )?;
            Ok(())
        })?;

        let mut guard = self
            .inner
            .lock()
            .map_err(|_| AppError::Internal("目录监听锁异常".into()))?;
        guard.watcher = None;
        guard.watch_dir = None;

        let Some(dir_str) = cleaned.clone() else {
            return Ok(None);
        };
        let path = PathBuf::from(&dir_str);
        if !path.is_dir() {
            return Err(AppError::Validation(format!("监听目录不存在: {dir_str}")));
        }

        let db_clone = Arc::clone(&db);
        let app_clone = app_handle.clone();
        let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            let Ok(event) = res else { return };
            if !matches!(
                event.kind,
                EventKind::Create(_) | EventKind::Modify(_)
            ) {
                return;
            }
            for p in event.paths {
                if !is_supported_inbox_file(&p) || !p.is_file() {
                    continue;
                }
                if let Ok(content) = std::fs::read_to_string(&p) {
                    let fname = p
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("inbox.md")
                        .to_string();
                    if let Ok((Some(dream), _)) = vault_service::import_text_idempotent(
                        &db_clone,
                        "watch_dir",
                        &p.to_string_lossy(),
                        &fname,
                        &content,
                        &format!("同步目录 ({fname})"),
                    ) {
                        let _ = app_clone.emit(
                            "inbox://draft-ingested",
                            json!({
                                "count": 1,
                                "dreamIds": [dream.id],
                                "sourceChannel": "watch_dir"
                            }),
                        );
                    }
                }
            }
        })
        .map_err(|e| AppError::Io(format!("创建目录监听器失败: {e}")))?;

        watcher
            .watch(&path, RecursiveMode::NonRecursive)
            .map_err(|e| AppError::Io(format!("启动目录监听失败: {e}")))?;

        guard.watch_dir = Some(path);
        guard.watcher = Some(watcher);

        Ok(Some(dir_str))
    }

    pub fn scan_now(&self, app_handle: &AppHandle, db: &Database) -> AppResult<ImportSummaryDto> {
        let dir_opt = db.with_conn(|conn| vault_service::get_setting(conn, "watch_dir"))?;
        let Some(dir_str) = dir_opt.filter(|s| !s.trim().is_empty()) else {
            return Err(AppError::Validation("尚未配置本地同步收件箱目录".into()));
        };
        let path = PathBuf::from(&dir_str);
        if !path.is_dir() {
            return Err(AppError::Validation(format!("同步目录不存在: {dir_str}")));
        }

        let mut summary = ImportSummaryDto {
            imported_count: 0,
            skipped_duplicate_count: 0,
            failed_count: 0,
            dream_ids: Vec::new(),
            logs: Vec::new(),
        };

        for entry in std::fs::read_dir(&path)? {
            let Ok(ent) = entry else { continue };
            let p = ent.path();
            if !p.is_file() || !is_supported_inbox_file(&p) {
                continue;
            }
            let fname = p
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("inbox.md")
                .to_string();
            let Ok(content) = std::fs::read_to_string(&p) else {
                summary.failed_count += 1;
                continue;
            };
            match vault_service::import_text_idempotent(
                db,
                "watch_dir",
                &p.to_string_lossy(),
                &fname,
                &content,
                &format!("同步目录 ({fname})"),
            ) {
                Ok((Some(dream), log)) => {
                    summary.imported_count += 1;
                    summary.dream_ids.push(dream.id);
                    summary.logs.push(log);
                }
                Ok((None, log)) => {
                    summary.skipped_duplicate_count += 1;
                    summary.logs.push(log);
                }
                Err(_) => summary.failed_count += 1,
            }
        }

        if summary.imported_count > 0 {
            let _ = app_handle.emit(
                "inbox://draft-ingested",
                json!({
                    "count": summary.imported_count,
                    "dreamIds": summary.dream_ids,
                    "sourceChannel": "watch_dir"
                }),
            );
        }

        Ok(summary)
    }
}

fn is_supported_inbox_file(p: &Path) -> bool {
    let Some(ext) = p.extension().and_then(|s| s.to_str()) else {
        return false;
    };
    matches!(ext.to_lowercase().as_str(), "md" | "txt")
}
