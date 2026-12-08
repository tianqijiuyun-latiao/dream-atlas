use super::dreams::load_dream_by_id;
use super::{dream_type_label, load_all_entities, sensory_label};
use crate::core::desensitize::desensitize_with_diff;
use crate::core::graph_layout::compute_force_layout_light;
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::*;
use chrono::Utc;
use rusqlite::{params, Connection};
use std::collections::HashMap;

pub fn preview_desensitize(db: &Database, dream_id: &str) -> AppResult<DesensitizePreviewDto> {
    db.with_read_conn(|conn| {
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

fn load_light_graph_inputs(conn: &Connection) -> AppResult<(Vec<(String, Vec<String>)>, Vec<String>)> {
    let dream_ids: Vec<String> = {
        let mut stmt = conn.prepare_cached(
            "SELECT id FROM dreams ORDER BY era_order DESC, created_at DESC",
        )?;
        let rows = stmt
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows
    };

    let mut links_map: HashMap<String, Vec<String>> = HashMap::new();
    {
        let mut stmt = conn.prepare_cached(
            "SELECT dream_id, entity_id FROM dream_entity_links WHERE status = 'confirmed'",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        for (did, eid) in rows.flatten() {
            links_map.entry(did).or_default().push(eid);
        }
    }

    let dream_links = dream_ids
        .into_iter()
        .map(|did| {
            let eids = links_map.remove(&did).unwrap_or_default();
            (did, eids)
        })
        .collect();

    let entity_ids: Vec<String> = {
        let mut stmt =
            conn.prepare_cached("SELECT id FROM entities ORDER BY created_at ASC, name ASC")?;
        let rows = stmt
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows
    };

    Ok((dream_links, entity_ids))
}

pub fn get_atlas_layout(db: &Database) -> AppResult<Vec<AtlasNodePosDto>> {
    // 优先只读快路径：若全部节点坐标均已缓存，直接返回且不加写锁
    let cached_hit = db.with_read_conn(|conn| {
        let mut stmt =
            conn.prepare_cached("SELECT node_key, x, y, pinned FROM atlas_layout_cache")?;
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

        let mut d_stmt = conn.prepare_cached("SELECT id FROM dreams")?;
        let dream_ids: Vec<String> = d_stmt
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let mut e_stmt = conn.prepare_cached("SELECT id FROM entities")?;
        let entity_ids: Vec<String> = e_stmt
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let expected_count = dream_ids.len() + entity_ids.len();
        if existing_map.len() >= expected_count && expected_count > 0 {
            let all_present = dream_ids
                .iter()
                .all(|did| existing_map.contains_key(&format!("drm:{did}")))
                && entity_ids
                    .iter()
                    .all(|eid| existing_map.contains_key(&format!("ent:{eid}")));
            if all_present {
                return Ok(Some(existing_map.into_values().collect::<Vec<_>>()));
            }
        }
        Ok(None)
    })?;

    if let Some(hit) = cached_hit {
        return Ok(hit);
    }

    db.with_tx(|tx| {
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

        let (dream_links, entity_ids) = load_light_graph_inputs(tx)?;
        let computed = compute_force_layout_light(&dream_links, &entity_ids, &existing_map, false);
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

        let (dream_links, entity_ids) = load_light_graph_inputs(tx)?;
        let computed = compute_force_layout_light(&dream_links, &entity_ids, &existing_map, true);
        persist_atlas_positions_tx(tx, &computed)?;
        Ok(computed)
    })
}

