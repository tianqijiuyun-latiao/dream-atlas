use crate::core::desensitize::desensitize_with_diff;
use crate::core::dual_link::{extract_dual_links, merge_confirmed_entity_ids};
use crate::core::graph_layout::compute_force_layout;
use crate::core::search::{delete_dream_search_tokens, search_dream_ids, upsert_dream_search_tokens};
use crate::db::{seed, Database};
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::services::security;
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::time::Instant;

fn type_label(entity_type: &str) -> &'static str {
    match entity_type {
        "person" => "人物",
        "location" => "地点",
        _ => "意象",
    }
}

fn sensory_label(key: &str) -> &'static str {
    match key {
        "tactile" => "触觉",
        "gustatory" => "味觉",
        "olfactory" => "嗅觉",
        "auditory" => "听觉",
        "weightless" => "失重/飞行",
        "pain" => "痛感/压迫",
        _ => "感官",
    }
}

fn dream_type_label(dt: &str) -> &'static str {
    match dt {
        "vivid" => "高拟真梦",
        "lucid" => "清醒梦",
        "recurring" => "连续梦",
        "nightmare" => "噩梦",
        _ => "普通梦",
    }
}

fn parse_sensory_json(raw: &str) -> SensoryMap {
    if let Ok(map) = serde_json::from_str::<SensoryMap>(raw) {
        return map;
    }
    // 兼容旧版数组格式 ["tactile","auditory"] -> {"tactile":3,"auditory":3}
    if let Ok(arr) = serde_json::from_str::<Vec<String>>(raw) {
        let mut map = BTreeMap::new();
        for k in arr {
            map.insert(k, 3);
        }
        return map;
    }
    BTreeMap::new()
}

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

fn load_dream_by_id(conn: &Connection, dream_id: &str) -> AppResult<Option<DreamRecordDto>> {
    let row = conn
        .query_row(
            "SELECT id, title, raw_content, date_type, dream_date, fuzzy_era, era_order, era_label,
                    dream_type, lucidity_score, sensory_intensities, emotion_tags, reality_anchor,
                    status, source_label, audio_path, series_id, is_public, public_post_id,
                    created_at, updated_at
             FROM dreams WHERE id = ?1",
            params![dream_id],
            |r| {
                let sensory_raw: String = r.get(10)?;
                let emotion_raw: String = r.get(11)?;
                let emotion_tags: Vec<String> =
                    serde_json::from_str(&emotion_raw).unwrap_or_default();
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
            },
        )
        .optional()?;

    let Some(mut dream) = row else {
        return Ok(None);
    };

    // Load acts
    let mut act_stmt = conn.prepare(
        "SELECT id, dream_id, act_order, title, transition_type, content
         FROM dream_acts WHERE dream_id = ?1 ORDER BY act_order ASC",
    )?;
    let acts = act_stmt
        .query_map(params![dream_id], |r| {
            Ok(DreamActDto {
                id: r.get(0)?,
                dream_id: r.get(1)?,
                act_order: r.get(2)?,
                title: r.get(3)?,
                transition_type: r.get(4)?,
                content: r.get(5)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    dream.acts = acts;

    // Load confirmed & pending entity links
    let mut link_stmt = conn.prepare(
        "SELECT l.entity_id, l.status, l.confidence, e.name, e.entity_type
         FROM dream_entity_links l
         JOIN entities e ON e.id = l.entity_id
         WHERE l.dream_id = ?1
         ORDER BY l.created_at ASC",
    )?;
    let link_rows = link_stmt.query_map(params![dream_id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<f64>>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
        ))
    })?;
    for item in link_rows.flatten() {
        let (entity_id, status, conf, name, etype) = item;
        if status == "confirmed" {
            dream.confirmed_entity_ids.push(entity_id);
        } else if status == "pending" {
            dream.ai_suggestions.push(AiCandidateDto {
                name,
                type_label: type_label(&etype).to_string(),
                entity_type: etype,
                confidence: conf.unwrap_or(0.8),
            });
        }
    }

    // Load ai_artifacts (qa_interpret & novel_chapter)
    let mut art_stmt = conn.prepare(
        "SELECT id, artifact_type, title, content_or_path, created_at
         FROM ai_artifacts WHERE dream_id = ?1 ORDER BY created_at ASC",
    )?;
    let art_rows = art_stmt.query_map(params![dream_id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
        ))
    })?;
    for row in art_rows.flatten() {
        let (art_id, art_type, title, content, created_at) = row;
        if art_type == "qa_interpret" {
            if let Ok(msgs) = serde_json::from_str::<Vec<AiChatMessageDto>>(&content) {
                dream.ai_chat = msgs;
            }
        } else if art_type == "novel_chapter" {
            let body = serde_json::from_str::<serde_json::Value>(&content)
                .ok()
                .and_then(|v| v.get("body").and_then(|b| b.as_str()).map(String::from))
                .unwrap_or(content);
            dream.novel_chapters.push(NovelChapterDto {
                id: art_id,
                title,
                body,
                created_at,
            });
        }
    }

    Ok(Some(dream))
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
    let mut stmt = conn.prepare(
        "SELECT id FROM dreams ORDER BY era_order DESC, created_at DESC",
    )?;
    let ids: Vec<String> = stmt
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        if let Some(d) = load_dream_by_id(conn, &id)? {
            out.push(d);
        }
    }
    Ok(out)
}

pub fn load_vault_state(db: &Database) -> AppResult<VaultStateDto> {
    db.with_conn(|conn| {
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
    db.with_conn(|conn| {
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
    let date_re = regex::Regex::new(r"^\d{4}-\d{2}-\d{2}$").expect("valid date regex");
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

fn ensure_entity_in_tx(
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
        tx.execute("DELETE FROM dream_acts WHERE dream_id = ?1", params![dream.id])?;
        for (idx, act) in dream.acts.iter().enumerate() {
            let trans = match act.transition_type.as_str() {
                "自然过渡" | "场景突跳" | "感官骤变" | "清醒觉醒" => act.transition_type.as_str(),
                _ => "自然过渡",
            };
            let act_id = if act.id.trim().is_empty() {
                format!("act_{}_{idx}", dream.id)
            } else {
                act.id.clone()
            };
            tx.execute(
                "INSERT INTO dream_acts(id, dream_id, act_order, title, transition_type, content, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    act_id,
                    dream.id,
                    idx as i64,
                    act.title,
                    trans,
                    act.content,
                    now,
                    now
                ],
            )?;
        }

        // Sync confirmed links while preserving rejected tombstones
        let mut rejected_ids: HashSet<String> = HashSet::new();
        {
            let mut r_stmt = tx.prepare(
                "SELECT entity_id FROM dream_entity_links WHERE dream_id = ?1 AND status = 'rejected'",
            )?;
            let rows = r_stmt.query_map(params![dream.id], |r| r.get::<_, String>(0))?;
            for eid in rows.flatten() {
                rejected_ids.insert(eid);
            }
        }

        tx.execute(
            "DELETE FROM dream_entity_links WHERE dream_id = ?1 AND status <> 'rejected'",
            params![dream.id],
        )?;
        for eid in &dream.confirmed_entity_ids {
            tx.execute(
                "INSERT INTO dream_entity_links(dream_id, entity_id, role_context, source, status, link_origin, confidence, mention_count, created_at, updated_at)
                 VALUES (?1, ?2, '', 'manual', 'confirmed', 'inline', NULL, 1, ?3, ?4)
                 ON CONFLICT(dream_id, entity_id) DO UPDATE SET source = 'manual', status = 'confirmed', updated_at = excluded.updated_at",
                params![dream.id, eid, now, now],
            )?;
        }

        for cand in &dream.ai_suggestions {
            let ent = ensure_entity_in_tx(tx, &cand.entity_type, &cand.name, "AI 提取候选实体")?;
            if dream.confirmed_entity_ids.contains(&ent.id) || rejected_ids.contains(&ent.id) {
                continue;
            }
            tx.execute(
                "INSERT OR IGNORE INTO dream_entity_links(dream_id, entity_id, role_context, source, status, link_origin, confidence, mention_count, created_at, updated_at)
                 VALUES (?1, ?2, '', 'ai_suggested', 'pending', 'ai', ?3, 1, ?4, ?5)",
                params![dream.id, ent.id, cand.confidence, now, now],
            )?;
        }

        // Sync AI chat & novel chapters
        tx.execute(
            "DELETE FROM ai_artifacts WHERE dream_id = ?1 AND artifact_type IN ('qa_interpret', 'novel_chapter')",
            params![dream.id],
        )?;
        if !dream.ai_chat.is_empty() {
            let chat_json = serde_json::to_string(&dream.ai_chat)?;
            tx.execute(
                "INSERT INTO ai_artifacts(id, dream_id, series_id, artifact_type, perspective, title, content_or_path, model_name, ai_mode, created_at, updated_at)
                 VALUES (?1, ?2, NULL, 'qa_interpret', 'psychology', '追问解梦对话', ?3, 'local_or_cloud', 'offline', ?4, ?5)",
                params![format!("art_{}_chat", dream.id), dream.id, chat_json, now, now],
            )?;
        }
        for ch in &dream.novel_chapters {
            let ch_json = serde_json::json!({ "body": ch.body }).to_string();
            tx.execute(
                "INSERT INTO ai_artifacts(id, dream_id, series_id, artifact_type, perspective, title, content_or_path, model_name, ai_mode, created_at, updated_at)
                 VALUES (?1, ?2, NULL, 'novel_chapter', NULL, ?3, ?4, 'story_branch', 'offline', ?5, ?6)",
                params![ch.id, dream.id, ch.title, ch_json, ch.created_at, now],
            )?;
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
        tx.execute("DELETE FROM dreams WHERE id = ?1", params![dream_id])?;
        delete_dream_search_tokens(tx, dream_id)?;
        Ok(())
    })
}

pub fn search_vault(db: &Database, query: &str) -> AppResult<SearchResultDto> {
    let started = Instant::now();
    let trimmed = query.trim().to_string();
    db.with_conn(|conn| {
        let dream_ids = search_dream_ids(conn, &trimmed, 24)?;
        let mut dreams = Vec::with_capacity(dream_ids.len());
        for id in dream_ids {
            if let Some(d) = load_dream_by_id(conn, &id)? {
                dreams.push(d);
            }
        }

        let entities = if trimmed.is_empty() {
            load_all_entities(conn)?.into_iter().take(12).collect()
        } else {
            let mut stmt = conn.prepare(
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

pub fn link_manual_entity(
    db: &Database,
    dream_id: &str,
    entity_type: &str,
    name: &str,
) -> AppResult<EntityMutationDto> {
    let now = Utc::now().to_rfc3339();
    db.with_tx(|tx| {
        let entity = ensure_entity_in_tx(tx, entity_type, name, "手动添加的档案实体")?;
        tx.execute(
            "INSERT INTO dream_entity_links(dream_id, entity_id, role_context, source, status, link_origin, confidence, mention_count, created_at, updated_at)
             VALUES (?1, ?2, '', 'manual', 'confirmed', 'panel', NULL, 1, ?3, ?4)
             ON CONFLICT(dream_id, entity_id) DO UPDATE SET source = 'manual', status = 'confirmed', updated_at = excluded.updated_at",
            params![dream_id, entity.id, now, now],
        )?;
        let dream = load_dream_by_id(tx, dream_id)?
            .ok_or_else(|| AppError::Validation("梦境不存在".into()))?;
        Ok(EntityMutationDto {
            dream_id: dream_id.to_string(),
            entity,
            confirmed_entity_ids: dream.confirmed_entity_ids,
        })
    })
}

pub fn unlink_entity(db: &Database, dream_id: &str, entity_id: &str) -> AppResult<()> {
    db.with_tx(|tx| {
        tx.execute(
            "DELETE FROM dream_entity_links WHERE dream_id = ?1 AND entity_id = ?2",
            params![dream_id, entity_id],
        )?;
        Ok(())
    })
}

pub fn save_ai_candidates_pending(
    db: &Database,
    dream_id: &str,
    candidates: Vec<AiCandidateDto>,
) -> AppResult<(Vec<AiCandidateDto>, Vec<EntityDto>)> {
    let now = Utc::now().to_rfc3339();
    db.with_tx(|tx| {
        for cand in &candidates {
            let ent = ensure_entity_in_tx(tx, &cand.entity_type, &cand.name, "AI 提取候选实体")?;
            let existing_status: Option<String> = tx
                .query_row(
                    "SELECT status FROM dream_entity_links WHERE dream_id = ?1 AND entity_id = ?2",
                    params![dream_id, ent.id],
                    |r| r.get(0),
                )
                .optional()?;
            if matches!(existing_status.as_deref(), Some("confirmed" | "rejected")) {
                continue;
            }
            tx.execute(
                "INSERT INTO dream_entity_links(dream_id, entity_id, role_context, source, status, link_origin, confidence, mention_count, created_at, updated_at)
                 VALUES (?1, ?2, '', 'ai_suggested', 'pending', 'ai', ?3, 1, ?4, ?5)
                 ON CONFLICT(dream_id, entity_id) DO UPDATE SET confidence = excluded.confidence, updated_at = excluded.updated_at",
                params![dream_id, ent.id, cand.confidence, now, now],
            )?;
        }
        let dream = load_dream_by_id(tx, dream_id)?
            .ok_or_else(|| AppError::Validation("梦境不存在".into()))?;
        let entities = load_all_entities(tx)?;
        Ok((dream.ai_suggestions, entities))
    })
}

pub fn review_ai_candidate(
    db: &Database,
    dream_id: &str,
    name: &str,
    entity_type: &str,
    accept: bool,
) -> AppResult<(DreamRecordDto, Vec<EntityDto>)> {
    let now = Utc::now().to_rfc3339();
    db.with_tx(|tx| {
        let ent = ensure_entity_in_tx(
            tx,
            entity_type,
            name,
            if accept {
                "AI 抽取并经用户确认"
            } else {
                "AI 提取候选项（已驳回）"
            },
        )?;
        let next_status = if accept { "confirmed" } else { "rejected" };
        tx.execute(
            "INSERT INTO dream_entity_links(dream_id, entity_id, role_context, source, status, link_origin, confidence, mention_count, created_at, updated_at)
             VALUES (?1, ?2, '', 'ai_suggested', ?3, 'ai', 0.85, 1, ?4, ?5)
             ON CONFLICT(dream_id, entity_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at",
            params![dream_id, ent.id, next_status, now, now],
        )?;
        let dream = load_dream_by_id(tx, dream_id)?
            .ok_or_else(|| AppError::Validation("梦境不存在".into()))?;
        let entities = load_all_entities(tx)?;
        Ok((dream, entities))
    })
}

pub fn create_series_for_dream(
    db: &Database,
    dream_id: &str,
    series_name: &str,
) -> AppResult<DreamSeriesDto> {
    let name = series_name.trim();
    if name.is_empty() {
        return Err(AppError::Validation("系列名称不能为空".into()));
    }
    let now = Utc::now().to_rfc3339();
    let series = DreamSeriesDto {
        id: format!("s_{}", uuid::Uuid::new_v4().simple()),
        name: name.to_string(),
        world_setting: "持续积累中的梦境世界观".to_string(),
    };
    db.with_tx(|tx| {
        tx.execute(
            "INSERT INTO dream_series(id, name, world_setting, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![series.id, series.name, series.world_setting, now, now],
        )?;
        tx.execute(
            "UPDATE dreams SET series_id = ?1, updated_at = ?2 WHERE id = ?3",
            params![series.id, now, dream_id],
        )?;
        Ok(())
    })?;
    Ok(series)
}

pub fn update_entity(
    db: &Database,
    entity_id: &str,
    name: &str,
    entity_type: &str,
    aliases: Vec<String>,
    is_real_world: bool,
    description: &str,
) -> AppResult<Vec<EntityDto>> {
    let trimmed_name = name.trim();
    if trimmed_name.is_empty() {
        return Err(AppError::Validation("实体名称不能为空".into()));
    }
    let normalized = trimmed_name.to_lowercase();
    let clean_type = match entity_type {
        "person" | "location" | "symbol" => entity_type,
        _ => "symbol",
    };
    let mut clean_aliases: Vec<String> = Vec::new();
    for a in aliases {
        let t = a.trim();
        if !t.is_empty() && !t.eq_ignore_ascii_case(trimmed_name) && !clean_aliases.contains(&t.to_string()) {
            clean_aliases.push(t.to_string());
        }
    }
    let now = Utc::now().to_rfc3339();
    db.with_tx(|tx| {
        tx.execute(
            "UPDATE entities
             SET entity_type = ?1, name = ?2, normalized_name = ?3, aliases = ?4,
                 is_real_world = ?5, description = ?6, updated_at = ?7
             WHERE id = ?8",
            params![
                clean_type,
                trimmed_name,
                normalized,
                serde_json::to_string(&clean_aliases)?,
                if is_real_world { 1 } else { 0 },
                description.trim(),
                now,
                entity_id
            ],
        )?;
        load_all_entities(tx)
    })
}

pub fn merge_entities(db: &Database, source_id: &str, target_id: &str) -> AppResult<VaultStateDto> {
    if source_id == target_id {
        return Err(AppError::Validation("不能将实体合并到自身".into()));
    }
    let now = Utc::now().to_rfc3339();
    db.with_tx(|tx| {
        let all = load_all_entities(tx)?;
        let src = all
            .iter()
            .find(|e| e.id == source_id)
            .cloned()
            .ok_or_else(|| AppError::Validation("源实体不存在".into()))?;
        let mut tgt = all
            .iter()
            .find(|e| e.id == target_id)
            .cloned()
            .ok_or_else(|| AppError::Validation("目标实体不存在".into()))?;

        // 将源实体关联的梦境迁移到目标实体
        let mut link_stmt = tx.prepare(
            "SELECT dream_id, role_context, source, status, link_origin, confidence, mention_count
             FROM dream_entity_links WHERE entity_id = ?1",
        )?;
        let links: Vec<(String, String, String, String, String, Option<f64>, i64)> = link_stmt
            .query_map(params![source_id], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(link_stmt);

        for (did, role_ctx, source, status, origin, conf, mentions) in links {
            tx.execute(
                "INSERT OR IGNORE INTO dream_entity_links(
                    dream_id, entity_id, role_context, source, status, link_origin, confidence, mention_count, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![did, target_id, role_ctx, source, status, origin, conf, mentions, now, now],
            )?;
        }

        // 合并别名与百科说明
        for cand in std::iter::once(src.name.clone()).chain(src.aliases.into_iter()) {
            let trimmed = cand.trim().to_string();
            if !trimmed.is_empty() && trimmed != tgt.name && !tgt.aliases.contains(&trimmed) {
                tgt.aliases.push(trimmed);
            }
        }
        let merged_desc = if tgt.description.trim().is_empty() {
            src.description
        } else if !src.description.trim().is_empty() && !tgt.description.contains(src.description.trim()) {
            format!("{}；{}", tgt.description.trim(), src.description.trim())
        } else {
            tgt.description
        };

        tx.execute(
            "UPDATE entities SET aliases = ?1, description = ?2, updated_at = ?3 WHERE id = ?4",
            params![
                serde_json::to_string(&tgt.aliases)?,
                merged_desc,
                now,
                target_id
            ],
        )?;
        tx.execute("DELETE FROM dream_entity_links WHERE entity_id = ?1", params![source_id])?;
        tx.execute(
            "DELETE FROM atlas_layout_cache WHERE node_key = ?1",
            params![format!("ent:{source_id}")],
        )?;
        tx.execute("DELETE FROM entities WHERE id = ?1", params![source_id])?;
        Ok(())
    })?;
    load_vault_state(db)
}

pub fn list_dream_relations(db: &Database) -> AppResult<Vec<DreamRelationDto>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, source_dream_id, target_dream_id, relation_type, similarity_score, source, status, created_at
             FROM dream_relations ORDER BY created_at DESC",
        )?;
        let rows = stmt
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
        Ok(rows)
    })
}

pub fn add_dream_relation(
    db: &Database,
    source_dream_id: &str,
    target_dream_id: &str,
    relation_type: &str,
) -> AppResult<Vec<DreamRelationDto>> {
    if source_dream_id == target_dream_id {
        return Err(AppError::Validation("不能将梦境与自身建立跨梦关联".into()));
    }
    let clean_rel = match relation_type {
        "sequel" | "same_location" | "same_person" | "similar_vibe" | "shared_sensory" => {
            relation_type
        }
        _ => "similar_vibe",
    };
    let id = format!("rel_{}", uuid::Uuid::new_v4().simple());
    let now = Utc::now().to_rfc3339();
    db.with_tx(|tx| {
        tx.execute(
            "INSERT INTO dream_relations(id, source_dream_id, target_dream_id, relation_type, similarity_score, source, status, created_at)
             VALUES (?1, ?2, ?3, ?4, 1.0, 'manual', 'confirmed', ?5)
             ON CONFLICT(source_dream_id, target_dream_id, relation_type) DO UPDATE SET status = 'confirmed'",
            params![id, source_dream_id, target_dream_id, clean_rel, now],
        )?;
        Ok(())
    })?;
    list_dream_relations(db)
}

pub fn delete_dream_relation(db: &Database, relation_id: &str) -> AppResult<Vec<DreamRelationDto>> {
    db.with_tx(|tx| {
        tx.execute("DELETE FROM dream_relations WHERE id = ?1", params![relation_id])?;
        Ok(())
    })?;
    list_dream_relations(db)
}

pub fn add_desensitize_rule(
    db: &Database,
    find_text: &str,
    replace_text: &str,
    is_regex: bool,
) -> AppResult<DesensitizeRuleDto> {
    let ft = find_text.trim();
    let rt = replace_text.trim();
    if ft.is_empty() || rt.is_empty() {
        return Err(AppError::Validation("敏感词与替换词均不能为空".into()));
    }
    if is_regex && regex::Regex::new(ft).is_err() {
        return Err(AppError::Validation("无效的正则表达式".into()));
    }
    let now = Utc::now().to_rfc3339();
    let rule = DesensitizeRuleDto {
        id: format!("r_{}", uuid::Uuid::new_v4().simple()),
        find_text: ft.to_string(),
        replace_text: rt.to_string(),
        is_regex,
        priority: 100,
        enabled: true,
    };
    db.with_tx(|tx| {
        tx.execute(
            "INSERT INTO desensitize_rules(id, find_text, replace_text, is_regex, priority, enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7)",
            params![
                rule.id,
                rule.find_text,
                rule.replace_text,
                if rule.is_regex { 1 } else { 0 },
                rule.priority,
                now,
                now
            ],
        )?;
        Ok(())
    })?;
    Ok(rule)
}

pub fn remove_desensitize_rule(db: &Database, rule_id: &str) -> AppResult<()> {
    db.with_tx(|tx| {
        tx.execute(
            "DELETE FROM desensitize_rules WHERE id = ?1",
            params![rule_id],
        )?;
        Ok(())
    })
}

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

pub fn preview_desensitize(db: &Database, dream_id: &str) -> AppResult<DesensitizePreviewDto> {
    db.with_conn(|conn| {
        let dream = load_dream_by_id(conn, dream_id)?
            .ok_or_else(|| AppError::Validation("梦境不存在".into()))?;
        let mut r_stmt = conn.prepare(
            "SELECT id, find_text, replace_text, is_regex, priority, enabled FROM desensitize_rules ORDER BY priority ASC",
        )?;
        let rules = r_stmt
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

        let raw_title = if !dream.title.trim().is_empty() {
            dream.title.trim().to_string()
        } else {
            dream
                .raw_content
                .lines()
                .next()
                .unwrap_or("未命名梦境碎片")
                .to_string()
        };
        let t_res = desensitize_with_diff(&raw_title, &rules);
        let b_res = desensitize_with_diff(&dream.raw_content, &rules);
        Ok(DesensitizePreviewDto {
            title_plain: t_res.plain,
            body_plain: b_res.plain,
            title_segments: t_res.segments,
            body_segments: b_res.segments,
            match_count: t_res.match_count + b_res.match_count,
        })
    })
}

pub fn publish_to_square(db: &Database, dream_id: &str) -> AppResult<SquarePostDto> {
    let now = Utc::now().to_rfc3339();
    db.with_tx(|tx| {
        let dream = load_dream_by_id(tx, dream_id)?
            .ok_or_else(|| AppError::Validation("梦境不存在".into()))?;
        let mut r_stmt = tx.prepare(
            "SELECT id, find_text, replace_text, is_regex, priority, enabled FROM desensitize_rules ORDER BY priority ASC",
        )?;
        let rules = r_stmt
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

        let raw_title = if !dream.title.trim().is_empty() {
            dream.title.trim().to_string()
        } else {
            dream
                .raw_content
                .lines()
                .next()
                .unwrap_or("未命名梦境碎片")
                .chars()
                .take(26)
                .collect()
        };
        let title_plain = desensitize_with_diff(&raw_title, &rules).plain;
        let body_plain = desensitize_with_diff(&dream.raw_content, &rules).plain;

        let sensory_keys: Vec<String> = dream
            .sensory_intensities
            .iter()
            .filter(|(_, &v)| v > 0)
            .map(|(k, _)| k.clone())
            .collect();

        let mut tags: Vec<String> = sensory_keys
            .iter()
            .map(|k| format!("#{}梦", sensory_label(k)))
            .collect();
        tags.push(format!("#{}", dream_type_label(&dream.dream_type)));

        let entities = load_all_entities(tx)?;
        let ent_map: HashMap<String, String> =
            entities.into_iter().map(|e| (e.id, e.name)).collect();
        let motifs: Vec<String> = dream
            .confirmed_entity_ids
            .iter()
            .filter_map(|id| ent_map.get(id).cloned())
            .collect();

        let post = SquarePostDto {
            id: format!("p_{}", uuid::Uuid::new_v4().simple()),
            author: "潜航员_07 (我)".to_string(),
            time_label: "刚刚".to_string(),
            title: title_plain,
            excerpt: body_plain,
            tags,
            sensory_keys,
            motifs,
            lucidity: dream.lucidity_score,
            likes: 1,
            comments: Vec::new(),
        };

        tx.execute(
            "INSERT INTO square_posts(id, author, time_label, title, excerpt, tags, sensory_keys, motifs, lucidity, likes, comments, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, '[]', ?11)",
            params![
                post.id,
                post.author,
                post.time_label,
                post.title,
                post.excerpt,
                serde_json::to_string(&post.tags)?,
                serde_json::to_string(&post.sensory_keys)?,
                serde_json::to_string(&post.motifs)?,
                post.lucidity as i64,
                post.likes,
                now
            ],
        )?;

        tx.execute(
            "UPDATE dreams SET is_public = 1, public_post_id = ?1, published_at = ?2, updated_at = ?2 WHERE id = ?3",
            params![post.id, now, dream_id],
        )?;

        Ok(post)
    })
}

pub fn like_square_post(db: &Database, post_id: &str) -> AppResult<i64> {
    db.with_tx(|tx| {
        tx.execute(
            "UPDATE square_posts SET likes = likes + 1 WHERE id = ?1",
            params![post_id],
        )?;
        let likes: i64 = tx.query_row(
            "SELECT likes FROM square_posts WHERE id = ?1",
            params![post_id],
            |r| r.get(0),
        )?;
        Ok(likes)
    })
}

pub fn comment_square_post(
    db: &Database,
    post_id: &str,
    text: &str,
) -> AppResult<SquareCommentDto> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("评论内容不能为空".into()));
    }
    let comment = SquareCommentDto {
        id: format!("c_{}", uuid::Uuid::new_v4().simple()),
        user: "我 (匿名马甲)".to_string(),
        text: trimmed.to_string(),
        created_at: Utc::now().to_rfc3339(),
    };
    db.with_tx(|tx| {
        let raw: String = tx.query_row(
            "SELECT comments FROM square_posts WHERE id = ?1",
            params![post_id],
            |r| r.get(0),
        )?;
        let mut comments: Vec<SquareCommentDto> = serde_json::from_str(&raw).unwrap_or_default();
        comments.push(comment.clone());
        let next_raw = serde_json::to_string(&comments)?;
        tx.execute(
            "UPDATE square_posts SET comments = ?1 WHERE id = ?2",
            params![next_raw, post_id],
        )?;
        Ok(comment)
    })
}

pub fn get_atlas_layout(db: &Database) -> AppResult<Vec<AtlasNodePosDto>> {
    db.with_tx(|tx| {
        let mut stmt =
            tx.prepare("SELECT node_key, x, y, pinned FROM atlas_layout_cache")?;
        let existing_vec = stmt
            .query_map([], |r| {
                Ok(AtlasNodePosDto {
                    node_key: r.get(0)?,
                    x: r.get(1)?,
                    y: r.get(2)?,
                    pinned: r.get::<_, i64>(3)? != 0,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let dreams = load_all_dreams(tx)?;
        let entities = load_all_entities(tx)?;
        let existing_map: HashMap<String, AtlasNodePosDto> = existing_vec
            .into_iter()
            .map(|p| (p.node_key.clone(), p))
            .collect();

        let expected_count = dreams.len() + entities.len();
        if existing_map.len() >= expected_count && expected_count > 0 {
            let mut all_present = true;
            for d in &dreams {
                if !existing_map.contains_key(&format!("drm:{}", d.id)) {
                    all_present = false;
                    break;
                }
            }
            if all_present {
                for e in &entities {
                    if !existing_map.contains_key(&format!("ent:{}", e.id)) {
                        all_present = false;
                        break;
                    }
                }
            }
            if all_present {
                return Ok(existing_map.into_values().collect());
            }
        }

        let computed = compute_force_layout(&dreams, &entities, &existing_map, false);
        persist_atlas_positions_tx(tx, &computed)?;
        Ok(computed)
    })
}

fn persist_atlas_positions_tx(
    tx: &rusqlite::Transaction<'_>,
    positions: &[AtlasNodePosDto],
) -> AppResult<()> {
    let now = Utc::now().to_rfc3339();
    for pos in positions {
        tx.execute(
            "INSERT INTO atlas_layout_cache(node_key, x, y, pinned, layout_version, updated_at)
             VALUES (?1, ?2, ?3, ?4, 1, ?5)
             ON CONFLICT(node_key) DO UPDATE SET x = excluded.x, y = excluded.y, pinned = excluded.pinned, updated_at = excluded.updated_at",
            params![pos.node_key, pos.x, pos.y, if pos.pinned { 1 } else { 0 }, now],
        )?;
    }
    Ok(())
}

pub fn save_atlas_positions(db: &Database, positions: &[AtlasNodePosDto]) -> AppResult<()> {
    db.with_tx(|tx| persist_atlas_positions_tx(tx, positions))
}

pub fn recompute_atlas_layout(db: &Database, clear_pins: bool) -> AppResult<Vec<AtlasNodePosDto>> {
    db.with_tx(|tx| {
        if clear_pins {
            tx.execute("UPDATE atlas_layout_cache SET pinned = 0", [])?;
        }
        let mut stmt =
            tx.prepare("SELECT node_key, x, y, pinned FROM atlas_layout_cache")?;
        let existing_map: HashMap<String, AtlasNodePosDto> = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    AtlasNodePosDto {
                        node_key: r.get(0)?,
                        x: r.get(1)?,
                        y: r.get(2)?,
                        pinned: r.get::<_, i64>(3)? != 0,
                    },
                ))
            })?
            .collect::<rusqlite::Result<HashMap<_, _>>>()?;

        let dreams = load_all_dreams(tx)?;
        let entities = load_all_entities(tx)?;
        let computed = compute_force_layout(&dreams, &entities, &existing_map, true);
        persist_atlas_positions_tx(tx, &computed)?;
        Ok(computed)
    })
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

pub fn reset_demo_data(db: &Database) -> AppResult<VaultStateDto> {
    db.with_tx(|tx| seed::reset_to_demo_data(tx))?;
    load_vault_state(db)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fts5_jieba_and_single_char_fallback_search() {
        let db = Database::open_in_memory().unwrap();
        let res_word = search_vault(&db, "玻璃车站").unwrap();
        assert!(res_word.dreams.iter().any(|d| d.id == "d1"));

        let res_single = search_vault(&db, "雾").unwrap();
        assert!(!res_single.dreams.is_empty());
    }

    #[test]
    fn inbox_import_is_sha256_idempotent() {
        let db = Database::open_in_memory().unwrap();
        let first = import_text_idempotent(
            &db,
            "watch_dir",
            "C:\\inbox\\test.md",
            "test.md",
            "清晨梦到一座漂浮在水面上的 [[蓝色灯塔]]",
            "同步目录",
        )
        .unwrap();
        assert!(first.0.is_some());
        assert_eq!(first.1.import_status, "imported");

        let second = import_text_idempotent(
            &db,
            "watch_dir",
            "C:\\inbox\\test.md",
            "test.md",
            "清晨梦到一座漂浮在水面上的 [[蓝色灯塔]]",
            "同步目录",
        )
        .unwrap();
        assert!(second.0.is_none());
        assert_eq!(second.1.import_status, "skipped_duplicate");
    }

    #[test]
    fn reality_log_upsert_and_milestone_persistence() {
        let db = Database::open_in_memory().unwrap();
        let saved = upsert_reality_log(
            &db,
            RealityLogDto {
                log_date: "2026-12-05".into(),
                dream_recall_state: "none".into(),
                sleep_quality: Some(5),
                stress_level: None,
                physio_tags: vec!["放松".into()],
                notes: "睡得很好".into(),
            },
        )
        .unwrap();
        assert_eq!(saved.dream_recall_state, "none");
        assert_eq!(saved.sleep_quality, Some(5));

        let list = mark_milestone_celebrated(&db, 8).unwrap();
        assert_eq!(list, vec![8]);
        let list2 = mark_milestone_celebrated(&db, 8).unwrap();
        assert_eq!(list2, vec![8]);

        let state = load_vault_state(&db).unwrap();
        assert!(state.reality_logs.iter().any(|r| r.log_date == "2026-12-05"));
        assert_eq!(state.celebrated_milestones, vec![8]);
    }

    #[test]
    fn entity_merge_and_dream_relation_crud_work() {
        let db = Database::open_in_memory().unwrap();
        let before = load_vault_state(&db).unwrap();
        assert!(before.entities.len() >= 2);
        let src_id = before.entities[0].id.clone();
        let tgt_id = before.entities[1].id.clone();
        let src_name = before.entities[0].name.clone();

        let after_merge = merge_entities(&db, &src_id, &tgt_id).unwrap();
        assert!(!after_merge.entities.iter().any(|e| e.id == src_id));
        let merged_tgt = after_merge.entities.iter().find(|e| e.id == tgt_id).unwrap();
        assert!(merged_tgt.aliases.contains(&src_name));

        let rels = add_dream_relation(&db, "d1", "d2", "sequel").unwrap();
        assert!(rels
            .iter()
            .any(|r| r.source_dream_id == "d1" && r.target_dream_id == "d2" && r.relation_type == "sequel"));
        let rel_id = rels[0].id.clone();
        let rels_after_del = delete_dream_relation(&db, &rel_id).unwrap();
        assert!(!rels_after_del.iter().any(|r| r.id == rel_id));
    }

    #[test]
    fn upsert_dream_rejects_duplicate_non_empty_title_but_allows_empty_drafts() {
        let db = Database::open_in_memory().unwrap();
        let existing = load_vault_state(&db).unwrap().dreams[0].clone();
        assert!(!existing.title.trim().is_empty());

        let mut dup = existing.clone();
        dup.id = "d_dup_test".into();
        dup.title = format!("  {}  ", existing.title);
        let err = upsert_dream(&db, dup, false).unwrap_err();
        assert_eq!(err.into_payload().code, "ERR_VALIDATION");

        let mut empty1 = existing.clone();
        empty1.id = "d_empty_1".into();
        empty1.title = "".into();
        empty1.acts.clear();
        upsert_dream(&db, empty1, false).unwrap();

        let mut empty2 = existing.clone();
        empty2.id = "d_empty_2".into();
        empty2.title = "   ".into();
        empty2.acts.clear();
        upsert_dream(&db, empty2, false).unwrap();
    }
}
