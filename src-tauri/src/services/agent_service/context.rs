use super::skills::resolve_skill;
use crate::db::Database;
use crate::error::AppResult;
use crate::models::{
    AgentActionSuggestionDto, AgentMessageDto, AgentSendInput, AgentSessionDto, AgentSkillDto,
    AgentToolTraceDto, AiCandidateDto, DreamRecordDto,
};
use crate::services::vault_service;
use chrono::Utc;
use rusqlite::params;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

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

pub(super) struct LocalArchiveContext {
    pub(super) prompt_context: String,
    pub(super) tool_trace: Vec<AgentToolTraceDto>,
    pub(super) cited_dream_ids: Vec<String>,
}

pub(super) fn resolve_focused_dream_ids(input: &AgentSendInput) -> Vec<String> {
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

pub(super) fn dream_has_body(d: &DreamRecordDto) -> bool {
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

pub(super) fn build_local_archive_context(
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

pub(super) fn build_system_prompt(skill: &AgentSkillDto, context: &str) -> String {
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

pub(super) fn extract_suggested_actions_from_reply(raw: &str) -> (String, Vec<AgentActionSuggestionDto>) {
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

pub(super) fn extract_suggested_entities_from_reply(raw: &str) -> (String, Vec<AiCandidateDto>) {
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

