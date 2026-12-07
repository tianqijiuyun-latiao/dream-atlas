use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{AgentSkillDto, AgentSkillSaveInput};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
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

