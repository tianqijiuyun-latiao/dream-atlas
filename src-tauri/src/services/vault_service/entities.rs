use super::dreams::{ensure_entity_in_tx, load_dream_by_id};
use super::{load_all_entities, load_vault_state};
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::*;
use chrono::Utc;
use rusqlite::{params, OptionalExtension};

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

