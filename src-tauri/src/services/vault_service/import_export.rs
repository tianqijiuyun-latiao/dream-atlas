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
use std::io::{BufWriter, Write};
use std::path::Path;
use std::sync::OnceLock;

pub fn sha256_hex(content: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(content);
    hex::encode(hasher.finalize())
}

#[allow(clippy::too_many_arguments)]
fn import_text_in_tx(
    tx: &rusqlite::Transaction<'_>,
    next_era_order: &mut i64,
    source_channel: &str,
    file_path: &str,
    file_name: &str,
    content: &str,
    source_label: &str,
    load_record: bool,
) -> AppResult<(Option<String>, Option<DreamRecordDto>, InboxSyncLogDto)> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("导入文本不能为空".into()));
    }
    let hash = sha256_hex(trimmed.as_bytes());
    let now = Utc::now().to_rfc3339();
    let today = Utc::now().format("%Y-%m-%d").to_string();

    let already: Option<String> = {
        let mut stmt = tx.prepare_cached(
            "SELECT id FROM sync_inbox_logs WHERE content_sha256 = ?1 AND import_status = 'imported'",
        )?;
        stmt.query_row(params![hash], |r| r.get(0)).optional()?
    };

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
        let mut ins_log = tx.prepare_cached(
            "INSERT INTO sync_inbox_logs(id, source_channel, file_path, file_name, content_sha256, file_size, dream_id, import_status, error_message, imported_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, ?8, ?9)",
        )?;
        ins_log.execute(params![
            log.id,
            log.source_channel,
            log.file_path,
            log.file_name,
            log.content_sha256,
            log.file_size,
            log.import_status,
            log.error_message,
            log.imported_at
        ])?;
        return Ok((None, None, log));
    }

    *next_era_order += 1;
    let era_order = *next_era_order;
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

    {
        let mut ins_dream = tx.prepare_cached(
            "INSERT INTO dreams (
                id, title, raw_content, date_type, dream_date, fuzzy_era, era_order, era_label,
                dream_type, lucidity_score, sensory_intensities, emotion_tags, reality_anchor,
                status, source_label, audio_path, series_id, is_public, public_post_id,
                published_at, created_at, updated_at
             ) VALUES (?1, '', ?2, 'exact', ?3, '', ?4, ?5, 'vivid', 3, ?6, '[]', '手机速记导入', 'draft', ?7, NULL, NULL, 0, NULL, NULL, ?8, ?9)",
        )?;
        ins_dream.execute(params![
            dream_id,
            trimmed,
            today,
            era_order,
            today,
            sensory_json,
            source_label,
            now,
            now
        ])?;
    }

    if !confirmed_ids.is_empty() {
        let mut ins_link = tx.prepare_cached(
            "INSERT OR IGNORE INTO dream_entity_links(dream_id, entity_id, role_context, source, status, link_origin, confidence, mention_count, created_at, updated_at)
             VALUES (?1, ?2, '', 'manual', 'confirmed', 'inline', NULL, 1, ?3, ?4)",
        )?;
        for eid in &confirmed_ids {
            ins_link.execute(params![dream_id, eid, now, now])?;
        }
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
    {
        let mut ins_log = tx.prepare_cached(
            "INSERT INTO sync_inbox_logs(id, source_channel, file_path, file_name, content_sha256, file_size, dream_id, import_status, error_message, imported_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'imported', '', ?8)",
        )?;
        ins_log.execute(params![
            log.id,
            log.source_channel,
            log.file_path,
            log.file_name,
            log.content_sha256,
            log.file_size,
            dream_id,
            log.imported_at
        ])?;
    }

    let saved = if load_record {
        load_dream_by_id(tx, &dream_id)?
    } else {
        None
    };
    Ok((Some(dream_id), saved, log))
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
    db.with_tx(|tx| {
        let mut next_order: i64 =
            tx.query_row("SELECT COALESCE(MAX(era_order), 0) FROM dreams", [], |r| r.get(0))?;
        let (_, saved, log) = import_text_in_tx(
            tx,
            &mut next_order,
            source_channel,
            file_path,
            file_name,
            trimmed,
            source_label,
            true,
        )?;
        Ok((saved, log))
    })
}

pub fn import_batch_paste(db: &Database, raw_text: &str) -> AppResult<ImportSummaryDto> {
    static RE_SPLIT: OnceLock<regex::Regex> = OnceLock::new();
    let re_split =
        RE_SPLIT.get_or_init(|| regex::Regex::new(r"(?m)^\s*---+\s*$").expect("valid split regex"));
    let segments: Vec<&str> = re_split
        .split(raw_text)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    if segments.is_empty() {
        return Err(AppError::Validation("未检测到有效的分隔文本片段".into()));
    }

    db.with_tx(|tx| {
        let mut summary = ImportSummaryDto {
            imported_count: 0,
            skipped_duplicate_count: 0,
            failed_count: 0,
            dream_ids: Vec::new(),
            logs: Vec::with_capacity(segments.len()),
        };
        let mut next_order: i64 =
            tx.query_row("SELECT COALESCE(MAX(era_order), 0) FROM dreams", [], |r| r.get(0))?;

        for (idx, seg) in segments.into_iter().enumerate() {
            match import_text_in_tx(
                tx,
                &mut next_order,
                "paste",
                "",
                &format!("paste_{}.txt", idx + 1),
                seg,
                "微信备忘导入",
                false,
            ) {
                Ok((Some(dream_id), _, log)) => {
                    summary.imported_count += 1;
                    summary.dream_ids.push(dream_id);
                    summary.logs.push(log);
                }
                Ok((None, _, log)) => {
                    summary.skipped_duplicate_count += 1;
                    summary.logs.push(log);
                }
                Err(_) => {
                    summary.failed_count += 1;
                }
            }
        }

        Ok(summary)
    })
}

pub fn import_files(db: &Database, paths: &[String]) -> AppResult<ImportSummaryDto> {
    let mut summary = ImportSummaryDto {
        imported_count: 0,
        skipped_duplicate_count: 0,
        failed_count: 0,
        dream_ids: Vec::new(),
        logs: Vec::new(),
    };

    let mut prepared: Vec<(&str, String, String)> = Vec::with_capacity(paths.len());
    for p in paths {
        let path = Path::new(p);
        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("unknown")
            .to_string();
        let lower = file_name.to_lowercase();
        let content = if lower.ends_with(".m4a") || lower.ends_with(".mp3") || lower.ends_with(".wav")
        {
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
        prepared.push((p.as_str(), file_name, content));
    }

    if prepared.is_empty() {
        return Ok(summary);
    }

    db.with_tx(|tx| {
        let mut next_order: i64 =
            tx.query_row("SELECT COALESCE(MAX(era_order), 0) FROM dreams", [], |r| r.get(0))?;

        for (file_path, file_name, content) in &prepared {
            match import_text_in_tx(
                tx,
                &mut next_order,
                "file_drop",
                file_path,
                file_name,
                content,
                &format!("文件导入 ({file_name})"),
                false,
            ) {
                Ok((Some(dream_id), _, log)) => {
                    summary.imported_count += 1;
                    summary.dream_ids.push(dream_id);
                    summary.logs.push(log);
                }
                Ok((None, _, log)) => {
                    summary.skipped_duplicate_count += 1;
                    summary.logs.push(log);
                }
                Err(_) => {
                    summary.failed_count += 1;
                }
            }
        }

        Ok(summary)
    })
}

pub fn export_vault_to_file(db: &Database, file_path: &str, mode: &str) -> AppResult<usize> {
    match mode {
        "json" => {
            let state = load_vault_state(db)?;
            let file = std::fs::File::create(file_path)?;
            {
                let mut writer = BufWriter::new(&file);
                serde_json::to_writer_pretty(&mut writer, &state)?;
                writer.flush()?;
            }
            Ok(file.metadata()?.len() as usize)
        }
        "counselor" => {
            let file = std::fs::File::create(file_path)?;
            let mut writer = BufWriter::new(file);
            let mut written = 0usize;

            db.with_read_conn(|conn| {
                let total_dreams: i64 =
                    conn.query_row("SELECT COUNT(*) FROM dreams", [], |r| r.get(0))?;
                let header = format!(
                    "# 近期梦境与情绪节律复盘摘要\n\n- 统计样本：{} 场梦\n\n## 重点梦境摘要\n\n",
                    total_dreams
                );
                writer.write_all(header.as_bytes())?;
                written += header.len();

                let mut stmt = conn.prepare_cached(
                    "SELECT title, raw_content, date_type, dream_date, fuzzy_era, lucidity_score, reality_anchor
                     FROM dreams
                     ORDER BY era_order DESC, created_at DESC
                     LIMIT 12",
                )?;
                let mut rows = stmt.query([])?;
                while let Some(r) = rows.next()? {
                    let title_raw: String = r.get(0)?;
                    let raw_content: String = r.get(1)?;
                    let date_type: String = r.get(2)?;
                    let dream_date: Option<String> = r.get(3)?;
                    let fuzzy_era: String = r.get(4)?;
                    let lucidity_score: i64 = r.get(5)?;
                    let reality_anchor: String = r.get(6)?;

                    let date_label = if date_type == "exact" {
                        dream_date.as_deref().unwrap_or("").to_string()
                    } else {
                        fuzzy_era
                    };
                    let title = if title_raw.trim().is_empty() {
                        "未命名梦境碎片"
                    } else {
                        title_raw.trim()
                    };
                    let anchor = if reality_anchor.is_empty() {
                        "未填"
                    } else {
                        &reality_anchor
                    };
                    let block = format!(
                        "### [{}] {}\n- 清醒度：{}/5 | 现实状态：{}\n- 摘要：{}\n\n",
                        date_label, title, lucidity_score, anchor, raw_content
                    );
                    writer.write_all(block.as_bytes())?;
                    written += block.len();
                }
                Ok(())
            })?;
            writer.flush()?;
            Ok(written)
        }
        _ => {
            let file = std::fs::File::create(file_path)?;
            let mut writer = BufWriter::new(file);
            let mut written = 0usize;

            db.with_read_conn(|conn| {
                let mut stmt = conn.prepare_cached(
                    "SELECT title, raw_content, date_type, dream_date, fuzzy_era, lucidity_score, status
                     FROM dreams
                     ORDER BY era_order DESC, created_at DESC",
                )?;
                let mut rows = stmt.query([])?;
                while let Some(r) = rows.next()? {
                    let title_raw: String = r.get(0)?;
                    let raw_content: String = r.get(1)?;
                    let date_type: String = r.get(2)?;
                    let dream_date: Option<String> = r.get(3)?;
                    let fuzzy_era: String = r.get(4)?;
                    let lucidity_score: i64 = r.get(5)?;
                    let status: String = r.get(6)?;

                    let date_label = if date_type == "exact" {
                        dream_date.as_deref().unwrap_or("").to_string()
                    } else {
                        fuzzy_era
                    };
                    let title = if title_raw.trim().is_empty() {
                        "未命名梦境碎片"
                    } else {
                        title_raw.trim()
                    };
                    let block = format!(
                        "---\ntitle: \"{}\"\ndate: \"{}\"\nlucidity: {}\nstatus: \"{}\"\n---\n\n{}\n\n",
                        title.replace('"', "\\\""),
                        date_label,
                        lucidity_score,
                        status,
                        raw_content
                    );
                    writer.write_all(block.as_bytes())?;
                    written += block.len();
                }
                Ok(())
            })?;
            writer.flush()?;
            Ok(written)
        }
    }
}

