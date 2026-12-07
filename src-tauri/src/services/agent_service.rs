use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    AgentActionSuggestionDto, AgentMessageDto, AgentReplyDto, AgentSendInput, AgentSessionDto,
    AgentSkillDto, AgentSkillSaveInput, AgentToolTraceDto, AiCandidateDto, DreamRecordDto,
};
use crate::services::{ai_adapter, vault_service};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::Duration;

pub fn builtin_skills_catalog() -> Vec<AgentSkillDto> {
    let now = Utc::now().to_rfc3339();
    vec![
        AgentSkillDto {
            id: "detective".into(),
            slug: "detective".into(),
            name: "跨梦侦探".into(),
            icon: "🔍".into(),
            description: "串联历史梦库、重复地标与连续剧集线索".into(),
            system_prompt: "你正在执行【跨梦侦探】分析框架：\n\
                1. 如果上下文里有多场相关梦境或连续剧集线索，敏锐地对比反复出现的场景地标、人物映射、情绪转折和感官共振。\n\
                2. 如果当前只聚焦于单场梦境，就集中把这一场梦的结构层次、伏笔与核心冲突讲透，不要强拉无关旧梦凑数。\n\
                3. 善于用清晰的条目指出隐藏呼应与细节对比。".into(),
            starters: vec![
                "帮我对比最近几次梦里反复出现的场景或意象有什么共同点？".into(),
                "分析我「高清醒度」梦境通常发生在哪些现实背景或情绪之后？".into(),
                "帮我找出和最近这场梦风格最接近的历史旧梦。".into(),
            ],
            include_series: true,
            include_sleep: false,
            allow_actions: true,
            allow_entities: false,
            is_builtin: true,
            is_customized: false,
            sort_order: 10,
            created_at: now.clone(),
            updated_at: now.clone(),
        },
        AgentSkillDto {
            id: "folklore".into(),
            slug: "folklore".into(),
            name: "周公解梦".into(),
            icon: "🏮".into(),
            description: "结合传统《周公解梦》与东方民俗意象，通俗拆解梦兆、情绪转折与生活启发".into(),
            system_prompt: "你正在执行【周公解梦 / 民俗意象】分析框架（参考传统解梦典籍脉络）：\n\
                1. 总体梦意：先用一两句平实生动的话，概括这场梦的整体兆头与情绪基调（例如先抑后扬、困中见转机、虚惊一场等）。\n\
                2. 核心意象逐条拆解：紧扣梦里的核心物象、场所、动作与结局转折，结合传统周公/民俗寓意，讲清楚每个细节象征什么现实心境或近期趋势。\n\
                3. 逢凶化吉与情绪反差：特别留意“原本该害怕却没害怕”“险境里忽然出现助力或出路”这种反差，往往是主吉或心态破局的关键。\n\
                4. 生活启发：最后给出贴近日常、温和通俗的小建议，不要神神叨叨，也不要堆砌生硬免责声明。".into(),
            starters: vec![
                "帮我从周公解梦与民俗象征的角度，通俗解析这场梦的寓意。".into(),
                "梦里的关键转折在传统解梦里通常象征什么心情或转机？".into(),
            ],
            include_series: false,
            include_sleep: false,
            allow_actions: false,
            allow_entities: false,
            is_builtin: true,
            is_customized: false,
            sort_order: 20,
            created_at: now.clone(),
            updated_at: now.clone(),
        },
        AgentSkillDto {
            id: "jungian".into(),
            slug: "jungian".into(),
            name: "荣格心理".into(),
            icon: "🧠".into(),
            description: "借用荣格分析心理学（阴影、人格面具、原型、补偿机制）探索潜意识对话".into(),
            system_prompt: "你正在执行【荣格分析心理学】深度探索框架：\n\
                1. 补偿视角：把梦看作无意识对意识状态的自然补充与平衡，看看梦里补上了梦者白天忽略或压抑的哪种能量。\n\
                2. 原型与意象：敏锐辨识人格面具（Persona）、阴影（Shadow）、阿尼玛/阿尼姆斯（Anima/Animus）、智慧老人或过渡空间（门槛、迷宫、水域）等象征，但一定要用通俗人话解释概念，绝不炫技堆砌术语。\n\
                3. 内在冲突与整合：从梦者主观视角看，梦里的陌生人、追赶者或建筑结构往往代表内在自我的某一部分，帮梦者看见整合与成长的方向。\n\
                4. 不做病理诊断，语气温暖、有深度且尊重梦者的第一手感受。".into(),
            starters: vec![
                "用荣格心理学“阴影与补偿”的视角，帮我看看这场梦在表达什么内在渴望？".into(),
                "梦里那个既陌生又熟悉的场景或人物，可能投射了我性格里的哪一面？".into(),
            ],
            include_series: false,
            include_sleep: false,
            allow_actions: false,
            allow_entities: false,
            is_builtin: true,
            is_customized: false,
            sort_order: 30,
            created_at: now.clone(),
            updated_at: now.clone(),
        },
        AgentSkillDto {
            id: "inquiry".into(),
            slug: "inquiry".into(),
            name: "温和追问".into(),
            icon: "🌱".into(),
            description: "轻声提问引导回忆细节与现实情绪锚点，不贴标签".into(),
            system_prompt: "你正在执行【温和追问】倾听模式：\n\
                1. 先真诚共情并接住梦里的感官质感与醒来时的情绪余韵，不急着下定义。\n\
                2. 顺着梦里模糊、跳跃或让人在意的细节，提出 2~3 个自然、温柔、开放式的小问题，帮用户唤醒更多记忆碎片或发现它与近期生活心情的联系。\n\
                3. 全程不贴标签、不说教。".into(),
            starters: vec![
                "我刚醒来只记得几个零碎画面，帮我温和地追问回忆细节。".into(),
                "这场梦醒来后心里有点酸胀感，想理清它和这几天的生活有什么连接。".into(),
            ],
            include_series: false,
            include_sleep: false,
            allow_actions: false,
            allow_entities: false,
            is_builtin: true,
            is_customized: false,
            sort_order: 40,
            created_at: now.clone(),
            updated_at: now.clone(),
        },
        AgentSkillDto {
            id: "worldbuilder".into(),
            slug: "worldbuilder".into(),
            name: "世界观编剧".into(),
            icon: "🎬".into(),
            description: "提炼潜意识地理法则、Story Bible 设定集与剧情连续性推演".into(),
            system_prompt: "你正在执行【世界观编剧 / Story Bible】创作框架：\n\
                1. 从梦境中提炼空间法则、地标建筑、阵营秩序与核心视觉氛围，整理成有画面感和文学质感的世界观设定集（Story Bible）。\n\
                2. 如有关联连续剧集，重点检查跨梦境设定的一致性与因果线索，指出隐藏伏笔。\n\
                3. 可顺势提供 2~3 条「如果当时没醒来」的戏剧化后续剧情推演分支。".into(),
            starters: vec![
                "基于我梦库里的连续剧集，帮我整理一份《潜意识城市地理与设定集》草案。".into(),
                "如果把最近的梦拍成一部微电影，它的核心隐喻和下一幕会怎么发展？".into(),
            ],
            include_series: true,
            include_sleep: false,
            allow_actions: true,
            allow_entities: false,
            is_builtin: true,
            is_customized: false,
            sort_order: 50,
            created_at: now.clone(),
            updated_at: now.clone(),
        },
        AgentSkillDto {
            id: "archivist".into(),
            slug: "archivist".into(),
            name: "档案整理官".into(),
            icon: "🗂️".into(),
            description: "梳理人物/地点/意象双链、分段结构与睡眠节律复盘".into(),
            system_prompt: "你正在执行【档案整理官】结构梳理框架：\n\
                1. 为梦境提炼凝练有记忆点的标题，拆解清晰的起承转合分幕结构。\n\
                2. 结合近 7 天睡眠观测节律（若有），给出简明客观的状态复盘。\n\
                3. 挑选最值得沉淀进个人星云图谱的人物、地点、核心意象实体，并建议合适标签或剧集归类。".into(),
            starters: vec![
                "结合我近 7 天的睡眠体感和梦境记录，帮我做一次简短复盘。".into(),
                "列出我当前梦库里最值得归并或补充到世界观图谱的实体线索。".into(),
            ],
            include_series: true,
            include_sleep: true,
            allow_actions: true,
            allow_entities: true,
            is_builtin: true,
            is_customized: false,
            sort_order: 60,
            created_at: now.clone(),
            updated_at: now,
        },
    ]
}

fn ensure_builtin_skills_conn(conn: &rusqlite::Connection) -> AppResult<()> {
    for sk in builtin_skills_catalog() {
        let starters_json = serde_json::to_string(&sk.starters)?;
        conn.execute(
            "INSERT OR IGNORE INTO agent_skills(
                id, slug, name, icon, description, system_prompt, starters_json,
                include_series, include_sleep, allow_actions, allow_entities,
                is_builtin, is_customized, sort_order, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 1, 0, ?12, ?13, ?14)",
            params![
                sk.id,
                sk.slug,
                sk.name,
                sk.icon,
                sk.description,
                sk.system_prompt,
                starters_json,
                if sk.include_series { 1 } else { 0 },
                if sk.include_sleep { 1 } else { 0 },
                if sk.allow_actions { 1 } else { 0 },
                if sk.allow_entities { 1 } else { 0 },
                sk.sort_order,
                sk.created_at,
                sk.updated_at,
            ],
        )?;
    }
    Ok(())
}

fn map_skill_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<AgentSkillDto> {
    let starters_raw: String = r.get(6)?;
    Ok(AgentSkillDto {
        id: r.get(0)?,
        slug: r.get(1)?,
        name: r.get(2)?,
        icon: r.get(3)?,
        description: r.get(4)?,
        system_prompt: r.get(5)?,
        starters: serde_json::from_str(&starters_raw).unwrap_or_default(),
        include_series: r.get::<_, i64>(7)? != 0,
        include_sleep: r.get::<_, i64>(8)? != 0,
        allow_actions: r.get::<_, i64>(9)? != 0,
        allow_entities: r.get::<_, i64>(10)? != 0,
        is_builtin: r.get::<_, i64>(11)? != 0,
        is_customized: r.get::<_, i64>(12)? != 0,
        sort_order: r.get(13)?,
        created_at: r.get(14)?,
        updated_at: r.get(15)?,
    })
}

pub fn list_skills(db: &Database) -> AppResult<Vec<AgentSkillDto>> {
    db.with_conn(|conn| {
        ensure_builtin_skills_conn(conn)?;
        let mut stmt = conn.prepare(
            "SELECT id, slug, name, icon, description, system_prompt, starters_json,
                    include_series, include_sleep, allow_actions, allow_entities,
                    is_builtin, is_customized, sort_order, created_at, updated_at
             FROM agent_skills
             ORDER BY sort_order ASC, created_at ASC",
        )?;
        let rows = stmt
            .query_map([], map_skill_row)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    })
}

pub fn resolve_skill(db: &Database, id_or_slug: &str) -> AppResult<AgentSkillDto> {
    let skills = list_skills(db)?;
    let needle = id_or_slug.trim();
    if let Some(found) = skills.iter().find(|s| s.id == needle || s.slug == needle) {
        return Ok(found.clone());
    }
    Ok(skills
        .into_iter()
        .next()
        .unwrap_or_else(|| builtin_skills_catalog().remove(0)))
}

fn sanitize_slug(raw: &str, fallback_id: &str) -> String {
    let cleaned: String = raw
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' {
                c
            } else if c == '_' || c.is_whitespace() {
                '-'
            } else {
                '\0'
            }
        })
        .filter(|&c| c != '\0')
        .collect();
    let trimmed = cleaned.trim_matches('-').to_string();
    if trimmed.is_empty() {
        fallback_id.to_string()
    } else {
        trimmed.chars().take(48).collect()
    }
}

pub fn upsert_skill(db: &Database, input: AgentSkillSaveInput) -> AppResult<AgentSkillDto> {
    let name = input.name.trim().to_string();
    let prompt = input.system_prompt.trim().to_string();
    if name.is_empty() {
        return Err(AppError::Validation("技能名称不能为空".into()));
    }
    if prompt.is_empty() {
        return Err(AppError::Validation("技能指令正文不能为空".into()));
    }
    let icon = {
        let trimmed = input.icon.trim();
        if trimmed.is_empty() {
            "🧩".to_string()
        } else {
            trimmed.to_string()
        }
    };
    let description = input.description.trim().to_string();
    let starters: Vec<String> = input
        .starters
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .take(6)
        .collect();
    let starters_json = serde_json::to_string(&starters)?;
    let now = Utc::now().to_rfc3339();

    db.with_tx(|tx| {
        ensure_builtin_skills_conn(tx)?;
        let requested_id = input
            .id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        if let Some(id) = requested_id {
            let existing: Option<(bool, String, i64, String)> = tx
                .query_row(
                    "SELECT is_builtin, slug, sort_order, created_at FROM agent_skills WHERE id = ?1",
                    params![id],
                    |r| Ok((r.get::<_, i64>(0)? != 0, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .optional()?;

            if let Some((is_builtin, old_slug, sort_order, created_at)) = existing {
                let is_customized = if is_builtin { 1 } else { 0 };
                tx.execute(
                    "UPDATE agent_skills SET
                        name = ?1, icon = ?2, description = ?3, system_prompt = ?4,
                        starters_json = ?5, include_series = ?6, include_sleep = ?7,
                        allow_actions = ?8, allow_entities = ?9, is_customized = ?10,
                        updated_at = ?11
                     WHERE id = ?12",
                    params![
                        name,
                        icon,
                        description,
                        prompt,
                        starters_json,
                        if input.include_series { 1 } else { 0 },
                        if input.include_sleep { 1 } else { 0 },
                        if input.allow_actions { 1 } else { 0 },
                        if input.allow_entities { 1 } else { 0 },
                        is_customized,
                        now,
                        id,
                    ],
                )?;
                return Ok(AgentSkillDto {
                    id,
                    slug: old_slug,
                    name,
                    icon,
                    description,
                    system_prompt: prompt,
                    starters,
                    include_series: input.include_series,
                    include_sleep: input.include_sleep,
                    allow_actions: input.allow_actions,
                    allow_entities: input.allow_entities,
                    is_builtin,
                    is_customized: is_builtin,
                    sort_order,
                    created_at,
                    updated_at: now,
                });
            }
        }

        let new_id = format!("sk_{}", &uuid::Uuid::new_v4().simple().to_string()[..12]);
        let base_slug = sanitize_slug(
            input.slug.as_deref().unwrap_or(&name),
            &new_id,
        );
        let slug_taken: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM agent_skills WHERE slug = ?1)",
                params![base_slug],
                |r| r.get::<_, i64>(0).map(|v| v != 0),
            )
            .unwrap_or(false);
        let final_slug = if slug_taken {
            format!("{}-{}", base_slug, &new_id[3..8])
        } else {
            base_slug
        };

        let next_order: i64 = tx
            .query_row(
                "SELECT COALESCE(MAX(sort_order), 100) + 10 FROM agent_skills",
                [],
                |r| r.get(0),
            )
            .unwrap_or(110);

        tx.execute(
            "INSERT INTO agent_skills(
                id, slug, name, icon, description, system_prompt, starters_json,
                include_series, include_sleep, allow_actions, allow_entities,
                is_builtin, is_customized, sort_order, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0, 0, ?12, ?13, ?14)",
            params![
                new_id,
                final_slug,
                name,
                icon,
                description,
                prompt,
                starters_json,
                if input.include_series { 1 } else { 0 },
                if input.include_sleep { 1 } else { 0 },
                if input.allow_actions { 1 } else { 0 },
                if input.allow_entities { 1 } else { 0 },
                next_order,
                now,
                now,
            ],
        )?;

        Ok(AgentSkillDto {
            id: new_id,
            slug: final_slug,
            name,
            icon,
            description,
            system_prompt: prompt,
            starters,
            include_series: input.include_series,
            include_sleep: input.include_sleep,
            allow_actions: input.allow_actions,
            allow_entities: input.allow_entities,
            is_builtin: false,
            is_customized: false,
            sort_order: next_order,
            created_at: now.clone(),
            updated_at: now,
        })
    })
}

pub fn reset_builtin_skill(db: &Database, skill_id: &str) -> AppResult<AgentSkillDto> {
    let default_skill = builtin_skills_catalog()
        .into_iter()
        .find(|s| s.id == skill_id || s.slug == skill_id)
        .ok_or_else(|| AppError::Validation("仅内置技能支持恢复默认设定".into()))?;
    let starters_json = serde_json::to_string(&default_skill.starters)?;
    let now = Utc::now().to_rfc3339();
    db.with_tx(|tx| {
        ensure_builtin_skills_conn(tx)?;
        tx.execute(
            "UPDATE agent_skills SET
                name = ?1, icon = ?2, description = ?3, system_prompt = ?4,
                starters_json = ?5, include_series = ?6, include_sleep = ?7,
                allow_actions = ?8, allow_entities = ?9, is_customized = 0,
                updated_at = ?10
             WHERE id = ?11",
            params![
                default_skill.name,
                default_skill.icon,
                default_skill.description,
                default_skill.system_prompt,
                starters_json,
                if default_skill.include_series { 1 } else { 0 },
                if default_skill.include_sleep { 1 } else { 0 },
                if default_skill.allow_actions { 1 } else { 0 },
                if default_skill.allow_entities { 1 } else { 0 },
                now,
                default_skill.id,
            ],
        )?;
        Ok(())
    })?;
    resolve_skill(db, &default_skill.id)
}

pub fn delete_skill(db: &Database, skill_id: &str) -> AppResult<()> {
    db.with_tx(|tx| {
        ensure_builtin_skills_conn(tx)?;
        let is_builtin: Option<bool> = tx
            .query_row(
                "SELECT is_builtin FROM agent_skills WHERE id = ?1",
                params![skill_id],
                |r| r.get::<_, i64>(0).map(|v| v != 0),
            )
            .optional()?;
        match is_builtin {
            None => return Err(AppError::Validation("未找到目标技能".into())),
            Some(true) => {
                return Err(AppError::Validation(
                    "内置技能不可删除，可编辑或恢复默认".into(),
                ))
            }
            Some(false) => {
                tx.execute(
                    "DELETE FROM agent_skills WHERE id = ?1 AND is_builtin = 0",
                    params![skill_id],
                )?;
            }
        }
        Ok(())
    })
}

pub fn list_sessions(db: &Database) -> AppResult<Vec<AgentSessionDto>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, title, skill_mode, linked_dream_id, created_at, updated_at
             FROM agent_sessions
             ORDER BY updated_at DESC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(AgentSessionDto {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    skill_mode: r.get(2)?,
                    linked_dream_id: r.get(3)?,
                    created_at: r.get(4)?,
                    updated_at: r.get(5)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    })
}

pub fn create_session(
    db: &Database,
    title: Option<String>,
    skill_mode: Option<String>,
    linked_dream_id: Option<String>,
) -> AppResult<AgentSessionDto> {
    let now = Utc::now().to_rfc3339();
    let mode = match skill_mode.as_deref() {
        Some(raw) if !raw.trim().is_empty() => resolve_skill(db, raw)?.id,
        _ => "detective".to_string(),
    };
    let session = AgentSessionDto {
        id: format!("ags_{}", uuid::Uuid::new_v4().simple()),
        title: title
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "新的星梦探索".to_string()),
        skill_mode: mode,
        linked_dream_id,
        created_at: now.clone(),
        updated_at: now,
    };

    db.with_tx(|tx| {
        tx.execute(
            "INSERT INTO agent_sessions(id, title, skill_mode, linked_dream_id, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                session.id,
                session.title,
                session.skill_mode,
                session.linked_dream_id,
                session.created_at,
                session.updated_at
            ],
        )?;
        Ok(())
    })?;

    Ok(session)
}

pub fn delete_session(db: &Database, session_id: &str) -> AppResult<()> {
    db.with_tx(|tx| {
        tx.execute(
            "DELETE FROM agent_sessions WHERE id = ?1",
            params![session_id],
        )?;
        Ok(())
    })
}

pub fn get_session_messages(db: &Database, session_id: &str) -> AppResult<Vec<AgentMessageDto>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, session_id, role, content, skill_mode, provider_name, model_name,
                    tool_trace, cited_dream_ids, suggested_entities, suggested_actions, created_at
             FROM agent_messages
             WHERE session_id = ?1
             ORDER BY created_at ASC",
        )?;
        let rows = stmt
            .query_map(params![session_id], |r| {
                let trace_raw: String = r.get(7)?;
                let cited_raw: String = r.get(8)?;
                let sugg_raw: String = r.get(9)?;
                let act_raw: String = r.get(10)?;
                Ok(AgentMessageDto {
                    id: r.get(0)?,
                    session_id: r.get(1)?,
                    role: r.get(2)?,
                    content: r.get(3)?,
                    skill_mode: r.get(4)?,
                    provider_name: r.get(5)?,
                    model_name: r.get(6)?,
                    tool_trace: serde_json::from_str(&trace_raw).unwrap_or_default(),
                    cited_dream_ids: serde_json::from_str(&cited_raw).unwrap_or_default(),
                    suggested_entities: serde_json::from_str(&sugg_raw).unwrap_or_default(),
                    suggested_actions: serde_json::from_str(&act_raw).unwrap_or_default(),
                    created_at: r.get(11)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    })
}

struct LocalArchiveContext {
    prompt_context: String,
    tool_trace: Vec<AgentToolTraceDto>,
    cited_dream_ids: Vec<String>,
}

fn resolve_focused_dream_ids(input: &AgentSendInput) -> Vec<String> {
    let mut ids = Vec::new();
    let mut seen = HashSet::new();
    if let Some(list) = &input.linked_dream_ids {
        for id in list {
            let trimmed = id.trim();
            if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
                ids.push(trimmed.to_string());
            }
        }
    }
    if let Some(single) = &input.linked_dream_id {
        let trimmed = single.trim();
        if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
            ids.push(trimmed.to_string());
        }
    }
    ids
}

fn dream_has_body(d: &DreamRecordDto) -> bool {
    !d.raw_content.trim().is_empty()
}

fn wants_sleep_context(query: &str, skill: &AgentSkillDto) -> bool {
    if skill.include_sleep {
        return true;
    }
    let sleep_keywords = [
        "睡眠", "作息", "失眠", "睡", "熬夜", "醒来", "节律", "现实", "状态", "压力", "最近", "打卡",
    ];
    sleep_keywords.iter().any(|kw| query.contains(kw))
}

fn format_dream_entry(
    d: &DreamRecordDto,
    ent_map: &HashMap<String, String>,
    excerpt_chars: usize,
) -> String {
    let title = if d.title.trim().is_empty() {
        "未命名梦境".to_string()
    } else {
        d.title.clone()
    };
    let date_str = if d.date_type == "exact" {
        d.dream_date.as_deref().unwrap_or("")
    } else {
        &d.fuzzy_era
    };
    let linked_names: Vec<String> = d
        .confirmed_entity_ids
        .iter()
        .filter_map(|id| ent_map.get(id).cloned())
        .collect();
    let body_trimmed = d.raw_content.trim();
    let body_text = if body_trimmed.is_empty() {
        "（暂无正文内容，仅记录标题）".to_string()
    } else {
        let excerpt: String = body_trimmed.chars().take(excerpt_chars).collect();
        if body_trimmed.chars().count() > excerpt_chars {
            format!("{excerpt}…")
        } else {
            excerpt
        }
    };
    format!(
        "- [梦境ID: {}] 《{}》 ({}, 清醒度 {}/5, 类型: {})\n  关联实体: {}\n  梦境内容: {}\n",
        d.id,
        title,
        if date_str.is_empty() { "未标日期" } else { date_str },
        d.lucidity_score,
        d.dream_type,
        if linked_names.is_empty() {
            "无".to_string()
        } else {
            linked_names.join("、")
        },
        body_text
    )
}

fn build_local_archive_context(
    db: &Database,
    query: &str,
    skill: &AgentSkillDto,
    focused_dream_ids: &[String],
) -> AppResult<LocalArchiveContext> {
    let vault = vault_service::load_vault_state(db)?;
    let has_focused = !focused_dream_ids.is_empty();

    let mut picked_dreams: Vec<DreamRecordDto> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut search_elapsed_ms = 0u64;

    if has_focused {
        // 用户显式勾选了 1~N 场聚焦梦境：严格只使用这些梦境，绝不自动塞入无关草稿或其它剧集
        for fid in focused_dream_ids {
            if let Some(d) = vault.dreams.iter().find(|d| &d.id == fid) {
                if seen_ids.insert(d.id.clone()) {
                    picked_dreams.push(d.clone());
                }
            }
        }
    } else {
        // 全库智能检索模式：过滤掉空白正文草稿（除非全库没有任何正文梦境）
        let search_res = vault_service::search_vault(db, query)?;
        search_elapsed_ms = search_res.elapsed_ms;
        let has_any_non_empty = vault.dreams.iter().any(dream_has_body);

        for d in search_res.dreams.into_iter().take(6) {
            if (!has_any_non_empty || dream_has_body(&d)) && seen_ids.insert(d.id.clone()) {
                picked_dreams.push(d);
                if picked_dreams.len() >= 4 {
                    break;
                }
            }
        }

        if picked_dreams.len() < 3 {
            for d in &vault.dreams {
                if (!has_any_non_empty || dream_has_body(d)) && seen_ids.insert(d.id.clone()) {
                    picked_dreams.push(d.clone());
                    if picked_dreams.len() >= 4 {
                        break;
                    }
                }
            }
        }
    }

    let ent_map: HashMap<String, String> = vault
        .entities
        .iter()
        .map(|e| (e.id.clone(), format!("{}({})", e.name, e.entity_type)))
        .collect();

    let excerpt_limit = if has_focused { 1400 } else { 420 };
    let mut dream_block = String::new();
    for d in &picked_dreams {
        dream_block.push_str(&format_dream_entry(d, &ent_map, excerpt_limit));
    }

    // 在聚焦模式下仅载入与所选梦境或问题直接相关的实体和连续剧集，避免“海底车站系列”串台
    let picked_series_ids: HashSet<&str> = picked_dreams
        .iter()
        .filter_map(|d| d.series_id.as_deref())
        .filter(|sid| !sid.trim().is_empty())
        .collect();
    let picked_entity_ids: HashSet<&str> = picked_dreams
        .iter()
        .flat_map(|d| d.confirmed_entity_ids.iter().map(|s| s.as_str()))
        .collect();

    let entity_names: Vec<String> = if has_focused {
        vault
            .entities
            .iter()
            .filter(|e| {
                picked_entity_ids.contains(e.id.as_str())
                    || query.contains(&e.name)
                    || picked_dreams.iter().any(|d| d.raw_content.contains(&e.name))
            })
            .take(18)
            .map(|e| format!("{}[{}]", e.name, e.entity_type))
            .collect()
    } else {
        vault
            .entities
            .iter()
            .take(18)
            .map(|e| format!("{}[{}]", e.name, e.entity_type))
            .collect()
    };

    let series_names: Vec<String> = if skill.include_series {
        vault
            .series
            .iter()
            .filter(|s| {
                picked_series_ids.contains(s.id.as_str())
                    || (!has_focused
                        && (skill.id == "worldbuilder"
                            || skill.id == "detective"
                            || query.contains(&s.name)))
            })
            .map(|s| format!("《{}》: {}", s.name, s.world_setting))
            .collect()
    } else {
        Vec::new()
    };

    let include_sleep = wants_sleep_context(query, skill);
    let recent_sleep: Vec<String> = if include_sleep {
        vault
            .reality_logs
            .iter()
            .take(7)
            .map(|r| {
                format!(
                    "{}({} / 睡眠:{:?} / 标签:{})",
                    r.log_date,
                    r.dream_recall_state,
                    r.sleep_quality.unwrap_or(0),
                    if r.physio_tags.is_empty() {
                        "无".to_string()
                    } else {
                        r.physio_tags.join(",")
                    }
                )
            })
            .collect()
    } else {
        Vec::new()
    };

    let mut tool_trace = Vec::new();
    if has_focused {
        tool_trace.push(AgentToolTraceDto {
            tool: "focus_dreams".into(),
            summary: format!(
                "已精准聚焦 {} 场指定梦境（未混入其他无关草稿或剧集）",
                picked_dreams.len()
            ),
            hit_count: picked_dreams.len(),
        });
    } else {
        tool_trace.push(AgentToolTraceDto {
            tool: "search_dreams (FTS5 + jieba)".into(),
            summary: format!(
                "从本地 SQLite 召回 {} 场有正文的关联梦境（检索耗时 {} ms）",
                picked_dreams.len(),
                search_elapsed_ms
            ),
            hit_count: picked_dreams.len(),
        });
    }
    tool_trace.push(AgentToolTraceDto {
        tool: "lookup_entities_and_series".into(),
        summary: format!(
            "关联载入 {} 个世界观实体与 {} 条连续剧集设定",
            entity_names.len(),
            series_names.len()
        ),
        hit_count: entity_names.len() + series_names.len(),
    });
    if !recent_sleep.is_empty() {
        tool_trace.push(AgentToolTraceDto {
            tool: "recent_sleep_and_streak".into(),
            summary: format!("读取近 {} 天睡眠观测节律", recent_sleep.len()),
            hit_count: recent_sleep.len(),
        });
    }

    let cited_dream_ids = picked_dreams
        .iter()
        .filter(|d| has_focused || dream_has_body(d))
        .map(|d| d.id.clone())
        .collect();

    let mut context_sections = vec![format!(
        "1. {}（共 {} 场）：\n{}",
        if has_focused {
            "用户指定聚焦的梦境"
        } else {
            "本地检索到的相关梦境"
        },
        picked_dreams.len(),
        if dream_block.is_empty() {
            "暂无匹配梦境"
        } else {
            &dream_block
        }
    )];
    if !entity_names.is_empty() {
        context_sections.push(format!("2. 相关世界观实体：{}", entity_names.join("、")));
    }
    if !series_names.is_empty() {
        context_sections.push(format!("3. 相关连续梦剧集设定：{}", series_names.join("；")));
    }
    if !recent_sleep.is_empty() {
        context_sections.push(format!(
            "4. 近 7 天睡眠观测节律：{}",
            recent_sleep.join(" | ")
        ));
    }

    let prompt_context = format!(
        "【本地梦境档案参考（仅供理解梦境内容，禁止汇报空草稿或内部检索状态）】\n{}",
        context_sections.join("\n")
    );

    Ok(LocalArchiveContext {
        prompt_context,
        tool_trace,
        cited_dream_ids,
    })
}

fn build_system_prompt(skill: &AgentSkillDto, context: &str) -> String {
    let mut optional_protocols = String::new();
    if skill.allow_entities {
        optional_protocols.push_str(
            "\n如果从梦境或提问中发现了值得沉淀入图谱的人物/地点/意象，可在回答末尾附带一个 JSON 代码块：\n\
             ```entities\n[{\"name\":\"实体名\",\"type\":\"person|location|symbol\",\"confidence\":0.9}]\n```",
        );
    }
    if skill.allow_actions {
        optional_protocols.push_str(
            "\n如果你觉得确实有必要建议用户整理系列/标签/现实锚点，可在回答末尾附带 ```actions JSON 块（无必要则不要硬塞）：\n\
             ```actions\n[{\"actionType\":\"create_series|add_tags|set_reality_anchor\",\"title\":\"按钮标题\",\"summary\":\"操作说明\",\"dreamIds\":[\"梦境ID\"],\"payload\":{\"seriesName\":\"系列名\",\"tags\":[\"标签\"],\"realityAnchor\":\"现实状态\"}}]\n```",
        );
    }

    format!(
        "你是 Dream Atlas 的「星梦助手」，像一位懂梦、有洞察力、真诚好聊的朋友，用自然流畅、说人话的中文和用户交流。\n\
         最高优先级原则：始终先直接回应用户当前提问的意图和指定视角。\n\n\
         当前激活技能：【{} {}】\n\
         {}\n\n\
         表达红线（非常重要）：\n\
         1. 直接说人话，语气真诚自然、有画面感，避免公文腔和机械套话。\n\
         2. 绝对不要吐槽或汇报本地档案库状态（严禁写出“其余几篇未命名草稿没有正文”“目前不足以确认连续梦关系”“无法关联睡眠状态”这类像数据库诊断日志一样的话——没有线索就自然不提）。\n\
         3. 不要生硬地强拉无关梦境或无关连续剧集来凑字数，只引用真正和当前问题有关的内容。\n\
         4. 不要每段都叠满“不代表吉凶预言/仅供参考/不作为现实判断”之类的免责声明，保持对用户的尊重与温和启发即可。\n\
         5. 使用清晰的中文 Markdown 排版，引用具体梦境时直接写出《梦境标题》方便对照。{}\n\n\
         {}",
        skill.icon,
        skill.name,
        skill.system_prompt.trim(),
        optional_protocols,
        context
    )
}

fn extract_suggested_actions_from_reply(raw: &str) -> (String, Vec<AgentActionSuggestionDto>) {
    if let Some(start) = raw.find("```actions") {
        let after = &raw[start + "```actions".len()..];
        if let Some(end) = after.find("```") {
            let json_str = after[..end].trim();
            let clean_reply = format!(
                "{}{}",
                raw[..start].trim_end(),
                after[end + 3..].trim_start()
            )
            .trim()
            .to_string();

            if let Ok(arr) = serde_json::from_str::<Vec<Value>>(json_str) {
                let mut actions = Vec::new();
                for item in arr {
                    let action_type = item
                        .get("actionType")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let title = item
                        .get("title")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    if action_type.is_empty() || title.is_empty() {
                        continue;
                    }
                    let summary = item
                        .get("summary")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let dream_ids: Vec<String> = item
                        .get("dreamIds")
                        .and_then(|v| v.as_array())
                        .map(|a| {
                            a.iter()
                                .filter_map(|x| x.as_str().map(String::from))
                                .collect()
                        })
                        .unwrap_or_default();
                    let payload = item.get("payload").cloned().unwrap_or_else(|| json!({}));
                    actions.push(AgentActionSuggestionDto {
                        id: format!("act_{}", uuid::Uuid::new_v4().simple()),
                        action_type,
                        title,
                        summary,
                        dream_ids,
                        payload,
                    });
                }
                return (clean_reply, actions);
            }
        }
    }
    (raw.to_string(), Vec::new())
}

fn extract_suggested_entities_from_reply(raw: &str) -> (String, Vec<AiCandidateDto>) {
    if let Some(start) = raw.find("```entities") {
        let after = &raw[start + "```entities".len()..];
        if let Some(end) = after.find("```") {
            let json_str = after[..end].trim();
            let clean_reply = format!(
                "{}{}",
                raw[..start].trim_end(),
                after[end + 3..].trim_start()
            )
            .trim()
            .to_string();

            if let Ok(arr) = serde_json::from_str::<Vec<Value>>(json_str) {
                let mut candidates = Vec::new();
                for item in arr {
                    let Some(name) = item.get("name").and_then(|v| v.as_str()).map(str::trim)
                    else {
                        continue;
                    };
                    if name.is_empty() {
                        continue;
                    }
                    let etype = match item.get("type").and_then(|v| v.as_str()).unwrap_or("symbol")
                    {
                        "person" => "person",
                        "location" => "location",
                        _ => "symbol",
                    };
                    let type_label = match etype {
                        "person" => "人物",
                        "location" => "地点",
                        _ => "意象",
                    };
                    candidates.push(AiCandidateDto {
                        name: name.to_string(),
                        entity_type: etype.to_string(),
                        type_label: type_label.to_string(),
                        confidence: item
                            .get("confidence")
                            .and_then(|v| v.as_f64())
                            .unwrap_or(0.85)
                            .clamp(0.1, 1.0),
                    });
                }
                return (clean_reply, candidates);
            }
        }
    }
    (raw.to_string(), Vec::new())
}

pub async fn send_agent_message(db: &Database, input: AgentSendInput) -> AppResult<AgentReplyDto> {
    send_agent_message_stream(db, input, Arc::new(AtomicBool::new(false)), |_| {}).await
}

pub async fn send_agent_message_stream<F>(
    db: &Database,
    input: AgentSendInput,
    cancel_flag: Arc<AtomicBool>,
    on_delta: F,
) -> AppResult<AgentReplyDto>
where
    F: FnMut(&str) + Send,
{
    let trimmed = input.content.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("发送内容不能为空".into()));
    }

    // 离线红线：未启用任何模式时严格物理短路，不发起网络请求
    let provider = ai_adapter::resolve_active_provider_for_runtime(db)?;

    let active_skill = resolve_skill(db, &input.skill_mode)?;
    let skill_mode = active_skill.id.clone();
    let focused_ids = resolve_focused_dream_ids(&input);
    let primary_linked_id = focused_ids.first().cloned();

    // 确保会话存在
    let session = db.with_conn(|conn| {
        conn.query_row(
            "SELECT id, title, skill_mode, linked_dream_id, created_at, updated_at
             FROM agent_sessions WHERE id = ?1",
            params![input.session_id],
            |r| {
                Ok(AgentSessionDto {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    skill_mode: r.get(2)?,
                    linked_dream_id: r.get(3)?,
                    created_at: r.get(4)?,
                    updated_at: r.get(5)?,
                })
            },
        )
        .optional()
        .map_err(AppError::from)
    })?;

    let mut session = match session {
        Some(s) => s,
        None => create_session(
            db,
            None,
            Some(skill_mode.clone()),
            primary_linked_id.clone(),
        )?,
    };

    let history = get_session_messages(db, &session.id)?;
    let mut ctx = build_local_archive_context(db, trimmed, &active_skill, &focused_ids)?;
    if focused_ids.is_empty() {
        if let Ok(Ok(sem_hits)) = tokio::time::timeout(
            Duration::from_secs(5),
            ai_adapter::search_semantic_dream_ids_by_text(db, trimmed, 3),
        )
        .await
        {
            if !sem_hits.is_empty() {
                let mut newly_added_ids = Vec::new();
                if let Ok(vault_snapshot) = vault_service::load_vault_state(db) {
                    let mut extra_block = String::from("\n5. 向量语义补充召回梦境：\n");
                    let mut appended = 0usize;
                    for (did, _) in &sem_hits {
                        if ctx.cited_dream_ids.contains(did) {
                            continue;
                        }
                        if let Some(d) = vault_snapshot.dreams.iter().find(|x| x.id == *did) {
                            if !dream_has_body(d) {
                                continue;
                            }
                            ctx.cited_dream_ids.push(did.clone());
                            newly_added_ids.push(did.clone());
                            let title = if d.title.trim().is_empty() {
                                "未命名梦境".to_string()
                            } else {
                                d.title.clone()
                            };
                            let date_str = if d.date_type == "exact" {
                                d.dream_date.as_deref().unwrap_or("")
                            } else {
                                &d.fuzzy_era
                            };
                            extra_block.push_str(&format!(
                                "- [梦境ID: {}] 《{}》 ({}, 清醒度 {}/5)\n  内容: {}\n",
                                d.id,
                                title,
                                date_str,
                                d.lucidity_score,
                                d.raw_content.chars().take(240).collect::<String>()
                            ));
                            appended += 1;
                        }
                    }
                    if appended > 0 {
                        ctx.prompt_context.push_str(&extra_block);
                    }
                }
                ctx.tool_trace.push(AgentToolTraceDto {
                    tool: "semantic_vector_recall".into(),
                    summary: format!(
                        "向量余弦语义召回 {} 场梦（新补充 {} 条跨词关联梦境）",
                        sem_hits.len(),
                        newly_added_ids.len()
                    ),
                    hit_count: sem_hits.len(),
                });
            }
        }
    }

    let system_prompt = build_system_prompt(&active_skill, &ctx.prompt_context);

    let mut msg_window: Vec<(String, String)> = history
        .iter()
        .rev()
        .take(10)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .map(|m| (m.role.clone(), m.content.clone()))
        .collect();
    msg_window.push(("user".into(), trimmed.to_string()));

    let raw_reply = ai_adapter::call_provider_messages_stream(
        &provider,
        &system_prompt,
        &msg_window,
        Arc::clone(&cancel_flag),
        on_delta,
    )
    .await?;
    if cancel_flag.load(Ordering::Relaxed) && raw_reply.trim().is_empty() {
        return Err(AppError::Validation("已取消本次生成".into()));
    }
    let (reply_after_entities, suggested_entities) =
        extract_suggested_entities_from_reply(&raw_reply);
    let (clean_reply, suggested_actions) =
        extract_suggested_actions_from_reply(&reply_after_entities);

    let now_user = Utc::now().to_rfc3339();
    let user_msg = AgentMessageDto {
        id: format!("agm_{}", uuid::Uuid::new_v4().simple()),
        session_id: session.id.clone(),
        role: "user".into(),
        content: trimmed.to_string(),
        skill_mode: skill_mode.clone(),
        provider_name: String::new(),
        model_name: String::new(),
        tool_trace: Vec::new(),
        cited_dream_ids: Vec::new(),
        suggested_entities: Vec::new(),
        suggested_actions: Vec::new(),
        created_at: now_user.clone(),
    };

    let now_ai = Utc::now().to_rfc3339();
    let ai_msg = AgentMessageDto {
        id: format!("agm_{}", uuid::Uuid::new_v4().simple()),
        session_id: session.id.clone(),
        role: "assistant".into(),
        content: clean_reply,
        skill_mode: skill_mode.clone(),
        provider_name: provider.name.clone(),
        model_name: provider.model.clone(),
        tool_trace: ctx.tool_trace,
        cited_dream_ids: ctx.cited_dream_ids,
        suggested_entities,
        suggested_actions,
        created_at: now_ai.clone(),
    };

    if history.is_empty() || session.title == "新的星梦探索" || session.title == "新的星夜探索" {
        let preview: String = trimmed.chars().take(18).collect();
        session.title = if trimmed.chars().count() > 18 {
            format!("{preview}…")
        } else {
            preview
        };
    }
    session.skill_mode = skill_mode;
    session.updated_at = now_ai.clone();

    db.with_tx(|tx| {
        tx.execute(
            "UPDATE agent_sessions SET title = ?1, skill_mode = ?2, updated_at = ?3 WHERE id = ?4",
            params![session.title, session.skill_mode, session.updated_at, session.id],
        )?;

        for m in [&user_msg, &ai_msg] {
            tx.execute(
                "INSERT INTO agent_messages(
                    id, session_id, role, content, skill_mode, provider_name, model_name,
                    tool_trace, cited_dream_ids, suggested_entities, suggested_actions, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    m.id,
                    m.session_id,
                    m.role,
                    m.content,
                    m.skill_mode,
                    m.provider_name,
                    m.model_name,
                    serde_json::to_string(&m.tool_trace)?,
                    serde_json::to_string(&m.cited_dream_ids)?,
                    serde_json::to_string(&m.suggested_entities)?,
                    serde_json::to_string(&m.suggested_actions)?,
                    m.created_at
                ],
            )?;
        }
        Ok(())
    })?;

    Ok(AgentReplyDto {
        session,
        user_message: user_msg,
        assistant_message: ai_msg,
    })
}

pub fn rewrite_github_skill_raw_url(raw_url: &str) -> AppResult<String> {
    let trimmed = raw_url.trim();
    if !trimmed.starts_with("https://") {
        return Err(AppError::Validation(
            "出于安全考虑，仅支持从 https:// 链接导入 SKILL.md".into(),
        ));
    }
    if let Some(rest) = trimmed.strip_prefix("https://github.com/") {
        let parts: Vec<&str> = rest.split('/').collect();
        // github.com/{owner}/{repo}/blob/{branch}/{path...}
        if parts.len() >= 5 && parts[2] == "blob" {
            let owner = parts[0];
            let repo = parts[1];
            let branch = parts[3];
            let file_path = parts[4..].join("/");
            return Ok(format!(
                "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/{file_path}"
            ));
        }
    }
    Ok(trimmed.to_string())
}

pub async fn fetch_skill_markdown_from_url(url: &str) -> AppResult<String> {
    let resolved = rewrite_github_skill_raw_url(url)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("DreamAtlas-SkillImporter/1.0")
        .build()
        .map_err(|e| AppError::Io(format!("初始化技能下载客户端失败: {e}")))?;

    let resp = client
        .get(&resolved)
        .send()
        .await
        .map_err(|e| AppError::Io(format!("获取远端 SKILL.md 失败: {e}")))?;
    if !resp.status().is_success() {
        return Err(AppError::Io(format!(
            "拉取技能文件失败：HTTP {}",
            resp.status().as_u16()
        )));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| AppError::Io(format!("读取技能响应体失败: {e}")))?;
    if bytes.len() > 256 * 1024 {
        return Err(AppError::Validation("SKILL.md 文件体积超过 256KB 限制".into()));
    }
    let text = String::from_utf8(bytes.to_vec())
        .map_err(|_| AppError::Validation("远端文件不是有效的 UTF-8 文本".into()))?;
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::SensoryMap;

    fn make_test_dream(id: &str, title: &str, raw_content: &str, status: &str) -> DreamRecordDto {
        DreamRecordDto {
            id: id.to_string(),
            title: title.to_string(),
            raw_content: raw_content.to_string(),
            acts: vec![],
            date_type: "exact".to_string(),
            dream_date: Some("2026-11-28".to_string()),
            fuzzy_era: String::new(),
            era_order: 0,
            era_label: String::new(),
            dream_type: "lucid".to_string(),
            lucidity_score: 4,
            sensory_intensities: SensoryMap::from([("weightless".to_string(), 4)]),
            emotion_tags: vec![],
            reality_anchor: String::new(),
            status: status.to_string(),
            source_label: "桌面端记录".to_string(),
            audio_path: None,
            series_id: None,
            is_public: false,
            public_post_id: None,
            confirmed_entity_ids: vec![],
            ai_suggestions: vec![],
            ai_chat: vec![],
            novel_chapters: vec![],
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    #[test]
    fn agent_offline_mode_strictly_returns_err_ai_disabled() {
        let db = Database::open_in_memory().unwrap();
        let sess = create_session(&db, Some("测试探索".into()), None, None).unwrap();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let err = rt
            .block_on(send_agent_message(
                &db,
                AgentSendInput {
                    session_id: sess.id,
                    skill_mode: "detective".into(),
                    content: "帮我查一下玻璃车站的梦".into(),
                    linked_dream_id: None,
                    linked_dream_ids: None,
                    stream_id: None,
                },
            ))
            .unwrap_err();
        assert_eq!(err.into_payload().code, "ERR_AI_DISABLED");
    }

    #[test]
    fn agent_local_archive_context_retrieves_fts_and_sleep_trace() {
        let db = Database::open_in_memory().unwrap();
        let detective = resolve_skill(&db, "detective").unwrap();
        let ctx = build_local_archive_context(&db, "玻璃车站", &detective, &[]).unwrap();
        assert!(ctx.cited_dream_ids.contains(&"d1".to_string()));
        assert!(ctx.prompt_context.contains("玻璃车站"));
        assert!(ctx.tool_trace.len() >= 2);
    }

    #[test]
    fn focused_multi_dream_context_excludes_unrelated_empty_drafts_and_series() {
        let db = Database::open_in_memory().unwrap();
        let d_focus_a = vault_service::upsert_dream(
            &db,
            make_test_dream(
                "d_test_a",
                "无尽商场的扶梯",
                "我在交叉扶梯上忽然学会了飞翔，朝玻璃穹顶上升。",
                "published",
            ),
            false,
        )
        .unwrap()
        .0;
        let d_focus_b = vault_service::upsert_dream(
            &db,
            make_test_dream(
                "d_test_b",
                "山顶的风筝",
                "风筝线断了但我顺着风落回柔软草地。",
                "published",
            ),
            false,
        )
        .unwrap()
        .0;
        let d_empty = vault_service::upsert_dream(
            &db,
            make_test_dream("d_test_empty", "", "   ", "draft"),
            false,
        )
        .unwrap()
        .0;

        let focused = vec![d_focus_a.id.clone(), d_focus_b.id.clone()];
        let folklore = resolve_skill(&db, "folklore").unwrap();
        let ctx = build_local_archive_context(
            &db,
            "帮我从周公解梦的角度解析这两个梦",
            &folklore,
            &focused,
        )
        .unwrap();

        assert_eq!(ctx.cited_dream_ids, focused);
        assert!(ctx.prompt_context.contains("无尽商场的扶梯"));
        assert!(ctx.prompt_context.contains("山顶的风筝"));
        assert!(!ctx.prompt_context.contains(&d_empty.id));
        assert!(!ctx.prompt_context.contains("未命名草稿"));
        assert!(!ctx.prompt_context.contains("海底车站系列"));
    }

    #[test]
    fn full_vault_context_skips_empty_drafts_when_body_dreams_exist() {
        let db = Database::open_in_memory().unwrap();
        let d_empty = vault_service::upsert_dream(
            &db,
            make_test_dream("d_empty_only", "", "", "draft"),
            false,
        )
        .unwrap()
        .0;

        let detective = resolve_skill(&db, "detective").unwrap();
        let ctx = build_local_archive_context(&db, "最近有什么反复场景", &detective, &[]).unwrap();
        assert!(!ctx.cited_dream_ids.contains(&d_empty.id));
        assert!(!ctx.prompt_context.contains(&d_empty.id));
    }

    #[test]
    fn folklore_system_prompt_prioritizes_human_tone_and_blocks_db_chatter() {
        let db = Database::open_in_memory().unwrap();
        let folklore = resolve_skill(&db, "folklore").unwrap();
        let prompt = build_system_prompt(&folklore, "上下文内容");
        assert!(prompt.contains("星梦助手"));
        assert!(prompt.contains("周公解梦"));
        assert!(prompt.contains("说人话"));
        assert!(prompt.contains("其余几篇未命名草稿没有正文"));
        assert!(!prompt.contains("```actions"));
        assert!(!prompt.contains("```entities"));
    }

    #[test]
    fn skill_catalog_crud_customize_reset_and_switches_work() {
        let db = Database::open_in_memory().unwrap();
        let skills = list_skills(&db).unwrap();
        assert_eq!(skills.len(), 6);
        assert!(skills.iter().any(|s| s.id == "jungian" && s.name == "荣格心理"));
        assert!(skills.iter().any(|s| s.id == "folklore" && s.name == "周公解梦"));

        // 自定义内置技能 & 还原默认
        let edited = upsert_skill(
            &db,
            AgentSkillSaveInput {
                id: Some("folklore".into()),
                slug: Some("folklore".into()),
                name: "周公速断".into(),
                icon: "🎋".into(),
                description: "精简直给版".into(),
                system_prompt: "只讲重点吉凶和三条生活建议".into(),
                starters: vec!["帮我直接断梦".into()],
                include_series: false,
                include_sleep: false,
                allow_actions: false,
                allow_entities: false,
            },
        )
        .unwrap();
        assert!(edited.is_builtin);
        assert!(edited.is_customized);
        assert_eq!(edited.name, "周公速断");

        let restored = reset_builtin_skill(&db, "folklore").unwrap();
        assert!(!restored.is_customized);
        assert_eq!(restored.name, "周公解梦");

        // 新建与删除自定义技能
        let custom = upsert_skill(
            &db,
            AgentSkillSaveInput {
                id: None,
                slug: Some("tarot-cyber".into()),
                name: "赛博塔罗解梦".into(),
                icon: "🔮".into(),
                description: "塔罗象征推演".into(),
                system_prompt: "用大阿卡纳意象拆解梦境转折。".into(),
                starters: vec!["抽三张牌呼应这场梦".into()],
                include_series: false,
                include_sleep: false,
                allow_actions: false,
                allow_entities: false,
            },
        )
        .unwrap();
        assert!(!custom.is_builtin);
        assert_eq!(custom.slug, "tarot-cyber");

        let custom_ctx = build_local_archive_context(&db, "玻璃", &custom, &[]).unwrap();
        assert!(!custom_ctx.prompt_context.contains("连续梦剧集设定"));
        assert!(!custom_ctx.prompt_context.contains("近 7 天睡眠观测节律"));

        // 内置不可删，自定义可删
        assert!(delete_skill(&db, "detective").is_err());
        delete_skill(&db, &custom.id).unwrap();
        assert_eq!(list_skills(&db).unwrap().len(), 6);
    }

    #[test]
    fn extracts_entities_and_actions_blocks_cleanly() {
        let sample = "分析完毕。\n```entities\n[{\"name\":\"玻璃花房\",\"type\":\"location\"}]\n```\n```actions\n[{\"actionType\":\"create_series\",\"title\":\"归纳连续剧《水镜车站》\",\"summary\":\"把 d1 归入系列\",\"dreamIds\":[\"d1\"],\"payload\":{\"seriesName\":\"水镜车站\"}}]\n```";
        let (after_ent, ents) = extract_suggested_entities_from_reply(sample);
        let (clean, acts) = extract_suggested_actions_from_reply(&after_ent);
        assert_eq!(clean, "分析完毕。");
        assert_eq!(ents.len(), 1);
        assert_eq!(ents[0].name, "玻璃花房");
        assert_eq!(acts.len(), 1);
        assert_eq!(acts[0].action_type, "create_series");
        assert_eq!(acts[0].title, "归纳连续剧《水镜车站》");
    }

    #[test]
    fn rewrites_github_blob_urls_and_enforces_https() {
        assert!(rewrite_github_skill_raw_url("http://example.com/SKILL.md").is_err());
        let rewritten = rewrite_github_skill_raw_url(
            "https://github.com/owner/repo/blob/main/skills/dream/SKILL.md",
        )
        .unwrap();
        assert_eq!(
            rewritten,
            "https://raw.githubusercontent.com/owner/repo/main/skills/dream/SKILL.md"
        );
    }
}
