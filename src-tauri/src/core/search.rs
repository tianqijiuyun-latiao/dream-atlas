use jieba_rs::Jieba;
use rusqlite::{params, Connection, OptionalExtension};
use std::sync::OnceLock;

fn jieba() -> &'static Jieba {
    static JIEBA: OnceLock<Jieba> = OnceLock::new();
    JIEBA.get_or_init(Jieba::new)
}

pub fn warmup_jieba() {
    let _ = jieba();
}

pub fn tokenize_for_search(text: &str) -> String {
    if text.trim().is_empty() {
        return String::new();
    }
    let words = jieba().cut_for_search(text, true);
    let tokens: Vec<String> = words
        .into_iter()
        .map(|w| w.trim().to_lowercase())
        .filter(|w| !w.is_empty())
        .collect();
    tokens.join(" ")
}

pub fn upsert_dream_search_tokens(
    conn: &Connection,
    dream_id: &str,
    title: &str,
    raw_content: &str,
    fuzzy_era: &str,
    emotion_tags: &[String],
    reality_anchor: &str,
) -> rusqlite::Result<()> {
    let dream_rowid: Option<i64> = conn
        .query_row(
            "SELECT rowid FROM dreams WHERE id = ?1",
            params![dream_id],
            |r| r.get(0),
        )
        .optional()?;

    if let Some(rid) = dream_rowid {
        conn.execute(
            "DELETE FROM dreams_search_tokens WHERE rowid = ?1",
            params![rid],
        )?;
    } else {
        conn.execute(
            "DELETE FROM dreams_search_tokens WHERE dream_id = ?1",
            params![dream_id],
        )?;
    }

    let title_tokens = tokenize_for_search(title);
    let content_tokens = tokenize_for_search(raw_content);
    let meta_joined = format!(
        "{} {} {}",
        fuzzy_era,
        emotion_tags.join(" "),
        reality_anchor
    );
    let meta_tokens = tokenize_for_search(&meta_joined);
    if let Some(rid) = dream_rowid {
        conn.execute(
            "INSERT INTO dreams_search_tokens(rowid, dream_id, title_tokens, content_tokens, meta_tokens) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![rid, dream_id, title_tokens, content_tokens, meta_tokens],
        )?;
    } else {
        conn.execute(
            "INSERT INTO dreams_search_tokens(dream_id, title_tokens, content_tokens, meta_tokens) VALUES (?1, ?2, ?3, ?4)",
            params![dream_id, title_tokens, content_tokens, meta_tokens],
        )?;
    }
    Ok(())
}

pub fn delete_dream_search_tokens_by_rowid(
    conn: &Connection,
    dream_rowid: i64,
) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM dreams_search_tokens WHERE rowid = ?1",
        params![dream_rowid],
    )?;
    Ok(())
}

pub fn delete_dream_search_tokens(conn: &Connection, dream_id: &str) -> rusqlite::Result<()> {
    let dream_rowid: Option<i64> = conn
        .query_row(
            "SELECT rowid FROM dreams WHERE id = ?1",
            params![dream_id],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(rid) = dream_rowid {
        delete_dream_search_tokens_by_rowid(conn, rid)?;
    } else {
        conn.execute(
            "DELETE FROM dreams_search_tokens WHERE dream_id = ?1",
            params![dream_id],
        )?;
    }
    Ok(())
}

pub fn build_fts_query(raw_query: &str) -> Option<String> {
    let words = jieba().cut_for_search(raw_query.trim(), true);
    let mut terms: Vec<String> = Vec::new();
    for w in words {
        let cleaned: String = w
            .trim()
            .chars()
            .filter(|c| c.is_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(c))
            .collect();
        if !cleaned.is_empty() {
            terms.push(format!("\"{cleaned}\"*"));
        }
    }
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" "))
    }
}

/// 联合 jieba FTS5 检索与中文 1~2 字 INSTR 回退（多字词命中时自动短路免扫全表），返回匹配的 dream_id 排序列表。
pub fn search_dream_ids(conn: &Connection, raw_query: &str, limit: usize) -> rusqlite::Result<Vec<String>> {
    let q = raw_query.trim();
    if q.is_empty() {
        let mut stmt = conn.prepare_cached(
            "SELECT id FROM dreams ORDER BY era_order DESC, created_at DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64], |r| r.get::<_, String>(0))?;
        return rows.collect();
    }

    let mut ordered_ids: Vec<String> = Vec::new();

    if let Some(fts_q) = build_fts_query(q) {
        if let Ok(mut stmt) = conn.prepare_cached(
            "SELECT dream_id FROM dreams_search_tokens WHERE dreams_search_tokens MATCH ?1 ORDER BY bm25(dreams_search_tokens, 5.0, 2.0, 1.5) LIMIT ?2",
        ) {
            if let Ok(rows) = stmt.query_map(params![fts_q, limit as i64], |r| r.get::<_, String>(0)) {
                for id in rows.flatten() {
                    if !ordered_ids.contains(&id) {
                        ordered_ids.push(id);
                    }
                }
            }
        }
    }

    // FTS5 已有结果且查询长度 >= 2 字符时短路，避免无条件 5 列全表扫描
    if ordered_ids.len() >= limit || (q.chars().count() >= 2 && !ordered_ids.is_empty()) {
        return Ok(ordered_ids);
    }

    // 回退精确子串匹配（覆盖单字/未登录词、双链或标点内片段）
    let mut fb_stmt = conn.prepare_cached(
        "SELECT id FROM dreams
         WHERE instr(lower(title), lower(?1)) > 0
            OR instr(lower(raw_content), lower(?1)) > 0
            OR instr(lower(fuzzy_era), lower(?1)) > 0
            OR instr(lower(emotion_tags), lower(?1)) > 0
            OR instr(lower(reality_anchor), lower(?1)) > 0
         ORDER BY era_order DESC, created_at DESC
         LIMIT ?2",
    )?;
    let fb_rows = fb_stmt.query_map(params![q, limit as i64], |r| r.get::<_, String>(0))?;
    for id in fb_rows.flatten() {
        if !ordered_ids.contains(&id) {
            ordered_ids.push(id);
            if ordered_ids.len() >= limit {
                break;
            }
        }
    }

    Ok(ordered_ids)
}
