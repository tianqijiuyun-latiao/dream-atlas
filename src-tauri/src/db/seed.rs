use crate::core::search::upsert_dream_search_tokens;
use crate::error::AppResult;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::Value;

const DEMO_SEED_JSON: &str = include_str!("../../../src/data/demoSeedDreams.json");

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedDataset {
    series: Vec<SeedSeries>,
    desensitize_rules: Vec<SeedRule>,
    entities: Vec<SeedEntity>,
    dream_relations: Vec<SeedRelation>,
    dreams: Vec<SeedDream>,
    square_posts: Vec<SeedSquarePost>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedSeries {
    id: String,
    name: String,
    world_setting: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedRule {
    id: String,
    find_text: String,
    replace_text: String,
    is_regex: bool,
    priority: i64,
    enabled: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedEntity {
    id: String,
    entity_type: String,
    name: String,
    normalized_name: String,
    aliases: Vec<String>,
    is_real_world: bool,
    description: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedRelation {
    id: String,
    source_dream_id: String,
    target_dream_id: String,
    relation_type: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedAct {
    id: String,
    act_order: i64,
    title: String,
    transition_type: String,
    content: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedDream {
    id: String,
    title: String,
    raw_content: String,
    date_type: String,
    dream_date: Option<String>,
    fuzzy_era: String,
    era_order: i64,
    era_label: String,
    dream_type: String,
    lucidity_score: i64,
    sensory_intensities: Value,
    emotion_tags: Vec<String>,
    reality_anchor: String,
    status: String,
    source_label: String,
    series_id: Option<String>,
    is_public: bool,
    public_post_id: Option<String>,
    confirmed_entity_ids: Vec<String>,
    #[serde(default)]
    acts: Vec<SeedAct>,
    #[serde(default)]
    ai_chat: Vec<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedSquarePost {
    id: String,
    author: String,
    time_label: String,
    title: String,
    excerpt: String,
    tags: Vec<String>,
    sensory_keys: Vec<String>,
    motifs: Vec<String>,
    lucidity: i64,
    likes: i64,
    comments: Vec<Value>,
}

pub fn seed_initial_data_if_empty(conn: &Connection) -> AppResult<()> {
    let initialized: Option<String> = conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = 'initialized'",
            [],
            |r| r.get(0),
        )
        .optional()?;

    let dream_count: i64 = conn.query_row("SELECT COUNT(*) FROM dreams", [], |r| r.get(0))?;
    if initialized.is_some() || dream_count > 0 {
        return Ok(());
    }

    insert_demo_records(conn)?;

    let now = "2026-12-03T08:00:00.000Z";
    for (k, v) in [
        ("theme", "starlight"),
        ("ai_mode", "offline"),
        ("hero_collapsed", "false"),
        ("celebration_enabled", "true"),
        ("cloud_base_url", "https://api.openai.com/v1"),
        ("cloud_model", "gpt-4o-mini"),
        ("local_ollama_url", "http://127.0.0.1:11434"),
        ("local_model", "qwen2.5:7b"),
        ("local_embed_model", "nomic-embed-text"),
        ("initialized", "1"),
    ] {
        conn.execute(
            "INSERT OR IGNORE INTO app_settings(key, value, updated_at) VALUES (?1, ?2, ?3)",
            params![k, v, now],
        )?;
    }

    Ok(())
}

pub fn reset_to_demo_data(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "DELETE FROM dream_entity_links;
         DELETE FROM dream_acts;
         DELETE FROM dream_relations;
         DELETE FROM ai_artifacts;
         DELETE FROM dreams_search_tokens;
         DELETE FROM dreams;
         DELETE FROM entities;
         DELETE FROM dream_series;
         DELETE FROM desensitize_rules;
         DELETE FROM square_posts;
         DELETE FROM atlas_layout_cache;
         DELETE FROM sync_inbox_logs;
         DELETE FROM reality_logs;
         DELETE FROM streak_milestones;",
    )?;

    let now = "2026-12-03T08:00:00.000Z";
    for (k, v) in [
        ("theme", "starlight"),
        ("ai_mode", "offline"),
        ("hero_collapsed", "false"),
        ("celebration_enabled", "true"),
        ("initialized", "1"),
    ] {
        conn.execute(
            "INSERT INTO app_settings(key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![k, v, now],
        )?;
    }

    insert_demo_records(conn)
}

fn insert_demo_records(conn: &Connection) -> AppResult<()> {
    let now = "2026-12-03T08:00:00.000Z";
    let seed: SeedDataset = serde_json::from_str(DEMO_SEED_JSON)?;

    // 1. 连续梦剧集
    for s in &seed.series {
        conn.execute(
            "INSERT INTO dream_series(id, name, world_setting, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![s.id, s.name, s.world_setting, now, now],
        )?;
    }

    // 2. 脱敏规则
    for r in &seed.desensitize_rules {
        conn.execute(
            "INSERT INTO desensitize_rules(id, find_text, replace_text, is_regex, priority, enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                r.id,
                r.find_text,
                r.replace_text,
                if r.is_regex { 1 } else { 0 },
                r.priority,
                if r.enabled { 1 } else { 0 },
                now,
                now
            ],
        )?;
    }

    // 3. 世界观实体
    for e in &seed.entities {
        let aliases_json = serde_json::to_string(&e.aliases)?;
        conn.execute(
            "INSERT INTO entities(id, entity_type, name, normalized_name, aliases, is_real_world, description, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                e.id,
                e.entity_type,
                e.name,
                e.normalized_name,
                aliases_json,
                if e.is_real_world { 1 } else { 0 },
                e.description,
                now,
                now
            ],
        )?;
    }

    // 4. 梦境主记录 + 双链 + 分幕 + AI 对话 + FTS 索引
    for d in &seed.dreams {
        let sensory_json = serde_json::to_string(&d.sensory_intensities)?;
        let emotions_json = serde_json::to_string(&d.emotion_tags)?;
        conn.execute(
            "INSERT INTO dreams (
                id, title, raw_content, date_type, dream_date, fuzzy_era, era_order, era_label,
                dream_type, lucidity_score, sensory_intensities, emotion_tags, reality_anchor,
                status, source_label, audio_path, series_id, is_public, public_post_id,
                published_at, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, NULL, ?16, ?17, ?18, NULL, ?19, ?20)",
            params![
                d.id,
                d.title,
                d.raw_content,
                d.date_type,
                d.dream_date,
                d.fuzzy_era,
                d.era_order,
                d.era_label,
                d.dream_type,
                d.lucidity_score,
                sensory_json,
                emotions_json,
                d.reality_anchor,
                d.status,
                d.source_label,
                d.series_id,
                if d.is_public { 1 } else { 0 },
                d.public_post_id,
                now,
                now
            ],
        )?;

        for eid in &d.confirmed_entity_ids {
            conn.execute(
                "INSERT INTO dream_entity_links(dream_id, entity_id, role_context, source, status, link_origin, confidence, mention_count, created_at, updated_at)
                 VALUES (?1, ?2, '', 'manual', 'confirmed', 'inline', NULL, 1, ?3, ?4)",
                params![d.id, eid, now, now],
            )?;
        }

        for act in &d.acts {
            conn.execute(
                "INSERT INTO dream_acts(id, dream_id, act_order, title, transition_type, content, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    act.id,
                    d.id,
                    act.act_order,
                    act.title,
                    act.transition_type,
                    act.content,
                    now,
                    now
                ],
            )?;
        }

        if !d.ai_chat.is_empty() {
            let chat_json = serde_json::to_string(&d.ai_chat)?;
            conn.execute(
                "INSERT INTO ai_artifacts(id, dream_id, series_id, artifact_type, perspective, title, content_or_path, model_name, ai_mode, created_at, updated_at)
                 VALUES (?1, ?2, NULL, 'qa_interpret', 'psychology', '初始追问解梦', ?3, 'local_rule_engine', 'offline', ?4, ?5)",
                params![format!("art_{}_chat", d.id), d.id, chat_json, now, now],
            )?;
        }

        upsert_dream_search_tokens(
            conn,
            &d.id,
            &d.title,
            &d.raw_content,
            &d.fuzzy_era,
            &d.emotion_tags,
            &d.reality_anchor,
        )?;
    }

    // 5. 跨梦境手动关联
    for rel in &seed.dream_relations {
        conn.execute(
            "INSERT INTO dream_relations(id, source_dream_id, target_dream_id, relation_type, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                rel.id,
                rel.source_dream_id,
                rel.target_dream_id,
                rel.relation_type,
                now
            ],
        )?;
    }

    // 6. 梦友广场演示帖
    for p in &seed.square_posts {
        let tags_json = serde_json::to_string(&p.tags)?;
        let skeys_json = serde_json::to_string(&p.sensory_keys)?;
        let motifs_json = serde_json::to_string(&p.motifs)?;
        let comments_json = serde_json::to_string(&p.comments)?;
        conn.execute(
            "INSERT INTO square_posts(id, author, time_label, title, excerpt, tags, sensory_keys, motifs, lucidity, likes, comments, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                p.id,
                p.author,
                p.time_label,
                p.title,
                p.excerpt,
                tags_json,
                skeys_json,
                motifs_json,
                p.lucidity,
                p.likes,
                comments_json,
                now
            ],
        )?;
    }

    // 7. 最近 7 天星轨观测与极简睡眠示范数据（截至昨天，今日打卡即触发第 8 天星环里程碑）
    let today = chrono::Local::now().date_naive();
    let sample_days: [(u64, &str, u8, &[&str], &str); 7] = [
        (7, "dreamed", 4, &["放松"], "早睡，隐约记得旧车站的轮廓"),
        (6, "none", 5, &["运动放松"], "一觉到天亮，清晨精神很好"),
        (5, "vague", 3, &["熬夜"], "睡前看了会儿工作消息，片段有点散"),
        (4, "dreamed", 4, &[], "清晨醒来触感很清晰"),
        (3, "none", 4, &["午睡"], "无梦安眠"),
        (2, "dreamed", 5, &["放松"], "连续梦续上了！"),
        (1, "vague", 3, &["微醺/咖啡"], "昨晚喝了茶，浅睡但记下了一点片段"),
    ];
    for (offset, recall_state, sleep_q, tags, notes) in sample_days {
        if let Some(d) = today.checked_sub_days(chrono::Days::new(offset)) {
            let date_str = d.format("%Y-%m-%d").to_string();
            let tags_vec: Vec<String> = tags.iter().map(|s| (*s).to_string()).collect();
            let tags_json = serde_json::to_string(&tags_vec)?;
            conn.execute(
                "INSERT OR IGNORE INTO reality_logs(log_date, sleep_quality, stress_level, physio_tags, notes, dream_recall_state, created_at, updated_at)
                 VALUES (?1, ?2, NULL, ?3, ?4, ?5, ?6, ?7)",
                params![date_str, sleep_q as i64, tags_json, notes, recall_state, now, now],
            )?;
        }
    }

    Ok(())
}
