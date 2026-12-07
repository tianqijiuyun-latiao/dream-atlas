pub mod migrations;
pub mod seed;

use crate::error::{AppError, AppResult};
use crate::models::BackupResultDto;
use chrono::Utc;
use rusqlite::{params, Connection};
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
    }
}
