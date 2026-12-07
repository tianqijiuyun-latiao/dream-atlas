use super::dreams::{ensure_entity_in_tx, load_dream_by_id};
use super::load_vault_state;
use crate::core::dual_link::extract_dual_links;
use crate::core::search::upsert_dream_search_tokens;
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::*;
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::Path;

pub fn sha256_hex(content: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(content);
    hex::encode(hasher.finalize())
}

pub fn import_text_idempotent(
    db: &Database,
    source_channel: &str,
    file_path: &str,
    file_name: &str,
    content: &str,
    source_label: &str,
) -> AppResult<(Option<DreamRecordDto>, InboxSyncLogDto)> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("导入文本不能为空".into()));
    }
    let hash = sha256_hex(trimmed.as_bytes());
    let now = Utc::now().to_rfc3339();
    let today = Utc::now().format("%Y-%m-%d").to_string();

    db.with_tx(|tx| {
        let already: Option<String> = tx
            .query_row(
                "SELECT id FROM sync_inbox_logs WHERE content_sha256 = ?1 AND import_status = 'imported'",
                params![hash],
                |r| r.get(0),
            )
            .optional()?;

        if already.is_some() {
            let log = InboxSyncLogDto {
                id: format!("log_{}", uuid::Uuid::new_v4().simple()),
                source_channel: source_channel.to_string(),
                file_path: file_path.to_string(),
                file_name: file_name.to_string(),
                content_sha256: hash,
                file_size: content.len() as i64,
                dream_id: None,
                import_status: "skipped_duplicate".to_string(),
                error_message: "内容 SHA-256 重复，已幂等跳过".to_string(),
                imported_at: now.clone(),
            };
            tx.execute(
                "INSERT INTO sync_inbox_logs(id, source_channel, file_path, file_name, content_sha256, file_size, dream_id, import_status, error_message, imported_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, ?8, ?9)",
                params![
                    log.id,
                    log.source_channel,
                    log.file_path,
                    log.file_name,
                    log.content_sha256,
                    log.file_size,
                    log.import_status,
                    log.error_message,
                    log.imported_at
                ],
            )?;
            return Ok((None, log));
        }

        let max_order: i64 =
            tx.query_row("SELECT COALESCE(MAX(era_order), 0) FROM dreams", [], |r| r.get(0))?;
        let dream_id = format!("d_imp_{}", uuid::Uuid::new_v4().simple());

        let parsed_links = extract_dual_links(trimmed);
        let mut confirmed_ids = Vec::new();
        for l in parsed_links {
            let ent = ensure_entity_in_tx(tx, &l.entity_type, &l.name, "导入时自动双链提取")?;
            confirmed_ids.push(ent.id);
        }

        let mut sensory = BTreeMap::new();
        sensory.insert("tactile".to_string(), 4u8);
        if trimmed.contains('味') || trimmed.contains('咸') || trimmed.contains('甜') {
            sensory.insert("gustatory".to_string(), 4u8);
        } else {
            sensory.insert("weightless".to_string(), 4u8);
        }
        let sensory_json = serde_json::to_string(&sensory)?;

        tx.execute(
            "INSERT INTO dreams (
                id, title, raw_content, date_type, dream_date, fuzzy_era, era_order, era_label,
                dream_type, lucidity_score, sensory_intensities, emotion_tags, reality_anchor,
                status, source_label, audio_path, series_id, is_public, public_post_id,
                published_at, created_at, updated_at
             ) VALUES (?1, '', ?2, 'exact', ?3, '', ?4, ?5, 'vivid', 3, ?6, '[]', '手机速记导入', 'draft', ?7, NULL, NULL, 0, NULL, NULL, ?8, ?9)",
            params![
                dream_id,
                trimmed,
                today,
                max_order + 1,
                today,
                sensory_json,
                source_label,
                now,
                now
            ],
        )?;

        for eid in &confirmed_ids {
            tx.execute(
                "INSERT OR IGNORE INTO dream_entity_links(dream_id, entity_id, role_context, source, status, link_origin, confidence, mention_count, created_at, updated_at)
                 VALUES (?1, ?2, '', 'manual', 'confirmed', 'inline', NULL, 1, ?3, ?4)",
                params![dream_id, eid, now, now],
            )?;
        }

        upsert_dream_search_tokens(tx, &dream_id, "", trimmed, "", &[], "手机速记导入")?;

        let log = InboxSyncLogDto {
            id: format!("log_{}", uuid::Uuid::new_v4().simple()),
            source_channel: source_channel.to_string(),
            file_path: file_path.to_string(),
            file_name: file_name.to_string(),
            content_sha256: hash,
            file_size: content.len() as i64,
            dream_id: Some(dream_id.clone()),
            import_status: "imported".to_string(),
            error_message: String::new(),
            imported_at: now.clone(),
        };
        tx.execute(
            "INSERT INTO sync_inbox_logs(id, source_channel, file_path, file_name, content_sha256, file_size, dream_id, import_status, error_message, imported_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'imported', '', ?8)",
            params![
                log.id,
                log.source_channel,
                log.file_path,
                log.file_name,
                log.content_sha256,
                log.file_size,
                dream_id,
                log.imported_at
            ],
        )?;

        let saved = load_dream_by_id(tx, &dream_id)?;
        Ok((saved, log))
    })
}

pub fn import_batch_paste(db: &Database, raw_text: &str) -> AppResult<ImportSummaryDto> {
    let re_split = regex::Regex::new(r"(?m)^\s*---+\s*$").expect("valid split regex");
    let segments: Vec<&str> = re_split
        .split(raw_text)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    if segments.is_empty() {
        return Err(AppError::Validation("未检测到有效的分隔文本片段".into()));
    }

    let mut summary = ImportSummaryDto {
        imported_count: 0,
        skipped_duplicate_count: 0,
        failed_count: 0,
        dream_ids: Vec::new(),
        logs: Vec::new(),
    };

    for (idx, seg) in segments.into_iter().enumerate() {
        match import_text_idempotent(
            db,
            "paste",
            "",
            &format!("paste_{}.txt", idx + 1),
            seg,
            "微信备忘导入",
        ) {
            Ok((Some(d), log)) => {
                summary.imported_count += 1;
                summary.dream_ids.push(d.id);
                summary.logs.push(log);
            }
            Ok((None, log)) => {
                summary.skipped_duplicate_count += 1;
                summary.logs.push(log);
            }
            Err(_) => {
                summary.failed_count += 1;
            }
        }
    }

    Ok(summary)
}

pub fn import_files(db: &Database, paths: &[String]) -> AppResult<ImportSummaryDto> {
    let mut summary = ImportSummaryDto {
        imported_count: 0,
        skipped_duplicate_count: 0,
        failed_count: 0,
        dream_ids: Vec::new(),
        logs: Vec::new(),
    };

    for p in paths {
        let path = Path::new(p);
        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("unknown")
            .to_string();
        let lower = file_name.to_lowercase();
        let content = if lower.ends_with(".m4a") || lower.ends_with(".mp3") || lower.ends_with(".wav") {
            format!(
                "[语音附件: {file_name}] （本地离线待转写草稿，请在工作台补充或启用本地 Whisper）"
            )
        } else {
            match std::fs::read_to_string(path) {
                Ok(c) => c,
                Err(_) => {
                    summary.failed_count += 1;
                    continue;
                }
            }
        };

        match import_text_idempotent(
            db,
            "file_drop",
            p,
            &file_name,
            &content,
            &format!("文件导入 ({file_name})"),
        ) {
            Ok((Some(d), log)) => {
                summary.imported_count += 1;
                summary.dream_ids.push(d.id);
                summary.logs.push(log);
            }
            Ok((None, log)) => {
                summary.skipped_duplicate_count += 1;
                summary.logs.push(log);
            }
            Err(_) => {
                summary.failed_count += 1;
            }
        }
    }

    Ok(summary)
}


pub fn export_vault_to_file(db: &Database, file_path: &str, mode: &str) -> AppResult<usize> {
    let state = load_vault_state(db)?;
    let content = match mode {
        "json" => serde_json::to_string_pretty(&state)?,
        "counselor" => {
            let mut buf = format!(
                "# 近期梦境与情绪节律复盘摘要\n\n- 统计样本：{} 场梦\n\n## 重点梦境摘要\n\n",
                state.dreams.len()
            );
            for d in state.dreams.iter().take(12) {
                let date_label = if d.date_type == "exact" {
                    d.dream_date.as_deref().unwrap_or("")
                } else {
                    &d.fuzzy_era
                };
                let title = if d.title.trim().is_empty() {
                    "未命名梦境碎片"
                } else {
                    d.title.trim()
                };
                buf.push_str(&format!(
                    "### [{}] {}\n- 清醒度：{}/5 | 现实状态：{}\n- 摘要：{}\n\n",
                    date_label,
                    title,
                    d.lucidity_score,
                    if d.reality_anchor.is_empty() {
                        "未填"
                    } else {
                        &d.reality_anchor
                    },
                    d.raw_content
                ));
            }
            buf
        }
        _ => {
            let mut buf = String::new();
            for d in &state.dreams {
                let date_label = if d.date_type == "exact" {
                    d.dream_date.as_deref().unwrap_or("")
                } else {
                    &d.fuzzy_era
                };
                let title = if d.title.trim().is_empty() {
                    "未命名梦境碎片"
                } else {
                    d.title.trim()
                };
                buf.push_str(&format!(
                    "---\ntitle: \"{}\"\ndate: \"{}\"\nlucidity: {}\nstatus: \"{}\"\n---\n\n{}\n\n",
                    title.replace('"', "\\\""),
                    date_label,
                    d.lucidity_score,
                    d.status,
                    d.raw_content
                ));
            }
            buf
        }
    };

    let bytes_len = content.len();
    std::fs::write(file_path, content)?;
    Ok(bytes_len)
}

