pub mod migrations;
pub mod seed;

use crate::error::{AppError, AppResult};
use crate::models::{BackupResultDto, BackupSnapshotInfoDto};
use chrono::{DateTime, Local, Utc};
use rusqlite::{params, Connection, OpenFlags};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

fn ensure_sqlite_vec_registered() -> bool {
    static REGISTERED: OnceLock<bool> = OnceLock::new();
    *REGISTERED.get_or_init(|| unsafe {
        let rc = rusqlite::ffi::sqlite3_auto_extension(Some(std::mem::transmute::<
            *const (),
            unsafe extern "C" fn(
                *mut rusqlite::ffi::sqlite3,
                *mut *mut std::os::raw::c_char,
                *const rusqlite::ffi::sqlite3_api_routines,
            ) -> std::os::raw::c_int,
        >(
            sqlite_vec::sqlite3_vec_init as *const (),
        )));
        rc == 0
    })
}

pub struct Database {
    db_path: PathBuf,
    backup_dir: PathBuf,
    conn: Mutex<Connection>,
    sqlite_vec_enabled: bool,
}

impl Database {
    pub fn open(app_data_dir: &Path) -> AppResult<Self> {
        std::fs::create_dir_all(app_data_dir)?;
        let backup_dir = app_data_dir.join("backups");
        std::fs::create_dir_all(&backup_dir)?;
        let db_path = app_data_dir.join("dream_atlas.db");

        let sqlite_vec_enabled = ensure_sqlite_vec_registered();
        let conn = Connection::open(&db_path)?;
        Self::configure_and_init(conn, db_path, backup_dir, sqlite_vec_enabled)
    }

    pub fn open_in_memory() -> AppResult<Self> {
        let sqlite_vec_enabled = ensure_sqlite_vec_registered();
        let conn = Connection::open_in_memory()?;
        Self::configure_and_init(
            conn,
            PathBuf::from(":memory:"),
            std::env::temp_dir().join("dream_atlas_test_backups"),
            sqlite_vec_enabled,
        )
    }

    fn configure_and_init(
        conn: Connection,
        db_path: PathBuf,
        backup_dir: PathBuf,
        sqlite_vec_enabled: bool,
    ) -> AppResult<Self> {
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA busy_timeout = 5000;",
        )?;

        let vec_ready = migrations::run_migrations(&conn, sqlite_vec_enabled)?;
        seed::seed_initial_data_if_empty(&conn)?;

        Ok(Self {
            db_path,
            backup_dir,
            conn: Mutex::new(conn),
            sqlite_vec_enabled: vec_ready,
        })
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    pub fn data_dir(&self) -> Option<PathBuf> {
        if self.db_path == Path::new(":memory:") {
            None
        } else {
            self.db_path.parent().map(|p| p.to_path_buf())
        }
    }

    pub fn backup_dir(&self) -> &Path {
        &self.backup_dir
    }

    pub fn sqlite_vec_enabled(&self) -> bool {
        self.sqlite_vec_enabled
    }

    pub fn with_conn<F, R>(&self, f: F) -> AppResult<R>
    where
        F: FnOnce(&Connection) -> AppResult<R>,
    {
        let guard = self
            .conn
            .lock()
            .map_err(|_| AppError::DbLocked("数据库连接锁异常".into()))?;
        f(&guard)
    }

    pub fn with_tx<F, R>(&self, f: F) -> AppResult<R>
    where
        F: FnOnce(&rusqlite::Transaction<'_>) -> AppResult<R>,
    {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| AppError::DbLocked("数据库连接锁异常".into()))?;
        let tx = guard.transaction()?;
        let res = f(&tx)?;
        tx.commit()?;
        Ok(res)
    }

    pub fn backup_wal_snapshot(&self, custom_dir: Option<&Path>) -> AppResult<BackupResultDto> {
        let target_dir = custom_dir.unwrap_or(&self.backup_dir);
        std::fs::create_dir_all(target_dir)?;
        let ts = Utc::now().format("%Y%m%d_%H%M%S_%3f");
        let snapshot_path = target_dir.join(format!("dream-atlas-snapshot-{ts}.db"));
        let path_str = snapshot_path.to_string_lossy().to_string();

        self.with_conn(|conn| {
            conn.execute("VACUUM INTO ?1", params![path_str])?;
            Ok(())
        })?;

        let mut snapshots: Vec<(std::time::SystemTime, PathBuf)> = Vec::new();
        if let Ok(entries) = std::fs::read_dir(target_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|s| s.to_str()) == Some("db")
                    && p.file_name()
                        .and_then(|s| s.to_str())
                        .is_some_and(|n| n.starts_with("dream-atlas-snapshot-"))
                {
                    let mtime = entry
                        .metadata()
                        .and_then(|m| m.modified())
                        .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                    snapshots.push((mtime, p));
                }
            }
        }
        snapshots.sort_by(|a, b| b.0.cmp(&a.0));
        let mut pruned_count = 0usize;
        for (_, old_path) in snapshots.into_iter().skip(10) {
            if std::fs::remove_file(old_path).is_ok() {
                pruned_count += 1;
            }
        }

        Ok(BackupResultDto {
            snapshot_path: path_str,
            created_at: Utc::now().to_rfc3339(),
            pruned_count,
        })
    }

    pub fn list_backups(&self) -> AppResult<Vec<BackupSnapshotInfoDto>> {
        let mut out: Vec<(std::time::SystemTime, BackupSnapshotInfoDto)> = Vec::new();
        if let Ok(entries) = std::fs::read_dir(&self.backup_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|s| s.to_str()) != Some("db") {
                    continue;
                }
                let file_name = p
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or_default()
                    .to_string();
                if !file_name.starts_with("dream-atlas-") {
                    continue;
                }
                let meta = match entry.metadata() {
                    Ok(m) => m,
                    Err(_) => continue,
                };
                let mtime = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                let dt: DateTime<Utc> = mtime.into();
                let kind = if file_name.starts_with("dream-atlas-auto-") {
                    "auto"
                } else if file_name.starts_with("dream-atlas-pre-restore-") {
                    "pre_restore"
                } else {
                    "manual"
                };
                out.push((
                    mtime,
                    BackupSnapshotInfoDto {
                        file_name,
                        path: p.to_string_lossy().to_string(),
                        size_bytes: meta.len(),
                        created_at: dt.to_rfc3339(),
                        kind: kind.to_string(),
                    },
                ));
            }
        }
        out.sort_by(|a, b| b.0.cmp(&a.0));
        Ok(out.into_iter().map(|(_, item)| item).collect())
    }

    pub fn rotate_auto_backup_if_due(&self, keep_count: usize) -> AppResult<Option<BackupResultDto>> {
        if self.db_path == Path::new(":memory:") {
            return Ok(None);
        }
        std::fs::create_dir_all(&self.backup_dir)?;
        let today = Local::now().format("%Y%m%d").to_string();
        let target_name = format!("dream-atlas-auto-{today}.db");
        let target_path = self.backup_dir.join(&target_name);
        if target_path.exists() {
            return Ok(None);
        }

        let path_str = target_path.to_string_lossy().to_string();
        self.with_conn(|conn| {
            conn.execute("VACUUM INTO ?1", params![path_str])?;
            Ok(())
        })?;

        let mut autos: Vec<(std::time::SystemTime, PathBuf)> = Vec::new();
        if let Ok(entries) = std::fs::read_dir(&self.backup_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|s| s.to_str()) == Some("db")
                    && p.file_name()
                        .and_then(|s| s.to_str())
                        .is_some_and(|n| n.starts_with("dream-atlas-auto-"))
                {
                    let mtime = entry
                        .metadata()
                        .and_then(|m| m.modified())
                        .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                    autos.push((mtime, p));
                }
            }
        }
        autos.sort_by(|a, b| b.0.cmp(&a.0));
        let mut pruned_count = 0usize;
        for (_, old_path) in autos.into_iter().skip(keep_count.max(1)) {
            if std::fs::remove_file(old_path).is_ok() {
                pruned_count += 1;
            }
        }

        Ok(Some(BackupResultDto {
            snapshot_path: path_str,
            created_at: Utc::now().to_rfc3339(),
            pruned_count,
        }))
    }

    pub fn restore_from_snapshot(&self, source_path: &Path) -> AppResult<String> {
        if !source_path.is_file() {
            return Err(AppError::Validation("指定的快照文件不存在".into()));
        }

        // 先以只读方式校验快照完整性和核心表结构
        let src_conn = Connection::open_with_flags(
            source_path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        let integrity: String = src_conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
        if !integrity.eq_ignore_ascii_case("ok") {
            return Err(AppError::Validation(format!(
                "快照文件完整性校验失败: {integrity}"
            )));
        }
        let has_dreams: i64 = src_conn.query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='dreams'",
            [],
            |r| r.get(0),
        )?;
        if has_dreams == 0 {
            return Err(AppError::Validation(
                "所选文件不是有效的 Dream Atlas 数据库快照（缺少 dreams 表）".into(),
            ));
        }

        // 恢复前为当前库自动保留一份 pre-restore 安全快照（内存测试库跳过）
        if self.db_path != Path::new(":memory:") {
            std::fs::create_dir_all(&self.backup_dir)?;
            let ts = Utc::now().format("%Y%m%d_%H%M%S_%3f");
            let pre_path = self
                .backup_dir
                .join(format!("dream-atlas-pre-restore-{ts}.db"));
            let pre_str = pre_path.to_string_lossy().to_string();
            self.with_conn(|conn| {
                conn.execute("VACUUM INTO ?1", params![pre_str])?;
                Ok(())
            })?;
        }

        let mut guard = self
            .conn
            .lock()
            .map_err(|_| AppError::DbLocked("数据库连接锁异常".into()))?;
        let backup = rusqlite::backup::Backup::new(&src_conn, &mut *guard)?;
        backup.run_to_completion(256, std::time::Duration::from_millis(5), None)?;
        drop(backup);
        drop(src_conn);

        let _ = guard.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        let _ = migrations::run_migrations(&guard, self.sqlite_vec_enabled)?;

        Ok(source_path.to_string_lossy().to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile_helper::TempDir;

    mod tempfile_helper {
        use std::path::PathBuf;
        pub struct TempDir(pub PathBuf);
        impl TempDir {
            pub fn new(prefix: &str) -> Self {
                let p = std::env::temp_dir().join(format!("{prefix}_{}", uuid::Uuid::new_v4()));
                std::fs::create_dir_all(&p).unwrap();
                Self(p)
            }
        }
        impl Drop for TempDir {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
    }

    #[test]
    fn opens_and_migrates_with_seed_and_wal_backup() {
        let dir = TempDir::new("dream_atlas_db_test");
        let db = Database::open(&dir.0).expect("db open");
        assert!(db.sqlite_vec_enabled(), "sqlite-vec should load cleanly");
        let count: i64 = db
            .with_conn(|c| Ok(c.query_row("SELECT COUNT(*) FROM dreams", [], |r| r.get(0))?))
            .unwrap();
        assert_eq!(count, 10);

        let all_long = db
            .with_conn(|c| {
                let mut stmt = c.prepare("SELECT raw_content FROM dreams")?;
                let rows = stmt
                    .query_map([], |r| r.get::<_, String>(0))?
                    .collect::<rusqlite::Result<Vec<_>>>()?;
                Ok(rows.into_iter().all(|s| s.trim().chars().count() >= 1000))
            })
            .unwrap();
        assert!(all_long, "every seeded dream must have >= 1000 characters");

        let snap = db.backup_wal_snapshot(None).expect("wal backup");
        assert!(Path::new(&snap.snapshot_path).exists());

        // Verify snapshot is a valid standalone SQLite DB
        let snap_conn = Connection::open(&snap.snapshot_path).unwrap();
        let snap_count: i64 = snap_conn
            .query_row("SELECT COUNT(*) FROM dreams", [], |r| r.get(0))
            .unwrap();
        assert_eq!(snap_count, 10);
        drop(snap_conn);

        // Delete a dream, then verify restore_from_snapshot recovers all 10 dreams cleanly
        db.with_conn(|c| {
            c.execute("DELETE FROM dreams WHERE id = 'd1'", [])?;
            Ok(())
        })
        .unwrap();
        let after_del: i64 = db
            .with_conn(|c| Ok(c.query_row("SELECT COUNT(*) FROM dreams", [], |r| r.get(0))?))
            .unwrap();
        assert_eq!(after_del, 9);

        db.restore_from_snapshot(Path::new(&snap.snapshot_path))
            .expect("restore snapshot");
        let after_restore: i64 = db
            .with_conn(|c| Ok(c.query_row("SELECT COUNT(*) FROM dreams", [], |r| r.get(0))?))
            .unwrap();
        assert_eq!(after_restore, 10);

        let listed = db.list_backups().expect("list backups");
        assert!(listed.len() >= 2);
    }
}
