use super::{parse_sensory_json, type_label};
use crate::core::dual_link::{extract_dual_links, merge_confirmed_entity_ids};
use crate::core::search::{
    delete_dream_search_tokens, delete_dream_search_tokens_by_rowid, search_dream_ids,
    upsert_dream_search_tokens,
};
use crate::db::{seed, Database};
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::services::security;
use chrono::Utc;
use rusqlite::{params, params_from_iter, Connection, OptionalExtension};
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;
use std::time::Instant;

pub fn get_setting(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![key],
            |r| r.get(0),
        )
        .optional()?)
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "INSERT INTO app_settings(key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, value, now],
    )?;
    Ok(())
}

fn row_to_dream_record(r: &rusqlite::Row<'_>) -> rusqlite::Result<DreamRecordDto> {
    let sensory_raw: String = r.get(10)?;
    let emotion_raw: String = r.get(11)?;
    let emotion_tags: Vec<String> = serde_json::from_str(&emotion_raw).unwrap_or_default();
    Ok(DreamRecordDto {
        id: r.get(0)?,
        title: r.get(1)?,
        raw_content: r.get(2)?,
        acts: Vec::new(),
        date_type: r.get(3)?,
        dream_date: r.get(4)?,
        fuzzy_era: r.get(5)?,
        era_order: r.get(6)?,
        era_label: r.get(7)?,
        dream_type: r.get(8)?,
        lucidity_score: r.get::<_, i64>(9)?.clamp(1, 5) as u8,
        sensory_intensities: parse_sensory_json(&sensory_raw),
        emotion_tags,
        reality_anchor: r.get(12)?,
        status: r.get(13)?,
        source_label: r.get(14)?,
        audio_path: r.get(15)?,
        series_id: r.get(16)?,
        is_public: r.get::<_, i64>(17)? != 0,
        public_post_id: r.get(18)?,
        confirmed_entity_ids: Vec::new(),
        ai_suggestions: Vec::new(),
        ai_chat: Vec::new(),
        novel_chapters: Vec::new(),
        created_at: r.get(19)?,
        updated_at: r.get(20)?,
    })
}

pub(super) fn load_dream_by_id(conn: &Connection, dream_id: &str) -> AppResult<Option<DreamRecordDto>> {
    let mut list = load_dreams_by_ids(conn, &[dream_id.to_string()])?;
    Ok(list.pop())
}

pub fn load_dream_by_id_pub(db: &Database, dream_id: &str) -> AppResult<Option<DreamRecordDto>> {
    db.with_read_conn(|conn| load_dream_by_id(conn, dream_id))
}

pub fn load_dreams_by_series(conn: &Connection, series_id: &str) -> AppResult<Vec<DreamRecordDto>> {
    let mut stmt = conn.prepare_cached(
        "SELECT id FROM dreams WHERE series_id = ?1 ORDER BY era_order ASC, created_at ASC",
    )?;
    let ids: Vec<String> = stmt
        .query_map(params![series_id], |r| r.get(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    load_dreams_by_ids(conn, &ids)
}

pub fn load_dreams_by_ids(conn: &Connection, ids: &[String]) -> AppResult<Vec<DreamRecordDto>> {
    let mut unique_ids: Vec<String> = Vec::with_capacity(ids.len());
    let mut seen: HashSet<&str> = HashSet::with_capacity(ids.len());
    for id in ids {
        if !id.is_empty() && seen.insert(id.as_str()) {
            unique_ids.push(id.clone());
        }
    }
    if unique_ids.is_empty() {
        return Ok(Vec::new());
    }

    let placeholders = vec!["?"; unique_ids.len()].join(", ");

    let sql_dreams = format!(
        "SELECT id, title, raw_content, date_type, dream_date, fuzzy_era, era_order, era_label,
                dream_type, lucidity_score, sensory_intensities, emotion_tags, reality_anchor,
                status, source_label, audio_path, series_id, is_public, public_post_id,
                created_at, updated_at
         FROM dreams WHERE id IN ({placeholders})"
    );
    let mut dream_map: HashMap<String, DreamRecordDto> = HashMap::with_capacity(unique_ids.len());
    {
        let mut stmt = conn.prepare(&sql_dreams)?;
        let rows = stmt.query_map(params_from_iter(unique_ids.iter()), row_to_dream_record)?;
        for d in rows {
            let d = d?;
            dream_map.insert(d.id.clone(), d);
        }
    }
    if dream_map.is_empty() {
        return Ok(Vec::new());
    }

    let sql_acts = format!(
        "SELECT id, dream_id, act_order, title, transition_type, content
         FROM dream_acts WHERE dream_id IN ({placeholders}) ORDER BY dream_id ASC, act_order ASC"
    );
    {
        let mut stmt = conn.prepare(&sql_acts)?;
        let rows = stmt.query_map(params_from_iter(unique_ids.iter()), |r| {
            Ok(DreamActDto {
                id: r.get(0)?,
                dream_id: r.get(1)?,
                act_order: r.get(2)?,
                title: r.get(3)?,
                transition_type: r.get(4)?,
                content: r.get(5)?,
            })
        })?;
        for act in rows.flatten() {
            if let Some(d) = dream_map.get_mut(&act.dream_id) {
                d.acts.push(act);
            }
        }
    }

    let sql_links = format!(
        "SELECT l.dream_id, l.entity_id, l.status, l.confidence, e.name, e.entity_type
         FROM dream_entity_links l
         JOIN entities e ON e.id = l.entity_id
         WHERE l.dream_id IN ({placeholders})
         ORDER BY l.created_at ASC"
    );
    {
        let mut stmt = conn.prepare(&sql_links)?;
        let rows = stmt.query_map(params_from_iter(unique_ids.iter()), |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Option<f64>>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
            ))
        })?;
        for (did, entity_id, status, conf, name, etype) in rows.flatten() {
            if let Some(d) = dream_map.get_mut(&did) {
                if status == "confirmed" {
                    d.confirmed_entity_ids.push(entity_id);
                } else if status == "pending" {
                    d.ai_suggestions.push(AiCandidateDto {
                        name,
                        type_label: type_label(&etype).to_string(),
                        entity_type: etype,
                        confidence: conf.unwrap_or(0.8),
                    });
                }
            }
        }
    }

    let sql_arts = format!(
        "SELECT dream_id, id, artifact_type, title, content_or_path, created_at
         FROM ai_artifacts
         WHERE dream_id IN ({placeholders})
           AND artifact_type IN ('qa_interpret', 'novel_chapter')
         ORDER BY created_at ASC"
    );
    {
        let mut stmt = conn.prepare(&sql_arts)?;
        let rows = stmt.query_map(params_from_iter(unique_ids.iter()), |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
            ))
        })?;
        for (did, art_id, art_type, title, content, created_at) in rows.flatten() {
            if let Some(d) = dream_map.get_mut(&did) {
                if art_type == "qa_interpret" {
                    if let Ok(msgs) = serde_json::from_str::<Vec<AiChatMessageDto>>(&content) {
                        d.ai_chat = msgs;
                    }
                } else if art_type == "novel_chapter" {
                    let body = serde_json::from_str::<serde_json::Value>(&content)
                        .ok()
                        .and_then(|v| v.get("body").and_then(|b| b.as_str()).map(String::from))
                        .unwrap_or(content);
                    d.novel_chapters.push(NovelChapterDto {
                        id: art_id,
                        title,
                        body,
                        created_at,
                    });
                }
            }
        }
    }

    let mut out = Vec::with_capacity(unique_ids.len());
    for id in unique_ids {
        if let Some(d) = dream_map.remove(&id) {
            out.push(d);
        }
    }
    Ok(out)
}

pub fn load_all_entities(conn: &Connection) -> AppResult<Vec<EntityDto>> {
    let mut stmt = conn.prepare(
        "SELECT id, entity_type, name, normalized_name, aliases, is_real_world, description
         FROM entities ORDER BY created_at ASC, name ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        let aliases_raw: String = r.get(4)?;
        let aliases: Vec<String> = serde_json::from_str(&aliases_raw).unwrap_or_default();
        Ok(EntityDto {
            id: r.get(0)?,
            entity_type: r.get(1)?,
            name: r.get(2)?,
            normalized_name: r.get(3)?,
            aliases,
            is_real_world: r.get::<_, i64>(5)? != 0,
            description: r.get(6)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn load_all_dreams(conn: &Connection) -> AppResult<Vec<DreamRecordDto>> {
    let mut dreams: Vec<DreamRecordDto> = {
        let mut stmt = conn.prepare(
            "SELECT id, title, raw_content, date_type, dream_date, fuzzy_era, era_order, era_label,
                    dream_type, lucidity_score, sensory_intensities, emotion_tags, reality_anchor,
                    status, source_label, audio_path, series_id, is_public, public_post_id,
                    created_at, updated_at
             FROM dreams ORDER BY era_order DESC, created_at DESC",
        )?;
        let rows = stmt
            .query_map([], row_to_dream_record)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows
    };
    if dreams.is_empty() {
        return Ok(dreams);
    }

    let idx_by_id: HashMap<String, usize> = dreams
        .iter()
        .enumerate()
        .map(|(i, d)| (d.id.clone(), i))
        .collect();

    {
        let mut stmt = conn.prepare(
            "SELECT id, dream_id, act_order, title, transition_type, content
             FROM dream_acts ORDER BY dream_id ASC, act_order ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(DreamActDto {
                id: r.get(0)?,
                dream_id: r.get(1)?,
                act_order: r.get(2)?,
                title: r.get(3)?,
                transition_type: r.get(4)?,
                content: r.get(5)?,
            })
        })?;
        for act in rows.flatten() {
            if let Some(&idx) = idx_by_id.get(&act.dream_id) {
                dreams[idx].acts.push(act);
            }
        }
    }

    {
        let mut stmt = conn.prepare(
            "SELECT l.dream_id, l.entity_id, l.status, l.confidence, e.name, e.entity_type
             FROM dream_entity_links l
             JOIN entities e ON e.id = l.entity_id
             ORDER BY l.created_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Option<f64>>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
            ))
        })?;
        for (did, entity_id, status, conf, name, etype) in rows.flatten() {
            if let Some(&idx) = idx_by_id.get(&did) {
                if status == "confirmed" {
                    dreams[idx].confirmed_entity_ids.push(entity_id);
                } else if status == "pending" {
                    dreams[idx].ai_suggestions.push(AiCandidateDto {
                        name,
                        type_label: type_label(&etype).to_string(),
                        entity_type: etype,
                        confidence: conf.unwrap_or(0.8),
                    });
                }
            }
        }
    }

    {
        let mut stmt = conn.prepare(
            "SELECT dream_id, id, artifact_type, title, content_or_path, created_at
             FROM ai_artifacts
             WHERE dream_id IS NOT NULL AND artifact_type IN ('qa_interpret', 'novel_chapter')
             ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
            ))
        })?;
        for (did, art_id, art_type, title, content, created_at) in rows.flatten() {
            if let Some(&idx) = idx_by_id.get(&did) {
                if art_type == "qa_interpret" {
                    if let Ok(msgs) = serde_json::from_str::<Vec<AiChatMessageDto>>(&content) {
                        dreams[idx].ai_chat = msgs;
                    }
                } else if art_type == "novel_chapter" {
                    let body = serde_json::from_str::<serde_json::Value>(&content)
                        .ok()
                        .and_then(|v| v.get("body").and_then(|b| b.as_str()).map(String::from))
                        .unwrap_or(content);
                    dreams[idx].novel_chapters.push(NovelChapterDto {
                        id: art_id,
                        title,
                        body,
                        created_at,
                    });
                }
            }
        }
    }

    Ok(dreams)
}

pub fn load_vault_state(db: &Database) -> AppResult<VaultStateDto> {
    db.with_read_conn(|conn| {
        let theme = get_setting(conn, "theme")?.unwrap_or_else(|| "starlight".into());
        let ai_mode = get_setting(conn, "ai_mode")?.unwrap_or_else(|| "offline".into());
        let hero_collapsed =
            get_setting(conn, "hero_collapsed")?.unwrap_or_else(|| "false".into()) == "true";
        let celebration_enabled =
            get_setting(conn, "celebration_enabled")?.unwrap_or_else(|| "true".into()) != "false";

        let dreams = load_all_dreams(conn)?;
        let entities = load_all_entities(conn)?;

        let mut s_stmt =
            conn.prepare("SELECT id, name, world_setting FROM dream_series ORDER BY created_at ASC")?;
        let series = s_stmt
            .query_map([], |r| {
                Ok(DreamSeriesDto {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    world_setting: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let mut r_stmt = conn.prepare(
            "SELECT id, find_text, replace_text, is_regex, priority, enabled
             FROM desensitize_rules ORDER BY priority ASC, created_at ASC",
        )?;
        let desensitize_rules = r_stmt
            .query_map([], |r| {
                Ok(DesensitizeRuleDto {
                    id: r.get(0)?,
                    find_text: r.get(1)?,
                    replace_text: r.get(2)?,
                    is_regex: r.get::<_, i64>(3)? != 0,
                    priority: r.get(4)?,
                    enabled: r.get::<_, i64>(5)? != 0,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let mut p_stmt = conn.prepare(
            "SELECT id, author, time_label, title, excerpt, tags, sensory_keys, motifs, lucidity, likes, comments
             FROM square_posts ORDER BY created_at DESC",
        )?;
        let square_posts = p_stmt
            .query_map([], |r| {
                let tags_raw: String = r.get(5)?;
                let skeys_raw: String = r.get(6)?;
                let motifs_raw: String = r.get(7)?;
                let comments_raw: String = r.get(10)?;
                Ok(SquarePostDto {
                    id: r.get(0)?,
                    author: r.get(1)?,
                    time_label: r.get(2)?,
                    title: r.get(3)?,
                    excerpt: r.get(4)?,
                    tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
                    sensory_keys: serde_json::from_str(&skeys_raw).unwrap_or_default(),
                    motifs: serde_json::from_str(&motifs_raw).unwrap_or_default(),
                    lucidity: r.get::<_, i64>(8)?.clamp(1, 5) as u8,
                    likes: r.get(9)?,
                    comments: serde_json::from_str(&comments_raw).unwrap_or_default(),
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let mut rl_stmt = conn.prepare(
            "SELECT log_date, dream_recall_state, sleep_quality, stress_level, physio_tags, notes
             FROM reality_logs ORDER BY log_date DESC",
        )?;
        let reality_logs = rl_stmt
            .query_map([], |r| {
                let tags_raw: String = r.get(4)?;
                let sq: Option<i64> = r.get(2)?;
                let sl: Option<i64> = r.get(3)?;
                Ok(RealityLogDto {
                    log_date: r.get(0)?,
                    dream_recall_state: r.get(1)?,
                    sleep_quality: sq.map(|v| v.clamp(1, 5) as u8),
                    stress_level: sl.map(|v| v.clamp(1, 5) as u8),
                    physio_tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
                    notes: r.get(5)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let mut sm_stmt = conn.prepare(
            "SELECT milestone_days FROM streak_milestones WHERE celebrated = 1 ORDER BY milestone_days ASC",
        )?;
        let celebrated_milestones = sm_stmt
            .query_map([], |r| r.get::<_, i64>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let mut dr_stmt = conn.prepare(
            "SELECT id, source_dream_id, target_dream_id, relation_type, similarity_score, source, status, created_at
             FROM dream_relations ORDER BY created_at DESC",
        )?;
        let dream_relations = dr_stmt
            .query_map([], |r| {
                Ok(DreamRelationDto {
                    id: r.get(0)?,
                    source_dream_id: r.get(1)?,
                    target_dream_id: r.get(2)?,
                    relation_type: r.get(3)?,
                    similarity_score: r.get(4)?,
                    source: r.get(5)?,
                    status: r.get(6)?,
                    created_at: r.get(7)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        Ok(VaultStateDto {
            theme,
            ai_mode,
            hero_collapsed,
            celebration_enabled,
            dreams,
            entities,
            series,
            dream_relations,
            desensitize_rules,
            square_posts,
            reality_logs,
            celebrated_milestones,
        })
    })
}

pub fn get_vault_status(db: &Database, watching: bool) -> AppResult<VaultStatusDto> {
    let has_pin = security::has_pin_lock(db)?;
    db.with_read_conn(|conn| {
        let dream_count: i64 = conn.query_row("SELECT COUNT(*) FROM dreams", [], |r| r.get(0))?;
        let entity_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM entities", [], |r| r.get(0))?;
        let watch_dir = get_setting(conn, "watch_dir")?.filter(|s| !s.trim().is_empty());

        Ok(VaultStatusDto {
            db_path: db.db_path().to_string_lossy().to_string(),
            backup_dir: db.backup_dir().to_string_lossy().to_string(),
            dream_count: dream_count as usize,
            entity_count: entity_count as usize,
            watch_dir,
            watching,
            has_pin_lock: has_pin,
            sqlite_vec_enabled: db.sqlite_vec_enabled(),
        })
    })
}

pub fn update_ui_settings(
    db: &Database,
    theme: Option<String>,
    ai_mode: Option<String>,
    hero_collapsed: Option<bool>,
    celebration_enabled: Option<bool>,
) -> AppResult<()> {
    db.with_tx(|tx| {
        if let Some(t) = theme {
            set_setting(tx, "theme", &t)?;
        }
        if let Some(m) = ai_mode {
            if !matches!(m.as_str(), "offline" | "cloud" | "local") {
                return Err(AppError::Validation(format!("非法 AI 模式: {m}")));
            }
            set_setting(tx, "ai_mode", &m)?;
        }
        if let Some(hc) = hero_collapsed {
            set_setting(tx, "hero_collapsed", if hc { "true" } else { "false" })?;
        }
        if let Some(ce) = celebration_enabled {
            set_setting(tx, "celebration_enabled", if ce { "true" } else { "false" })?;
        }
        Ok(())
    })
}

pub fn upsert_reality_log(db: &Database, mut log: RealityLogDto) -> AppResult<RealityLogDto> {
    static DATE_RE: OnceLock<regex::Regex> = OnceLock::new();
    let date_re =
        DATE_RE.get_or_init(|| regex::Regex::new(r"^\d{4}-\d{2}-\d{2}$").expect("valid date regex"));
    if !date_re.is_match(log.log_date.trim()) {
        return Err(AppError::Validation("观测日期格式必须为 YYYY-MM-DD".into()));
    }
    log.log_date = log.log_date.trim().to_string();
    if !matches!(log.dream_recall_state.as_str(), "dreamed" | "vague" | "none") {
        log.dream_recall_state = "dreamed".to_string();
    }
    log.sleep_quality = log.sleep_quality.map(|v| v.clamp(1, 5));
    log.stress_level = log.stress_level.map(|v| v.clamp(1, 5));

    let now = Utc::now().to_rfc3339();
    let tags_json = serde_json::to_string(&log.physio_tags)?;

    db.with_tx(|tx| {
        tx.execute(
            "INSERT INTO reality_logs(log_date, sleep_quality, stress_level, physio_tags, notes, dream_recall_state, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(log_date) DO UPDATE SET
                sleep_quality = excluded.sleep_quality,
                stress_level = excluded.stress_level,
                physio_tags = excluded.physio_tags,
                notes = excluded.notes,
                dream_recall_state = excluded.dream_recall_state,
                updated_at = excluded.updated_at",
            params![
                log.log_date,
                log.sleep_quality.map(|v| v as i64),
                log.stress_level.map(|v| v as i64),
                tags_json,
                log.notes,
                log.dream_recall_state,
                now,
                now
            ],
        )?;
        Ok(())
    })?;

    Ok(log)
}

pub fn mark_milestone_celebrated(db: &Database, milestone_days: i64) -> AppResult<Vec<i64>> {
    if milestone_days <= 0 {
        return Err(AppError::Validation("里程碑天数必须大于 0".into()));
    }
    let now = Utc::now().to_rfc3339();
    db.with_tx(|tx| {
        tx.execute(
            "INSERT INTO streak_milestones(milestone_days, unlocked_at, celebrated)
             VALUES (?1, ?2, 1)
             ON CONFLICT(milestone_days) DO UPDATE SET celebrated = 1",
            params![milestone_days, now],
        )?;
        let mut stmt = tx.prepare(
            "SELECT milestone_days FROM streak_milestones WHERE celebrated = 1 ORDER BY milestone_days ASC",
        )?;
        let rows = stmt
            .query_map([], |r| r.get::<_, i64>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    })
}

pub(super) fn ensure_entity_in_tx(
    tx: &rusqlite::Transaction<'_>,
    entity_type: &str,
    name: &str,
    desc: &str,
) -> AppResult<EntityDto> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("实体名称不能为空".into()));
    }
    let norm = trimmed.to_lowercase();
    let existing = tx
        .query_row(
            "SELECT id, entity_type, name, normalized_name, aliases, is_real_world, description
             FROM entities WHERE normalized_name = ?1",
            params![norm],
            |r| {
                let aliases_raw: String = r.get(4)?;
                Ok(EntityDto {
                    id: r.get(0)?,
                    entity_type: r.get(1)?,
                    name: r.get(2)?,
                    normalized_name: r.get(3)?,
                    aliases: serde_json::from_str(&aliases_raw).unwrap_or_default(),
                    is_real_world: r.get::<_, i64>(5)? != 0,
                    description: r.get(6)?,
                })
            },
        )
        .optional()?;

    if let Some(ent) = existing {
        return Ok(ent);
    }

    let now = Utc::now().to_rfc3339();
    let id = format!("e_{}", uuid::Uuid::new_v4().simple());
    let valid_type = match entity_type {
        "person" | "location" | "symbol" => entity_type,
        _ => "symbol",
    };
    tx.execute(
        "INSERT INTO entities(id, entity_type, name, normalized_name, aliases, is_real_world, description, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, '[]', 0, ?5, ?6, ?7)",
        params![id, valid_type, trimmed, norm, desc, now, now],
    )?;

    Ok(EntityDto {
        id,
        entity_type: valid_type.to_string(),
        name: trimmed.to_string(),
        normalized_name: norm,
        aliases: Vec::new(),
        is_real_world: false,
        description: desc.to_string(),
    })
}

pub fn upsert_dream(
    db: &Database,
    mut dream: DreamRecordDto,
    sync_inline: bool,
) -> AppResult<(DreamRecordDto, Vec<EntityDto>)> {
    let now = Utc::now().to_rfc3339();
    if dream.created_at.trim().is_empty() {
        dream.created_at = now.clone();
    }
    dream.updated_at = now.clone();

    dream.title = dream.title.trim().to_string();

    if dream.date_type == "fuzzy" {
        dream.dream_date = None;
    } else if dream.dream_date.as_deref().is_none_or(|s| s.trim().is_empty()) {
        dream.dream_date = Some(Utc::now().format("%Y-%m-%d").to_string());
    }

    db.with_tx(|tx| {
        if !dream.title.is_empty() {
            let dup_exists: Option<String> = tx
                .query_row(
                    "SELECT id FROM dreams WHERE id != ?1 AND LOWER(TRIM(title)) = LOWER(?2) LIMIT 1",
                    params![dream.id, dream.title],
                    |r| r.get(0),
                )
                .optional()?;
            if dup_exists.is_some() {
                return Err(AppError::Validation(format!(
                    "已存在同名梦境《{}》，请更换标题以避免关联混淆",
                    dream.title
                )));
            }
        }
        if sync_inline {
            let parsed = extract_dual_links(&dream.raw_content);
            let mut inline_ids = Vec::new();
            for link in parsed {
                let ent = ensure_entity_in_tx(
                    tx,
                    &link.entity_type,
                    &link.name,
                    "通过正文双链自动创建",
                )?;
                inline_ids.push(ent.id);
            }
            dream.confirmed_entity_ids =
                merge_confirmed_entity_ids(&dream.confirmed_entity_ids, &inline_ids);
        }

        let sensory_json = serde_json::to_string(&dream.sensory_intensities)?;
        let emotion_json = serde_json::to_string(&dream.emotion_tags)?;
        let lucidity = dream.lucidity_score.clamp(1, 5) as i64;
        let status = if dream.status == "organized" {
            "organized"
        } else {
            "draft"
        };
        let dream_type = match dream.dream_type.as_str() {
            "normal" | "vivid" | "lucid" | "nightmare" | "recurring" => dream.dream_type.as_str(),
            _ => "vivid",
        };
        let date_type = if dream.date_type == "fuzzy" {
            "fuzzy"
        } else {
            "exact"
        };

        tx.execute(
            "INSERT INTO dreams (
                id, title, raw_content, date_type, dream_date, fuzzy_era, era_order, era_label,
                dream_type, lucidity_score, sensory_intensities, emotion_tags, reality_anchor,
                status, source_label, audio_path, series_id, is_public, public_post_id,
                published_at, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, NULL, ?20, ?21)
             ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                raw_content = excluded.raw_content,
                date_type = excluded.date_type,
                dream_date = excluded.dream_date,
                fuzzy_era = excluded.fuzzy_era,
                era_order = excluded.era_order,
                era_label = excluded.era_label,
                dream_type = excluded.dream_type,
                lucidity_score = excluded.lucidity_score,
                sensory_intensities = excluded.sensory_intensities,
                emotion_tags = excluded.emotion_tags,
                reality_anchor = excluded.reality_anchor,
                status = excluded.status,
                source_label = excluded.source_label,
                audio_path = excluded.audio_path,
                series_id = excluded.series_id,
                is_public = excluded.is_public,
                public_post_id = excluded.public_post_id,
                updated_at = excluded.updated_at",
            params![
                dream.id,
                dream.title,
                dream.raw_content,
                date_type,
                dream.dream_date,
                dream.fuzzy_era,
                dream.era_order,
                dream.era_label,
                dream_type,
                lucidity,
                sensory_json,
                emotion_json,
                dream.reality_anchor,
                status,
                dream.source_label,
                dream.audio_path,
                dream.series_id,
                if dream.is_public { 1 } else { 0 },
                dream.public_post_id,
                dream.created_at,
                dream.updated_at
            ],
        )?;

        // Sync acts
        {
            let mut del_act = tx.prepare_cached("DELETE FROM dream_acts WHERE dream_id = ?1")?;
            del_act.execute(params![dream.id])?;
        }
        if !dream.acts.is_empty() {
            let mut ins_act = tx.prepare_cached(
                "INSERT INTO dream_acts(id, dream_id, act_order, title, transition_type, content, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            )?;
            for (idx, act) in dream.acts.iter().enumerate() {
                let trans = match act.transition_type.as_str() {
                    "自然过渡" | "场景突跳" | "感官骤变" | "清醒觉醒" => {
                        act.transition_type.as_str()
                    }
                    _ => "自然过渡",
                };
                let act_id = if act.id.trim().is_empty() {
                    format!("act_{}_{idx}", dream.id)
                } else {
                    act.id.clone()
                };
                ins_act.execute(params![
                    act_id,
                    dream.id,
                    idx as i64,
                    act.title,
                    trans,
                    act.content,
                    now,
                    now
                ])?;
            }
        }

        // Sync confirmed links while preserving rejected tombstones
        let mut rejected_ids: HashSet<String> = HashSet::new();
        {
            let mut r_stmt = tx.prepare_cached(
                "SELECT entity_id FROM dream_entity_links WHERE dream_id = ?1 AND status = 'rejected'",
            )?;
            let rows = r_stmt.query_map(params![dream.id], |r| r.get::<_, String>(0))?;
            for eid in rows.flatten() {
                rejected_ids.insert(eid);
            }
        }

        {
            let mut del_links = tx.prepare_cached(
                "DELETE FROM dream_entity_links WHERE dream_id = ?1 AND status <> 'rejected'",
            )?;
            del_links.execute(params![dream.id])?;
        }
        if !dream.confirmed_entity_ids.is_empty() {
            let mut ins_link = tx.prepare_cached(
                "INSERT INTO dream_entity_links(dream_id, entity_id, role_context, source, status, link_origin, confidence, mention_count, created_at, updated_at)
                 VALUES (?1, ?2, '', 'manual', 'confirmed', 'inline', NULL, 1, ?3, ?4)
                 ON CONFLICT(dream_id, entity_id) DO UPDATE SET source = 'manual', status = 'confirmed', updated_at = excluded.updated_at",
            )?;
            for eid in &dream.confirmed_entity_ids {
                ins_link.execute(params![dream.id, eid, now, now])?;
            }
        }

        if !dream.ai_suggestions.is_empty() {
            let pending_rows: Vec<(String, f64)> = {
                let mut vec = Vec::new();
                for cand in &dream.ai_suggestions {
                    let ent = ensure_entity_in_tx(
                        tx,
                        &cand.entity_type,
                        &cand.name,
                        "AI 提取候选实体",
                    )?;
                    if dream.confirmed_entity_ids.contains(&ent.id)
                        || rejected_ids.contains(&ent.id)
                    {
                        continue;
                    }
                    vec.push((ent.id, cand.confidence));
                }
                vec
            };
            if !pending_rows.is_empty() {
                let mut ins_sug = tx.prepare_cached(
                    "INSERT OR IGNORE INTO dream_entity_links(dream_id, entity_id, role_context, source, status, link_origin, confidence, mention_count, created_at, updated_at)
                     VALUES (?1, ?2, '', 'ai_suggested', 'pending', 'ai', ?3, 1, ?4, ?5)",
                )?;
                for (eid, conf) in pending_rows {
                    ins_sug.execute(params![dream.id, eid, conf, now, now])?;
                }
            }
        }

        // Sync AI chat & novel chapters
        {
            let mut del_art = tx.prepare_cached(
                "DELETE FROM ai_artifacts WHERE dream_id = ?1 AND artifact_type IN ('qa_interpret', 'novel_chapter')",
            )?;
            del_art.execute(params![dream.id])?;
        }
        if !dream.ai_chat.is_empty() {
            let chat_json = serde_json::to_string(&dream.ai_chat)?;
            let mut ins_chat = tx.prepare_cached(
                "INSERT INTO ai_artifacts(id, dream_id, series_id, artifact_type, perspective, title, content_or_path, model_name, ai_mode, created_at, updated_at)
                 VALUES (?1, ?2, NULL, 'qa_interpret', 'psychology', '追问解梦对话', ?3, 'local_or_cloud', 'offline', ?4, ?5)",
            )?;
            ins_chat.execute(params![
                format!("art_{}_chat", dream.id),
                dream.id,
                chat_json,
                now,
                now
            ])?;
        }
        if !dream.novel_chapters.is_empty() {
            let mut ins_ch = tx.prepare_cached(
                "INSERT INTO ai_artifacts(id, dream_id, series_id, artifact_type, perspective, title, content_or_path, model_name, ai_mode, created_at, updated_at)
                 VALUES (?1, ?2, NULL, 'novel_chapter', NULL, ?3, ?4, 'story_branch', 'offline', ?5, ?6)",
            )?;
            for ch in &dream.novel_chapters {
                let ch_json = serde_json::json!({ "body": ch.body }).to_string();
                ins_ch.execute(params![
                    ch.id,
                    dream.id,
                    ch.title,
                    ch_json,
                    ch.created_at,
                    now
                ])?;
            }
        }

        upsert_dream_search_tokens(
            tx,
            &dream.id,
            &dream.title,
            &dream.raw_content,
            &dream.fuzzy_era,
            &dream.emotion_tags,
            &dream.reality_anchor,
        )?;

        let saved = load_dream_by_id(tx, &dream.id)?
            .ok_or_else(|| AppError::Internal("保存梦境后未能回读记录".into()))?;
        let all_entities = load_all_entities(tx)?;
        Ok((saved, all_entities))
    })
}

pub fn delete_dream(db: &Database, dream_id: &str) -> AppResult<()> {
    db.with_tx(|tx| {
        let dream_rowid: Option<i64> = tx
            .query_row(
                "SELECT rowid FROM dreams WHERE id = ?1",
                params![dream_id],
                |r| r.get(0),
            )
            .optional()?;
        tx.execute("DELETE FROM dreams WHERE id = ?1", params![dream_id])?;
        if let Some(rid) = dream_rowid {
            delete_dream_search_tokens_by_rowid(tx, rid)?;
        } else {
            delete_dream_search_tokens(tx, dream_id)?;
        }
        Ok(())
    })
}

pub fn search_vault(db: &Database, query: &str) -> AppResult<SearchResultDto> {
    let started = Instant::now();
    let trimmed = query.trim().to_string();
    db.with_read_conn(|conn| {
        let dream_ids = search_dream_ids(conn, &trimmed, 24)?;
        let dreams = load_dreams_by_ids(conn, &dream_ids)?;

        let entities = if trimmed.is_empty() {
            let mut stmt = conn.prepare_cached(
                "SELECT id, entity_type, name, normalized_name, aliases, is_real_world, description
                 FROM entities ORDER BY created_at ASC, name ASC LIMIT 12",
            )?;
            let rows = stmt.query_map([], |r| {
                let aliases_raw: String = r.get(4)?;
                Ok(EntityDto {
                    id: r.get(0)?,
                    entity_type: r.get(1)?,
                    name: r.get(2)?,
                    normalized_name: r.get(3)?,
                    aliases: serde_json::from_str(&aliases_raw).unwrap_or_default(),
                    is_real_world: r.get::<_, i64>(5)? != 0,
                    description: r.get(6)?,
                })
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        } else {
            let mut stmt = conn.prepare_cached(
                "SELECT id, entity_type, name, normalized_name, aliases, is_real_world, description
                 FROM entities
                 WHERE instr(lower(name), lower(?1)) > 0
                    OR instr(lower(description), lower(?1)) > 0
                 ORDER BY name ASC LIMIT 12",
            )?;
            let rows = stmt.query_map(params![trimmed], |r| {
                let aliases_raw: String = r.get(4)?;
                Ok(EntityDto {
                    id: r.get(0)?,
                    entity_type: r.get(1)?,
                    name: r.get(2)?,
                    normalized_name: r.get(3)?,
                    aliases: serde_json::from_str(&aliases_raw).unwrap_or_default(),
                    is_real_world: r.get::<_, i64>(5)? != 0,
                    description: r.get(6)?,
                })
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };

        Ok(SearchResultDto {
            dreams,
            entities,
            query: trimmed,
            elapsed_ms: started.elapsed().as_millis() as u64,
        })
    })
}


pub fn reset_demo_data(db: &Database) -> AppResult<VaultStateDto> {
    db.with_tx(|tx| seed::reset_to_demo_data(tx))?;
    load_vault_state(db)
}
