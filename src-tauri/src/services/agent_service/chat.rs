use super::context::{
    build_local_archive_context, build_system_prompt, create_session, dream_has_body,
    extract_suggested_actions_from_reply, extract_suggested_entities_from_reply,
    get_session_messages, resolve_focused_dream_ids,
};
use super::skills::resolve_skill;
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    AgentMessageDto, AgentReplyDto, AgentSendInput, AgentSessionDto, AgentToolTraceDto,
};
use crate::services::{ai_adapter, vault_service};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::Duration;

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

