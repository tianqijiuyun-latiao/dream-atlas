use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    AiCandidateDto, AiChatMessageDto, AiConfigDto, AiProviderDto, AiProviderSaveInput,
    AiSaveConfigInput, DreamRecordDto, EmbedProbeResultDto, EntityDto, ProbeModelsInput,
    ProviderModelItemDto, ProviderTestResultDto, SimilarDreamDto, StoryBranchInput,
    StoryBranchResultDto, StoryboardPanelDto, StoryboardResultDto, VectorIndexStatusDto,
};
use crate::services::{security, vault_service};
use chrono::Utc;
use reqwest::Client;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::{Duration, Instant};

fn type_label(t: &str) -> &'static str {
    match t {
        "person" => "人物",
        "location" => "地点",
        _ => "意象",
    }
}

pub fn get_ai_config(db: &Database) -> AppResult<AiConfigDto> {
    let has_key = security::has_cloud_api_key();
    db.with_conn(|conn| {
        let mode = vault_service::get_setting(conn, "ai_mode")?.unwrap_or_else(|| "offline".into());
        let cloud_base_url = vault_service::get_setting(conn, "cloud_base_url")?
            .unwrap_or_else(|| "https://api.openai.com/v1".into());
        let cloud_model = vault_service::get_setting(conn, "cloud_model")?
            .unwrap_or_else(|| "gpt-4o-mini".into());
        let local_ollama_url = vault_service::get_setting(conn, "local_ollama_url")?
            .unwrap_or_else(|| "http://127.0.0.1:11434".into());
        let local_model = vault_service::get_setting(conn, "local_model")?
            .unwrap_or_else(|| "qwen2.5:7b".into());
        let local_embed_model = vault_service::get_setting(conn, "local_embed_model")?
            .unwrap_or_else(|| "nomic-embed-text".into());

        Ok(AiConfigDto {
            mode,
            cloud_base_url,
            cloud_model,
            has_cloud_api_key: has_key,
            local_ollama_url,
            local_model,
            local_embed_model,
        })
    })
}

pub fn save_ai_config(db: &Database, input: AiSaveConfigInput) -> AppResult<AiConfigDto> {
    if !matches!(input.mode.as_str(), "offline" | "cloud" | "local") {
        return Err(AppError::Validation("AI 模式仅支持 offline / cloud / local".into()));
    }
    if input.clear_cloud_api_key.unwrap_or(false) {
        security::clear_cloud_api_key()?;
    } else if let Some(ref key) = input.cloud_api_key {
        if !key.trim().is_empty() {
            security::set_cloud_api_key(key)?;
        }
    }

    db.with_tx(|tx| {
        vault_service::set_setting(tx, "ai_mode", &input.mode)?;
        vault_service::set_setting(tx, "cloud_base_url", input.cloud_base_url.trim())?;
        vault_service::set_setting(tx, "cloud_model", input.cloud_model.trim())?;
        vault_service::set_setting(tx, "local_ollama_url", input.local_ollama_url.trim())?;
        vault_service::set_setting(tx, "local_model", input.local_model.trim())?;
        vault_service::set_setting(tx, "local_embed_model", input.local_embed_model.trim())?;
        Ok(())
    })?;

    get_ai_config(db)
}

fn normalize_selected_models(items: Vec<String>, fallback_model: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for raw in items {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        if seen.insert(trimmed.to_string()) {
            out.push(trimmed.to_string());
        }
    }
    let fb = fallback_model.trim();
    if out.is_empty() && !fb.is_empty() {
        out.push(fb.to_string());
    }
    out
}

pub fn list_providers(db: &Database) -> AppResult<Vec<AiProviderDto>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, name, vendor_preset, protocol, base_url, model, embed_model,
                    is_active, enabled, last_latency_ms, last_test_ok, sort_order, selected_models
             FROM ai_providers
             ORDER BY sort_order ASC, created_at ASC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                let id: String = r.get(0)?;
                let model: String = r.get(5)?;
                let last_ok: Option<i64> = r.get(10)?;
                let raw_selected: String = r.get(12)?;
                let parsed_selected = serde_json::from_str::<Vec<String>>(&raw_selected)
                    .unwrap_or_default();
                let selected_models = normalize_selected_models(parsed_selected, &model);
                Ok(AiProviderDto {
                    has_api_key: security::has_provider_api_key(&id),
                    id,
                    name: r.get(1)?,
                    vendor_preset: r.get(2)?,
                    protocol: r.get(3)?,
                    base_url: r.get(4)?,
                    model,
                    embed_model: r.get(6)?,
                    selected_models,
                    is_active: r.get::<_, i64>(7)? != 0,
                    enabled: r.get::<_, i64>(8)? != 0,
                    last_latency_ms: r.get(9)?,
                    last_test_ok: last_ok.map(|v| v != 0),
                    sort_order: r.get(11)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    })
}

pub fn get_provider_by_id(db: &Database, provider_id: &str) -> AppResult<AiProviderDto> {
    list_providers(db)?
        .into_iter()
        .find(|p| p.id == provider_id)
        .ok_or_else(|| AppError::Validation(format!("未找到 AI 供应商: {provider_id}")))
}

pub fn get_active_provider(db: &Database) -> AppResult<Option<AiProviderDto>> {
    let list = list_providers(db)?;
    Ok(list.into_iter().find(|p| p.is_active))
}

pub fn upsert_provider(db: &Database, input: AiProviderSaveInput) -> AppResult<Vec<AiProviderDto>> {
    let name = input.name.trim();
    let base_url = input.base_url.trim().trim_end_matches('/');
    let model = input.model.trim();
    if name.is_empty() || base_url.is_empty() || model.is_empty() {
        return Err(AppError::Validation("供应商名称、端点地址与模型名称均不能为空".into()));
    }
    if !matches!(
        input.protocol.as_str(),
        "openai_compat" | "anthropic" | "gemini" | "ollama"
    ) {
        return Err(AppError::Validation(format!("不支持的协议类型: {}", input.protocol)));
    }

    let id = input
        .id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .unwrap_or_else(|| format!("prov_{}", uuid::Uuid::new_v4().simple()));

    if input.clear_api_key.unwrap_or(false) {
        security::clear_provider_api_key(&id)?;
    } else if let Some(ref key) = input.api_key {
        if !key.trim().is_empty() {
            security::set_provider_api_key(&id, key)?;
        }
    }

    let now = Utc::now().to_rfc3339();
    let activate = input.activate.unwrap_or(false);
    let embed = input.embed_model.unwrap_or_default();
    let incoming_selected = input.selected_models;

    db.with_tx(|tx| {
        if activate {
            tx.execute("UPDATE ai_providers SET is_active = 0", [])?;
        }
        let existing_selected_raw: Option<String> = tx
            .query_row(
                "SELECT selected_models FROM ai_providers WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        let base_selected = match &incoming_selected {
            Some(list) => list.clone(),
            None => existing_selected_raw
                .as_deref()
                .and_then(|raw| serde_json::from_str::<Vec<String>>(raw).ok())
                .unwrap_or_default(),
        };
        let normalized_selected = normalize_selected_models(base_selected, model);
        let selected_json = serde_json::to_string(&normalized_selected)?;

        let max_order: i64 =
            tx.query_row("SELECT COALESCE(MAX(sort_order), 0) FROM ai_providers", [], |r| r.get(0))?;
        tx.execute(
            "INSERT INTO ai_providers(id, name, vendor_preset, protocol, base_url, model, embed_model, selected_models, is_active, enabled, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, ?10, ?11, ?12)
             ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                vendor_preset = excluded.vendor_preset,
                protocol = excluded.protocol,
                base_url = excluded.base_url,
                model = excluded.model,
                embed_model = excluded.embed_model,
                selected_models = excluded.selected_models,
                is_active = CASE WHEN ?9 = 1 THEN 1 ELSE ai_providers.is_active END,
                updated_at = excluded.updated_at",
            params![
                id,
                name,
                input.vendor_preset.trim(),
                input.protocol,
                base_url,
                model,
                embed.trim(),
                selected_json,
                if activate { 1 } else { 0 },
                max_order + 10,
                now,
                now
            ],
        )?;

        if activate {
            let next_mode = if input.protocol == "ollama" {
                "local"
            } else {
                "cloud"
            };
            vault_service::set_setting(tx, "ai_mode", next_mode)?;
        }
        Ok(())
    })?;

    list_providers(db)
}

pub fn delete_provider(db: &Database, provider_id: &str) -> AppResult<Vec<AiProviderDto>> {
    let _ = security::clear_provider_api_key(provider_id);
    db.with_tx(|tx| {
        let count: i64 = tx.query_row("SELECT COUNT(*) FROM ai_providers", [], |r| r.get(0))?;
        if count <= 1 {
            return Err(AppError::Validation("至少保留 1 个 AI 供应商配置".into()));
        }
        let was_active: bool = tx
            .query_row(
                "SELECT is_active FROM ai_providers WHERE id = ?1",
                params![provider_id],
                |r| r.get::<_, i64>(0),
            )
            .optional()?
            .unwrap_or(0)
            != 0;
        tx.execute("DELETE FROM ai_providers WHERE id = ?1", params![provider_id])?;
        if was_active {
            tx.execute(
                "UPDATE ai_providers SET is_active = 1
                 WHERE id = (SELECT id FROM ai_providers ORDER BY sort_order ASC LIMIT 1)",
                [],
            )?;
        }
        Ok(())
    })?;
    list_providers(db)
}

pub fn activate_provider(db: &Database, provider_id: &str) -> AppResult<Vec<AiProviderDto>> {
    let target = get_provider_by_id(db, provider_id)?;
    let now = Utc::now().to_rfc3339();
    db.with_tx(|tx| {
        tx.execute("UPDATE ai_providers SET is_active = 0", [])?;
        tx.execute(
            "UPDATE ai_providers SET is_active = 1, updated_at = ?1 WHERE id = ?2",
            params![now, provider_id],
        )?;
        let next_mode = if target.protocol == "ollama" {
            "local"
        } else {
            "cloud"
        };
        vault_service::set_setting(tx, "ai_mode", next_mode)?;
        Ok(())
    })?;
    list_providers(db)
}

fn build_http_client(timeout_secs: u64) -> AppResult<Client> {
    Client::builder()
        .user_agent("DreamAtlas/1.0")
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| AppError::Internal(format!("初始化 HTTP 客户端失败: {e}")))
}

fn is_content_filter_response(status: u16, body: &str) -> bool {
    let lower = body.to_lowercase();
    status == 451
        || lower.contains("content_filter")
        || lower.contains("content management policy")
        || lower.contains("safety policy")
        || lower.contains("moderation")
        || lower.contains("拒绝回答")
        || lower.contains("违规内容")
}

fn normalize_anthropic_endpoint(base_url: &str) -> String {
    let trimmed = base_url.trim_end_matches('/');
    if trimmed.ends_with("/v1") {
        format!("{trimmed}/messages")
    } else {
        format!("{trimmed}/v1/messages")
    }
}

fn normalize_gemini_base(base_url: &str) -> String {
    let trimmed = base_url.trim_end_matches('/');
    if trimmed.ends_with("/v1beta") || trimmed.ends_with("/v1") {
        trimmed.to_string()
    } else {
        format!("{trimmed}/v1beta")
    }
}

fn has_api_version_suffix(trimmed: &str) -> bool {
    let lower = trimmed.trim_end_matches('/').to_lowercase();
    if lower.ends_with("/openai") || lower.ends_with("/v1beta") {
        return true;
    }
    if let Some(last_seg) = lower.rsplit('/').next() {
        if let Some(rest) = last_seg.strip_prefix('v') {
            return !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit());
        }
    }
    false
}

pub(crate) fn normalize_openai_endpoint_urls(base_url: &str, suffix: &str) -> Vec<String> {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Vec::new();
    }
    let clean_suffix = suffix.trim_start_matches('/');
    let suffix_tail = format!("/{clean_suffix}");
    if trimmed.ends_with(&suffix_tail) {
        return vec![trimmed.to_string()];
    }
    if has_api_version_suffix(trimmed) {
        return vec![format!("{trimmed}/{clean_suffix}")];
    }
    // 多数聚合网关（如 New API / One API）根路径返回前端网页 HTML，/v1/... 才是 API；若 /v1/... 404 再退回根路径
    vec![
        format!("{trimmed}/v1/{clean_suffix}"),
        format!("{trimmed}/{clean_suffix}"),
    ]
}

fn normalize_openai_chat_urls(base_url: &str) -> Vec<String> {
    normalize_openai_endpoint_urls(base_url, "chat/completions")
}

fn is_html_response(content_type: &str, body_preview: &str) -> bool {
    content_type.to_lowercase().contains("text/html") || body_preview.trim_start().starts_with('<')
}

fn is_reasoning_model(model: &str) -> bool {
    let lower = model.trim().to_lowercase();
    lower.starts_with("o1")
        || lower.starts_with("o3")
        || lower.starts_with("o4")
        || lower.contains("gpt-5")
        || lower.contains("gpt-6")
        || lower.contains("reasoner")
        || lower.contains("thinking")
        || lower.contains("-r1")
        || lower.contains("r1-")
        || lower.contains("qwq")
}

fn build_openai_chat_payload(
    model: &str,
    msg_list: &[Value],
    stream: bool,
    max_tokens: Option<u32>,
) -> Value {
    let mut map = serde_json::Map::new();
    map.insert("model".into(), json!(model));
    map.insert("messages".into(), Value::Array(msg_list.to_vec()));
    if stream {
        map.insert("stream".into(), json!(true));
    }
    if !is_reasoning_model(model) {
        map.insert("temperature".into(), json!(0.45));
        if let Some(mt) = max_tokens {
            map.insert("max_tokens".into(), json!(mt));
        }
    }
    Value::Object(map)
}

fn is_retryable_status(status: u16) -> bool {
    matches!(status, 429 | 502 | 503 | 504)
}

fn format_http_error(prefix: &str, status: u16, body: &str) -> String {
    let snippet: String = body.chars().take(180).collect();
    if status == 503 {
        format!(
            "{prefix} 返回 HTTP {status}: {snippet}（此 503 由远端供应商/中转站返回，通常为当前所选模型的上游通道暂不可用或负载拥塞；已自动重试并尝试非流式回退，建议在供应商配置中切换其他可用模型或稍后再试）"
        )
    } else {
        format!("{prefix} 返回 HTTP {status}: {snippet}")
    }
}

pub async fn call_provider_messages(
    provider: &AiProviderDto,
    system_prompt: &str,
    messages: &[(String, String)], // (role: "user" | "assistant", content)
) -> AppResult<String> {
    call_provider_messages_internal(provider, system_prompt, messages, None, None, 1).await
}

async fn call_provider_messages_internal(
    provider: &AiProviderDto,
    system_prompt: &str,
    messages: &[(String, String)],
    timeout_override: Option<u64>,
    max_tokens: Option<u32>,
    max_retries: usize,
) -> AppResult<String> {
    match provider.protocol.as_str() {
        "ollama" => {
            let url = format!("{}/api/chat", provider.base_url.trim_end_matches('/'));
            let mut msg_list = vec![json!({ "role": "system", "content": system_prompt })];
            for (role, content) in messages {
                msg_list.push(json!({ "role": role, "content": content }));
            }
            let client = build_http_client(timeout_override.unwrap_or(75))?;
            let resp = client
                .post(&url)
                .json(&json!({
                    "model": provider.model,
                    "stream": false,
                    "messages": msg_list
                }))
                .send()
                .await
                .map_err(|e| {
                    AppError::AiTimeout(format!(
                        "无法连接本地 Ollama ({url})，请确认服务已启动: {e}"
                    ))
                })?;
            let status = resp.status().as_u16();
            let text = resp
                .text()
                .await
                .map_err(|e| AppError::AiTimeout(format!("读取 Ollama 响应失败: {e}")))?;
            if status >= 400 {
                return Err(AppError::AiTimeout(format!(
                    "Ollama 返回 HTTP {status}: {}",
                    text.chars().take(180).collect::<String>()
                )));
            }
            let v: Value = serde_json::from_str(&text)?;
            let content = v["message"]["content"]
                .as_str()
                .ok_or_else(|| AppError::Internal("Ollama 响应缺少 message.content".into()))?;
            Ok(content.trim().to_string())
        }
        "anthropic" => {
            let api_key = security::get_provider_api_key(&provider.id)?.ok_or_else(|| {
                AppError::Validation(format!("供应商「{}」尚未配置 API Key", provider.name))
            })?;
            let url = normalize_anthropic_endpoint(&provider.base_url);
            let msg_list: Vec<Value> = messages
                .iter()
                .map(|(r, c)| {
                    json!({
                        "role": if r == "assistant" { "assistant" } else { "user" },
                        "content": c
                    })
                })
                .collect();
            let client = build_http_client(timeout_override.unwrap_or(45))?;
            let resp = client
                .post(&url)
                .header("x-api-key", api_key)
                .header("anthropic-version", "2023-06-01")
                .json(&json!({
                    "model": provider.model,
                    "max_tokens": max_tokens.unwrap_or(2048),
                    "system": system_prompt,
                    "messages": msg_list
                }))
                .send()
                .await
                .map_err(|e| AppError::AiTimeout(format!("请求 Anthropic 接口失败: {e}")))?;
            let status = resp.status().as_u16();
            let text = resp
                .text()
                .await
                .map_err(|e| AppError::AiTimeout(format!("读取 Anthropic 响应失败: {e}")))?;
            if is_content_filter_response(status, &text) {
                return Err(AppError::AiContentFiltered(
                    "云端模型触发内容安全策略拒答，可一键切换至本地 Ollama 私有模型".into(),
                ));
            }
            if status >= 400 {
                return Err(AppError::AiTimeout(format!(
                    "Anthropic 返回 HTTP {status}: {}",
                    text.chars().take(180).collect::<String>()
                )));
            }
            let v: Value = serde_json::from_str(&text)?;
            let content = v["content"][0]["text"]
                .as_str()
                .ok_or_else(|| AppError::Internal("Anthropic 响应缺少 content[0].text".into()))?;
            Ok(content.trim().to_string())
        }
        "gemini" => {
            let api_key = security::get_provider_api_key(&provider.id)?.ok_or_else(|| {
                AppError::Validation(format!("供应商「{}」尚未配置 API Key", provider.name))
            })?;
            let base = normalize_gemini_base(&provider.base_url);
            let url = format!("{base}/models/{}:generateContent?key={api_key}", provider.model);
            let contents: Vec<Value> = messages
                .iter()
                .map(|(r, c)| {
                    json!({
                        "role": if r == "assistant" { "model" } else { "user" },
                        "parts": [{ "text": c }]
                    })
                })
                .collect();
            let client = build_http_client(timeout_override.unwrap_or(45))?;
            let resp = client
                .post(&url)
                .json(&json!({
                    "systemInstruction": { "parts": [{ "text": system_prompt }] },
                    "contents": contents
                }))
                .send()
                .await
                .map_err(|e| AppError::AiTimeout(format!("请求 Gemini 接口失败: {e}")))?;
            let status = resp.status().as_u16();
            let text = resp
                .text()
                .await
                .map_err(|e| AppError::AiTimeout(format!("读取 Gemini 响应失败: {e}")))?;
            if is_content_filter_response(status, &text) {
                return Err(AppError::AiContentFiltered(
                    "Gemini 触发安全审查过滤，建议一键切换至本地 Ollama 私有模型".into(),
                ));
            }
            if status >= 400 {
                return Err(AppError::AiTimeout(format!(
                    "Gemini 返回 HTTP {status}: {}",
                    text.chars().take(180).collect::<String>()
                )));
            }
            let v: Value = serde_json::from_str(&text)?;
            let finish = v["candidates"][0]["finishReason"].as_str().unwrap_or("");
            if finish == "SAFETY" {
                return Err(AppError::AiContentFiltered(
                    "Gemini 触发安全策略中断输出，建议切换至本地 Ollama 私有模型".into(),
                ));
            }
            let content = v["candidates"][0]["content"]["parts"][0]["text"]
                .as_str()
                .ok_or_else(|| AppError::Internal("Gemini 响应缺少文本内容".into()))?;
            Ok(content.trim().to_string())
        }
        _ => {
            // openai_compat (OpenAI / DeepSeek / Qwen / Kimi / GLM / SiliconFlow / OpenRouter / Custom)
            let api_key = security::get_provider_api_key(&provider.id)?.ok_or_else(|| {
                AppError::Validation(format!(
                    "供应商「{}」尚未配置 API Key，请先填写并保存（将加密存于系统密钥链）",
                    provider.name
                ))
            })?;
            let urls = normalize_openai_chat_urls(&provider.base_url);
            if urls.is_empty() {
                return Err(AppError::Validation("端点地址 (Base URL) 不能为空".into()));
            }
            let mut msg_list = vec![json!({ "role": "system", "content": system_prompt })];
            for (role, content) in messages {
                msg_list.push(json!({ "role": role, "content": content }));
            }
            let payload = build_openai_chat_payload(&provider.model, &msg_list, false, max_tokens);
            let client = build_http_client(timeout_override.unwrap_or(45))?;
            let mut last_status = 0u16;
            let mut last_text = String::new();
            let mut got_html = false;
            let mut succeeded_text: Option<String> = None;

            for (idx, url) in urls.iter().enumerate() {
                let has_next_url = idx + 1 < urls.len();
                let mut try_next_url = false;
                for attempt in 0..=max_retries {
                    let resp = client
                        .post(url)
                        .bearer_auth(&api_key)
                        .json(&payload)
                        .send()
                        .await
                        .map_err(|e| {
                            if e.is_timeout() {
                                AppError::AiTimeout(format!("请求超时: {e}"))
                            } else {
                                AppError::AiTimeout(format!("连接供应商失败: {e}"))
                            }
                        })?;
                    let status = resp.status().as_u16();
                    let ct = resp
                        .headers()
                        .get(reqwest::header::CONTENT_TYPE)
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or("")
                        .to_string();
                    let text = resp
                        .text()
                        .await
                        .map_err(|e| AppError::AiTimeout(format!("读取响应失败: {e}")))?;
                    if is_content_filter_response(status, &text) {
                        return Err(AppError::AiContentFiltered(
                            "云端模型触发内容安全策略拒答，可一键切换至本地 Ollama 私有模型分析噩梦与敏感梦境".into(),
                        ));
                    }
                    if status < 400 {
                        if is_html_response(&ct, &text) {
                            got_html = true;
                            if has_next_url {
                                try_next_url = true;
                                break;
                            }
                            return Err(AppError::AiTimeout(
                                "接口返回了 HTML 网页而非模型 JSON，请检查 Base URL（通常需包含 /v1）"
                                    .into(),
                            ));
                        }
                        succeeded_text = Some(text);
                        break;
                    }
                    last_status = status;
                    last_text = text;
                    if (status == 404 || status == 405) && has_next_url {
                        try_next_url = true;
                        break;
                    }
                    if is_retryable_status(status) && attempt < max_retries {
                        tokio::time::sleep(Duration::from_millis(600 * (attempt + 1) as u64)).await;
                        continue;
                    }
                    break;
                }
                if succeeded_text.is_some() || !try_next_url {
                    break;
                }
            }

            let text = succeeded_text.ok_or_else(|| {
                if last_status == 0 && got_html {
                    AppError::AiTimeout(
                        "接口返回了 HTML 网页而非模型 JSON，请检查 Base URL（通常需包含 /v1）".into(),
                    )
                } else {
                    AppError::AiTimeout(format_http_error("API", last_status, &last_text))
                }
            })?;
            let v: Value = serde_json::from_str(&text)?;
            let finish_reason = v["choices"][0]["finish_reason"].as_str().unwrap_or("");
            if finish_reason == "content_filter" {
                return Err(AppError::AiContentFiltered(
                    "云端模型因内容审核中断输出，建议切换至本地 Ollama 模型".into(),
                ));
            }
            let content = v["choices"][0]["message"]["content"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .or_else(|| {
                    v["choices"][0]["message"]["reasoning_content"]
                        .as_str()
                        .filter(|s| !s.trim().is_empty())
                })
                .ok_or_else(|| AppError::Internal("API 响应缺少 message.content".into()))?;
            Ok(content.trim().to_string())
        }
    }
}

fn drain_complete_lines(buf: &mut Vec<u8>) -> Vec<String> {
    let mut lines = Vec::new();
    while let Some(pos) = buf.iter().position(|&b| b == b'\n') {
        let raw_line: Vec<u8> = buf.drain(..=pos).collect();
        let line = String::from_utf8_lossy(&raw_line)
            .trim_end_matches(&['\r', '\n'][..])
            .trim()
            .to_string();
        if !line.is_empty() {
            lines.push(line);
        }
    }
    lines
}

/// 真流式对话调用：逐块读取 SSE / NDJSON 并实时触发 `on_delta`，支持随时通过 `cancel_flag` 中断。
pub async fn call_provider_messages_stream<F>(
    provider: &AiProviderDto,
    system_prompt: &str,
    messages: &[(String, String)],
    cancel_flag: Arc<AtomicBool>,
    mut on_delta: F,
) -> AppResult<String>
where
    F: FnMut(&str) + Send,
{
    let client = build_http_client(120)?;
    let mut full_reply = String::new();
    let mut buffer: Vec<u8> = Vec::new();

    match provider.protocol.as_str() {
        "ollama" => {
            let url = format!("{}/api/chat", provider.base_url.trim_end_matches('/'));
            let mut msg_list = vec![json!({ "role": "system", "content": system_prompt })];
            for (role, content) in messages {
                msg_list.push(json!({ "role": role, "content": content }));
            }
            let mut resp = client
                .post(&url)
                .json(&json!({
                    "model": provider.model,
                    "stream": true,
                    "messages": msg_list
                }))
                .send()
                .await
                .map_err(|e| AppError::AiTimeout(format!("连接 Ollama 流式接口失败 ({url}): {e}")))?;
            if !resp.status().is_success() {
                let st = resp.status().as_u16();
                let err_txt = resp.text().await.unwrap_or_default();
                return Err(AppError::AiTimeout(format!(
                    "Ollama 返回 HTTP {st}: {}",
                    err_txt.chars().take(180).collect::<String>()
                )));
            }
            while !cancel_flag.load(Ordering::Relaxed) {
                match resp.chunk().await {
                    Ok(Some(chunk)) => {
                        buffer.extend_from_slice(&chunk);
                        for line in drain_complete_lines(&mut buffer) {
                            if let Ok(v) = serde_json::from_str::<Value>(&line) {
                                if let Some(delta) = v["message"]["content"].as_str() {
                                    if !delta.is_empty() {
                                        full_reply.push_str(delta);
                                        on_delta(delta);
                                    }
                                }
                            }
                        }
                    }
                    Ok(None) => break,
                    Err(e) => return Err(AppError::AiTimeout(format!("流式读取 Ollama 失败: {e}"))),
                }
            }
        }
        "anthropic" => {
            let api_key = security::get_provider_api_key(&provider.id)?
                .ok_or_else(|| AppError::Validation(format!("供应商「{}」尚未配置 API Key", provider.name)))?;
            let url = normalize_anthropic_endpoint(&provider.base_url);
            let msg_list: Vec<Value> = messages
                .iter()
                .map(|(r, c)| {
                    json!({
                        "role": if r == "assistant" { "assistant" } else { "user" },
                        "content": c
                    })
                })
                .collect();
            let mut resp = client
                .post(&url)
                .header("x-api-key", api_key)
                .header("anthropic-version", "2023-06-01")
                .json(&json!({
                    "model": provider.model,
                    "max_tokens": 2048,
                    "stream": true,
                    "system": system_prompt,
                    "messages": msg_list
                }))
                .send()
                .await
                .map_err(|e| AppError::AiTimeout(format!("请求 Anthropic 流式接口失败: {e}")))?;
            let st = resp.status().as_u16();
            if st >= 400 {
                let err_txt = resp.text().await.unwrap_or_default();
                if is_content_filter_response(st, &err_txt) {
                    return Err(AppError::AiContentFiltered(
                        "云端模型触发内容安全策略拒答，可一键切换至本地 Ollama 私有模型".into(),
                    ));
                }
                return Err(AppError::AiTimeout(format!(
                    "Anthropic 返回 HTTP {st}: {}",
                    err_txt.chars().take(180).collect::<String>()
                )));
            }
            while !cancel_flag.load(Ordering::Relaxed) {
                match resp.chunk().await {
                    Ok(Some(chunk)) => {
                        buffer.extend_from_slice(&chunk);
                        for line in drain_complete_lines(&mut buffer) {
                            let Some(data) = line.strip_prefix("data:").map(str::trim) else {
                                continue;
                            };
                            if data == "[DONE]" {
                                break;
                            }
                            if let Ok(v) = serde_json::from_str::<Value>(data) {
                                if v["type"].as_str() == Some("content_block_delta") {
                                    if let Some(delta) = v["delta"]["text"].as_str() {
                                        if !delta.is_empty() {
                                            full_reply.push_str(delta);
                                            on_delta(delta);
                                        }
                                    }
                                }
                            }
                        }
                    }
                    Ok(None) => break,
                    Err(e) => return Err(AppError::AiTimeout(format!("流式读取 Anthropic 失败: {e}"))),
                }
            }
        }
        "gemini" => {
            let api_key = security::get_provider_api_key(&provider.id)?
                .ok_or_else(|| AppError::Validation(format!("供应商「{}」尚未配置 API Key", provider.name)))?;
            let base = normalize_gemini_base(&provider.base_url);
            let url = format!("{base}/models/{}:streamGenerateContent?alt=sse&key={api_key}", provider.model);
            let contents: Vec<Value> = messages
                .iter()
                .map(|(r, c)| {
                    json!({
                        "role": if r == "assistant" { "model" } else { "user" },
                        "parts": [{ "text": c }]
                    })
                })
                .collect();
            let mut resp = client
                .post(&url)
                .json(&json!({
                    "systemInstruction": { "parts": [{ "text": system_prompt }] },
                    "contents": contents
                }))
                .send()
                .await
                .map_err(|e| AppError::AiTimeout(format!("请求 Gemini 流式接口失败: {e}")))?;
            let st = resp.status().as_u16();
            if st >= 400 {
                let err_txt = resp.text().await.unwrap_or_default();
                if is_content_filter_response(st, &err_txt) {
                    return Err(AppError::AiContentFiltered(
                        "Gemini 触发安全审查过滤，建议一键切换至本地 Ollama 私有模型".into(),
                    ));
                }
                return Err(AppError::AiTimeout(format!(
                    "Gemini 返回 HTTP {st}: {}",
                    err_txt.chars().take(180).collect::<String>()
                )));
            }
            while !cancel_flag.load(Ordering::Relaxed) {
                match resp.chunk().await {
                    Ok(Some(chunk)) => {
                        buffer.extend_from_slice(&chunk);
                        for line in drain_complete_lines(&mut buffer) {
                            let Some(data) = line.strip_prefix("data:").map(str::trim) else {
                                continue;
                            };
                            if let Ok(v) = serde_json::from_str::<Value>(data) {
                                if let Some(delta) = v["candidates"][0]["content"]["parts"][0]["text"].as_str() {
                                    if !delta.is_empty() {
                                        full_reply.push_str(delta);
                                        on_delta(delta);
                                    }
                                }
                            }
                        }
                    }
                    Ok(None) => break,
                    Err(e) => return Err(AppError::AiTimeout(format!("流式读取 Gemini 失败: {e}"))),
                }
            }
        }
        _ => {
            let api_key = security::get_provider_api_key(&provider.id)?
                .ok_or_else(|| {
                    AppError::Validation(format!(
                        "供应商「{}」尚未配置 API Key，请先填写并保存（将加密存于系统密钥链）",
                        provider.name
                    ))
                })?;
            let urls = normalize_openai_chat_urls(&provider.base_url);
            if urls.is_empty() {
                return Err(AppError::Validation("端点地址 (Base URL) 不能为空".into()));
            }
            let mut msg_list = vec![json!({ "role": "system", "content": system_prompt })];
            for (role, content) in messages {
                msg_list.push(json!({ "role": role, "content": content }));
            }
            let payload = build_openai_chat_payload(&provider.model, &msg_list, true, None);
            let mut active_resp = None;
            let mut last_status = 0u16;
            let mut last_err_text = String::new();
            let mut got_html = false;
            let mut should_fallback_non_stream = false;

            for (idx, url) in urls.iter().enumerate() {
                let has_next_url = idx + 1 < urls.len();
                let resp = client
                    .post(url)
                    .bearer_auth(&api_key)
                    .header("Accept", "text/event-stream")
                    .json(&payload)
                    .send()
                    .await
                    .map_err(|e| AppError::AiTimeout(format!("连接供应商流式接口失败: {e}")))?;
                let st = resp.status().as_u16();
                let ct = resp
                    .headers()
                    .get(reqwest::header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_string();
                if st < 400 {
                    if ct.to_lowercase().contains("text/html") {
                        got_html = true;
                        if has_next_url {
                            continue;
                        }
                        return Err(AppError::AiTimeout(
                            "流式端点返回了 HTML 网页而非事件流，请检查 Base URL（通常需包含 /v1）"
                                .into(),
                        ));
                    }
                    active_resp = Some(resp);
                    break;
                }
                let err_txt = resp.text().await.unwrap_or_default();
                if is_content_filter_response(st, &err_txt) {
                    return Err(AppError::AiContentFiltered(
                        "云端模型触发内容安全策略拒答，可一键切换至本地 Ollama 私有模型".into(),
                    ));
                }
                last_status = st;
                last_err_text = err_txt;
                if (st == 404 || st == 405) && has_next_url {
                    continue;
                }
                if is_retryable_status(st) || st == 400 || st == 404 {
                    should_fallback_non_stream = true;
                }
                break;
            }

            if active_resp.is_none() {
                if should_fallback_non_stream {
                    if is_retryable_status(last_status) {
                        tokio::time::sleep(Duration::from_millis(500)).await;
                    }
                    let fallback_reply = call_provider_messages_internal(
                        provider,
                        system_prompt,
                        messages,
                        None,
                        None,
                        0,
                    )
                    .await?;
                    if !fallback_reply.is_empty() {
                        on_delta(&fallback_reply);
                    }
                    return Ok(fallback_reply);
                }
                if last_status == 0 && got_html {
                    return Err(AppError::AiTimeout(
                        "流式端点返回了 HTML 网页而非事件流，请检查 Base URL（通常需包含 /v1）"
                            .into(),
                    ));
                }
                return Err(AppError::AiTimeout(format_http_error(
                    "API",
                    last_status,
                    &last_err_text,
                )));
            }

            let mut resp = active_resp.unwrap();
            let mut reasoning_buf = String::new();
            while !cancel_flag.load(Ordering::Relaxed) {
                match resp.chunk().await {
                    Ok(Some(chunk)) => {
                        buffer.extend_from_slice(&chunk);
                        for line in drain_complete_lines(&mut buffer) {
                            let data = if let Some(d) = line.strip_prefix("data:") {
                                d.trim()
                            } else {
                                continue;
                            };
                            if data == "[DONE]" {
                                break;
                            }
                            if let Ok(v) = serde_json::from_str::<Value>(data) {
                                if v["choices"][0]["finish_reason"].as_str() == Some("content_filter") {
                                    return Err(AppError::AiContentFiltered(
                                        "云端模型因内容审核中断输出，建议切换至本地 Ollama 模型".into(),
                                    ));
                                }
                                if let Some(delta) = v["choices"][0]["delta"]["content"]
                                    .as_str()
                                    .or_else(|| v["choices"][0]["message"]["content"].as_str())
                                {
                                    if !delta.is_empty() {
                                        full_reply.push_str(delta);
                                        on_delta(delta);
                                    }
                                } else if let Some(rc) =
                                    v["choices"][0]["delta"]["reasoning_content"].as_str()
                                {
                                    reasoning_buf.push_str(rc);
                                }
                            }
                        }
                    }
                    Ok(None) => break,
                    Err(e) => return Err(AppError::AiTimeout(format!("流式读取响应失败: {e}"))),
                }
            }
            if full_reply.trim().is_empty() && !reasoning_buf.trim().is_empty() {
                let text = reasoning_buf.trim().to_string();
                on_delta(&text);
                return Ok(text);
            }
        }
    }

    if full_reply.trim().is_empty() && !cancel_flag.load(Ordering::Relaxed) {
        let fallback_reply = call_provider_messages(provider, system_prompt, messages).await?;
        if !fallback_reply.is_empty() {
            on_delta(&fallback_reply);
        }
        return Ok(fallback_reply);
    }
    Ok(full_reply.trim().to_string())
}

fn infer_model_tags(model_id: &str) -> Vec<String> {
    let lower = model_id.to_lowercase();
    let mut tags = Vec::new();
    if lower.contains("reasoner")
        || lower.contains("-r1")
        || lower.contains("r1-")
        || lower.starts_with("o1")
        || lower.starts_with("o3")
        || lower.starts_with("o4")
        || lower.contains("thinking")
        || lower.contains("qwq")
        || lower.contains("claude-3-7")
        || lower.contains("claude-sonnet-4")
        || lower.contains("claude-opus-4")
        || lower.contains("gemini-2.5")
        || lower.contains("gpt-5")
        || lower.contains("gpt-6")
    {
        tags.push("推理".into());
    }
    if lower.contains("vision")
        || lower.contains("-vl")
        || lower.contains("4o")
        || lower.contains("gpt-5")
        || lower.contains("gpt-6")
        || lower.contains("claude-3")
        || lower.contains("claude-4")
        || lower.contains("gemini-1.5")
        || lower.contains("gemini-2")
        || lower.contains("pixtral")
    {
        tags.push("图片".into());
    }
    tags
}

fn dedup_and_sort_model_items(items: Vec<ProviderModelItemDto>) -> Vec<ProviderModelItemDto> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in items {
        let trimmed = item.id.trim().to_string();
        if trimmed.is_empty() || !seen.insert(trimmed.clone()) {
            continue;
        }
        out.push(ProviderModelItemDto {
            id: trimmed,
            owned_by: item.owned_by,
            context_window: item.context_window,
            tags: item.tags,
        });
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out.truncate(200);
    out
}

pub async fn probe_provider_models(
    _db: &Database,
    input: ProbeModelsInput,
) -> AppResult<Vec<ProviderModelItemDto>> {
    let base_url = input.base_url.trim().trim_end_matches('/').to_string();
    if base_url.is_empty() {
        return Err(AppError::Validation("端点地址 (Base URL) 不能为空".into()));
    }

    let resolved_key = match input.api_key.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(k) => Some(k.to_string()),
        None => match input.provider_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(pid) => security::get_provider_api_key(pid)?,
            None => None,
        },
    };

    let client = build_http_client(12)?;

    match input.protocol.as_str() {
        "ollama" => {
            let url = format!("{base_url}/api/tags");
            let resp = client
                .get(&url)
                .send()
                .await
                .map_err(|e| AppError::AiTimeout(format!("连接本地 Ollama 失败 ({url}): {e}")))?;
            if !resp.status().is_success() {
                return Err(AppError::AiTimeout(format!("Ollama 返回 HTTP {}", resp.status().as_u16())));
            }
            let body: Value = resp.json().await.map_err(|e| AppError::Internal(e.to_string()))?;
            let items: Vec<ProviderModelItemDto> = body["models"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|m| {
                            let id = m["name"].as_str()?.to_string();
                            let mut tags = infer_model_tags(&id);
                            if let Some(ps) = m["details"]["parameter_size"].as_str() {
                                if !ps.is_empty() {
                                    tags.push(ps.to_string());
                                }
                            }
                            Some(ProviderModelItemDto {
                                id,
                                owned_by: "ollama".into(),
                                context_window: None,
                                tags,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            Ok(dedup_and_sort_model_items(items))
        }
        "gemini" => {
            let api_key = resolved_key
                .ok_or_else(|| AppError::Validation("请先填写 Gemini API Key 再获取模型列表".into()))?;
            let base = normalize_gemini_base(&base_url);
            let url = format!("{base}/models?key={api_key}");
            let resp = client
                .get(&url)
                .send()
                .await
                .map_err(|e| AppError::AiTimeout(format!("拉取 Gemini 模型失败: {e}")))?;
            if !resp.status().is_success() {
                return Err(AppError::AiTimeout(format!("Gemini 返回 HTTP {}", resp.status().as_u16())));
            }
            let body: Value = resp.json().await.map_err(|e| AppError::Internal(e.to_string()))?;
            let items: Vec<ProviderModelItemDto> = body["models"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|m| {
                            let raw_name = m["name"].as_str()?;
                            let id = raw_name.trim_start_matches("models/").to_string();
                            let ctx = m["inputTokenLimit"].as_u64();
                            let tags = infer_model_tags(&id);
                            Some(ProviderModelItemDto {
                                id,
                                owned_by: "google".into(),
                                context_window: ctx,
                                tags,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            Ok(dedup_and_sort_model_items(items))
        }
        "anthropic" => {
            let api_key = resolved_key
                .ok_or_else(|| AppError::Validation("请先填写 Anthropic API Key 再获取模型列表".into()))?;
            let url = if base_url.ends_with("/v1") {
                format!("{base_url}/models")
            } else {
                format!("{base_url}/v1/models")
            };
            let resp = client
                .get(&url)
                .header("x-api-key", api_key)
                .header("anthropic-version", "2023-06-01")
                .send()
                .await
                .map_err(|e| AppError::AiTimeout(format!("连接 Anthropic 失败: {e}")))?;
            if !resp.status().is_success() {
                return Err(AppError::AiTimeout(format!("Anthropic 返回 HTTP {}", resp.status().as_u16())));
            }
            let body: Value = resp.json().await.map_err(|e| AppError::Internal(e.to_string()))?;
            let items: Vec<ProviderModelItemDto> = body["data"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|m| {
                            let id = m["id"].as_str()?.to_string();
                            let tags = infer_model_tags(&id);
                            Some(ProviderModelItemDto {
                                id,
                                owned_by: "anthropic".into(),
                                context_window: Some(200_000),
                                tags,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            Ok(dedup_and_sort_model_items(items))
        }
        _ => {
            let api_key = resolved_key
                .ok_or_else(|| AppError::Validation("请先填写 API Key 再获取模型列表".into()))?;
            let urls = normalize_openai_endpoint_urls(&base_url, "models");
            let mut last_err = String::new();
            let mut parsed_body: Option<Value> = None;

            for url in urls {
                let resp = match client.get(&url).bearer_auth(&api_key).send().await {
                    Ok(r) => r,
                    Err(e) => {
                        last_err = format!("拉取模型列表失败: {e}");
                        continue;
                    }
                };
                let status = resp.status().as_u16();
                let ct = resp
                    .headers()
                    .get(reqwest::header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_string();
                let text = match resp.text().await {
                    Ok(t) => t,
                    Err(e) => {
                        last_err = format!("读取模型列表响应失败: {e}");
                        continue;
                    }
                };
                if status >= 400 {
                    last_err = format!("鉴权或接口异常（HTTP {status}）");
                    continue;
                }
                if is_html_response(&ct, &text) {
                    last_err = "接口返回了网页 HTML 而非 JSON，请检查端点地址是否正确".into();
                    continue;
                }
                match serde_json::from_str::<Value>(&text) {
                    Ok(val) if val["data"].as_array().is_some() || val.as_array().is_some() => {
                        parsed_body = Some(val);
                        break;
                    }
                    Ok(_) => {
                        last_err = "模型列表响应缺少 data 数组".into();
                    }
                    Err(e) => {
                        last_err = format!("解析模型列表 JSON 失败: {e}");
                    }
                }
            }

            let body = parsed_body.ok_or_else(|| {
                AppError::AiTimeout(if last_err.is_empty() {
                    "无法从端点解析模型列表".into()
                } else {
                    last_err
                })
            })?;
            let model_arr = body["data"]
                .as_array()
                .or_else(|| body.as_array());
            let items: Vec<ProviderModelItemDto> = model_arr
                .map(|arr| {
                    arr.iter()
                        .filter_map(|m| {
                            let id = m["id"].as_str()?.to_string();
                            let owned_by = m["owned_by"]
                                .as_str()
                                .filter(|s| !s.trim().is_empty())
                                .map(String::from)
                                .unwrap_or_else(|| {
                                    id.split('/').next().unwrap_or("openai").to_string()
                                });
                            let ctx = m["context_length"]
                                .as_u64()
                                .or_else(|| m["context_window"].as_u64())
                                .or_else(|| m["max_context_length"].as_u64());
                            let tags = infer_model_tags(&id);
                            Some(ProviderModelItemDto {
                                id,
                                owned_by,
                                context_window: ctx,
                                tags,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            Ok(dedup_and_sort_model_items(items))
        }
    }
}

pub async fn fetch_provider_models(db: &Database, provider_id: &str) -> AppResult<Vec<String>> {
    let provider = get_provider_by_id(db, provider_id)?;
    let items = probe_provider_models(
        db,
        ProbeModelsInput {
            provider_id: Some(provider.id),
            protocol: provider.protocol,
            base_url: provider.base_url,
            api_key: None,
        },
    )
    .await?;
    Ok(items.into_iter().map(|m| m.id).collect())
}

async fn probe_provider_chat(provider: &AiProviderDto) -> AppResult<()> {
    call_provider_messages_internal(
        provider,
        "Reply with OK only.",
        &[("user".into(), "ping".into())],
        Some(12),
        Some(8),
        0,
    )
    .await?;
    Ok(())
}

pub async fn test_provider_connection(
    db: &Database,
    provider_id: &str,
) -> AppResult<ProviderTestResultDto> {
    let provider = get_provider_by_id(db, provider_id)?;
    let started = Instant::now();
    let res = fetch_provider_models(db, provider_id).await;

    let (ok, message, models) = match res {
        Ok(models) => {
            match probe_provider_chat(&provider).await {
                Ok(()) => {
                    let total_latency = started.elapsed().as_millis() as u64;
                    let msg = format!(
                        "「{}」连接成功（{} ms，模型 {} 对话可用，共发现 {} 个模型）",
                        provider.name,
                        total_latency,
                        provider.model,
                        models.len()
                    );
                    (true, msg, models)
                }
                Err(chat_err) => {
                    let msg = format!(
                        "「{}」端点可达（发现 {} 个模型），但当前模型「{}」对话测试失败：{}",
                        provider.name,
                        models.len(),
                        provider.model,
                        chat_err
                    );
                    (false, msg, models)
                }
            }
        }
        Err(err) => {
            // 部分中转站禁用了 GET /models 但 /chat/completions 可用，尝试发极简 ping
            if provider.protocol != "ollama" {
                if let Ok(()) = probe_provider_chat(&provider).await {
                    let ping_latency = started.elapsed().as_millis() as u64;
                    let _ = db.with_tx(|tx| {
                        tx.execute(
                            "UPDATE ai_providers SET last_latency_ms = ?1, last_test_ok = 1 WHERE id = ?2",
                            params![ping_latency as i64, provider_id],
                        )?;
                        Ok(())
                    });
                    return Ok(ProviderTestResultDto {
                        provider_id: provider_id.to_string(),
                        ok: true,
                        latency_ms: ping_latency,
                        message: format!("「{}」对话端点连通正常（{} ms）", provider.name, ping_latency),
                        models: vec![provider.model],
                    });
                }
            }
            (false, err.to_string(), Vec::new())
        }
    };

    let latency = started.elapsed().as_millis() as u64;
    let _ = db.with_tx(|tx| {
        tx.execute(
            "UPDATE ai_providers SET last_latency_ms = ?1, last_test_ok = ?2 WHERE id = ?3",
            params![latency as i64, if ok { 1 } else { 0 }, provider_id],
        )?;
        Ok(())
    });

    Ok(ProviderTestResultDto {
        provider_id: provider_id.to_string(),
        ok,
        latency_ms: latency,
        message,
        models,
    })
}

pub async fn test_ai_connection(db: &Database) -> AppResult<String> {
    let cfg = get_ai_config(db)?;
    if cfg.mode == "offline" {
        return Err(AppError::AiDisabled(
            "当前为「本地离线模式」，已物理阻断所有外部与本地 AI 请求".into(),
        ));
    }
    let active = get_active_provider(db)?.ok_or_else(|| {
        AppError::Validation("尚未激活任何 AI 供应商，请在设置中选择并激活".into())
    })?;
    let res = test_provider_connection(db, &active.id).await?;
    if !res.ok {
        return Err(AppError::AiTimeout(res.message));
    }
    Ok(res.message)
}

pub fn resolve_active_provider_for_runtime(db: &Database) -> AppResult<AiProviderDto> {
    let mode = db.with_conn(|conn| {
        Ok(vault_service::get_setting(conn, "ai_mode")?.unwrap_or_else(|| "offline".into()))
    })?;
    if mode == "offline" {
        return Err(AppError::AiDisabled(
            "当前处于「本地离线模式」，请在顶部切换供应商或到设置中启用 AI".into(),
        ));
    }
    if let Some(active) = get_active_provider(db)? {
        return Ok(active);
    }
    let cfg = get_ai_config(db)?;
    Ok(AiProviderDto {
        id: if mode == "local" {
            "prov_ollama".into()
        } else {
            "prov_openai".into()
        },
        name: if mode == "local" {
            "本地 Ollama".into()
        } else {
            "云端大模型".into()
        },
        vendor_preset: mode.clone(),
        protocol: if mode == "local" {
            "ollama".into()
        } else {
            "openai_compat".into()
        },
        base_url: if mode == "local" {
            cfg.local_ollama_url
        } else {
            cfg.cloud_base_url
        },
        model: if mode == "local" {
            cfg.local_model
        } else {
            cfg.cloud_model
        },
        embed_model: cfg.local_embed_model,
        selected_models: Vec::new(),
        is_active: true,
        enabled: true,
        has_api_key: cfg.has_cloud_api_key,
        last_latency_ms: None,
        last_test_ok: None,
        sort_order: 0,
    })
}

fn parse_candidates_from_llm_json(raw: &str) -> Vec<AiCandidateDto> {
    let cleaned = raw
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();

    let json_slice = if let (Some(s), Some(e)) = (cleaned.find('['), cleaned.rfind(']')) {
        &cleaned[s..=e]
    } else {
        cleaned
    };

    if let Ok(arr) = serde_json::from_str::<Vec<Value>>(json_slice) {
        let mut out = Vec::new();
        for item in arr {
            let Some(name) = item.get("name").and_then(|v| v.as_str()).map(str::trim) else {
                continue;
            };
            if name.is_empty() {
                continue;
            }
            let raw_type = item.get("type").and_then(|v| v.as_str()).unwrap_or("symbol");
            let etype = match raw_type {
                "person" | "location" | "symbol" => raw_type,
                _ => "symbol",
            };
            let conf = item
                .get("confidence")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.84)
                .clamp(0.1, 1.0);
            out.push(AiCandidateDto {
                name: name.to_string(),
                entity_type: etype.to_string(),
                type_label: type_label(etype).to_string(),
                confidence: conf,
            });
        }
        return out;
    }
    Vec::new()
}

pub async fn extract_entities_for_dream(
    db: &Database,
    dream_id: &str,
) -> AppResult<(Vec<AiCandidateDto>, Vec<EntityDto>)> {
    let provider = resolve_active_provider_for_runtime(db)?;

    let dream_text = db.with_conn(|conn| {
        let row: Option<(String, String)> = conn
            .query_row(
                "SELECT title, raw_content FROM dreams WHERE id = ?1",
                params![dream_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let (title, raw_content) =
            row.ok_or_else(|| AppError::Validation("未找到目标梦境".into()))?;
        Ok(format!("标题：{title}\n正文：{raw_content}"))
    })?;

    let system_prompt = "你是梦境档案世界观实体抽取助手。请从梦境文本中提取最重要的人物(person)、地点(location)、核心意象或物品(symbol)。仅返回纯 JSON 数组，不要额外解释，格式：[{\"name\":\"实体名\",\"type\":\"person|location|symbol\",\"confidence\":0.9}]，最多 5 个。";
    let reply =
        call_provider_messages(&provider, system_prompt, &[("user".into(), dream_text)]).await?;
    let candidates = parse_candidates_from_llm_json(&reply);
    if candidates.is_empty() {
        return Err(AppError::Validation(
            "模型未返回有效实体结构，请重试或手动添加实体".into(),
        ));
    }

    vault_service::save_ai_candidates_pending(db, dream_id, candidates)
}

pub async fn interpret_reply_for_dream(
    db: &Database,
    dream_id: &str,
    perspective: &str,
    user_message: &str,
) -> AppResult<Vec<AiChatMessageDto>> {
    let provider = resolve_active_provider_for_runtime(db)?;

    let (dream_context, mut existing_chat) = db.with_conn(|conn| {
        let row: Option<(String, String, i64, String)> = conn
            .query_row(
                "SELECT title, raw_content, lucidity_score, reality_anchor FROM dreams WHERE id = ?1",
                params![dream_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let (title, raw, lucidity, anchor) =
            row.ok_or_else(|| AppError::Validation("未找到目标梦境".into()))?;
        let chat_raw: Option<String> = conn
            .query_row(
                "SELECT content_or_path FROM ai_artifacts WHERE dream_id = ?1 AND artifact_type = 'qa_interpret' LIMIT 1",
                params![dream_id],
                |r| r.get(0),
            )
            .optional()?;
        let chats: Vec<AiChatMessageDto> = chat_raw
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Ok((
            format!("梦境标题：{title}\n清醒度：{lucidity}/5\n现实锚点：{anchor}\n梦境正文：\n{raw}"),
            chats,
        ))
    })?;

    let perspective_desc = match perspective {
        "continuity" => "连续梦世界观推演者：关注梦境之间重复出现的角色、地点规则与世界设定延展。",
        "folklore" => "意象与符号解读者：从神话原型、跨文化意象与情绪象征角度温和启发，不做绝对断言。",
        _ => "温和的心理学与情绪追问向导：结合现实压力与感官细节提出 1~2 个有深度的自我觉察追问，不给武断贴标签。",
    };
    let system_prompt = format!(
        "你是 Dream Atlas 的梦境对话助手，当前视角：{perspective_desc}\n以下是用户本场梦境档案：\n{dream_context}"
    );
    let ai_reply = call_provider_messages(
        &provider,
        &system_prompt,
        &[("user".into(), user_message.to_string())],
    )
    .await?;

    let now = Utc::now().to_rfc3339();
    existing_chat.push(AiChatMessageDto {
        role: "user".into(),
        text: user_message.to_string(),
        perspective: Some(perspective.to_string()),
        ts: now.clone(),
    });
    existing_chat.push(AiChatMessageDto {
        role: "ai".into(),
        text: ai_reply,
        perspective: Some(perspective.to_string()),
        ts: now.clone(),
    });

    db.with_tx(|tx| {
        let chat_json = serde_json::to_string(&existing_chat)?;
        tx.execute(
            "DELETE FROM ai_artifacts WHERE dream_id = ?1 AND artifact_type = 'qa_interpret'",
            params![dream_id],
        )?;
        tx.execute(
            "INSERT INTO ai_artifacts(id, dream_id, series_id, artifact_type, perspective, title, content_or_path, model_name, ai_mode, created_at, updated_at)
             VALUES (?1, ?2, NULL, 'qa_interpret', ?3, '追问解梦对话', ?4, ?5, ?6, ?7, ?8)",
            params![
                format!("art_{dream_id}_chat"),
                dream_id,
                perspective,
                chat_json,
                provider.model,
                if provider.protocol == "ollama" { "local" } else { "cloud" },
                now,
                now
            ],
        )?;
        Ok(())
    })?;

    if provider.protocol == "ollama" || provider.protocol == "openai_compat" {
        let _ = try_update_dream_embedding(db, &provider, dream_id, &dream_context).await;
    }

    Ok(existing_chat)
}

fn cosine_similarity(a: &[f32], b: &[f32]) -> f64 {
    if a.is_empty() || a.len() != b.len() {
        return 0.0;
    }
    let mut dot = 0.0f64;
    let mut norm_a = 0.0f64;
    let mut norm_b = 0.0f64;
    for (&x, &y) in a.iter().zip(b.iter()) {
        let xf = x as f64;
        let yf = y as f64;
        dot += xf * yf;
        norm_a += xf * xf;
        norm_b += yf * yf;
    }
    let denom = norm_a.sqrt() * norm_b.sqrt();
    if denom <= 1e-12 {
        0.0
    } else {
        (dot / denom).clamp(-1.0, 1.0)
    }
}

fn floats_to_le_bytes(floats: &[f32]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(floats.len() * 4);
    for &f in floats {
        bytes.extend_from_slice(&f.to_le_bytes());
    }
    bytes
}

fn le_bytes_to_floats(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect()
}

pub async fn embed_text_with_provider(
    provider: &AiProviderDto,
    text: &str,
) -> AppResult<(String, Vec<f32>)> {
    let clean = text.trim();
    if clean.is_empty() {
        return Err(AppError::Validation("向量化文本不能为空".into()));
    }
    let client = build_http_client(20)?;
    match provider.protocol.as_str() {
        "ollama" => {
            let embed_model = if provider.embed_model.trim().is_empty() {
                "nomic-embed-text"
            } else {
                provider.embed_model.trim()
            };
            let url = format!("{}/api/embeddings", provider.base_url.trim_end_matches('/'));
            let resp = client
                .post(&url)
                .json(&json!({ "model": embed_model, "prompt": clean }))
                .send()
                .await
                .map_err(|e| AppError::AiTimeout(format!("Ollama 向量化请求失败: {e}")))?;
            if !resp.status().is_success() {
                return Err(AppError::AiTimeout(format!("Ollama /api/embeddings HTTP {}", resp.status().as_u16())));
            }
            let val: Value = resp.json().await.map_err(|e| AppError::Internal(e.to_string()))?;
            let floats: Vec<f32> = val["embedding"]
                .as_array()
                .ok_or_else(|| AppError::Internal("Ollama 向量响应缺少 embedding".into()))?
                .iter()
                .filter_map(|v| v.as_f64().map(|f| f as f32))
                .collect();
            if floats.is_empty() {
                return Err(AppError::Internal("Ollama 返回空向量".into()));
            }
            Ok((embed_model.to_string(), floats))
        }
        "openai_compat" => {
            let api_key = security::get_provider_api_key(&provider.id)?
                .ok_or_else(|| AppError::Validation("当前供应商未配置 API Key，无法构建云端向量索引".into()))?;
            let embed_model = if provider.embed_model.trim().is_empty() {
                "text-embedding-3-small"
            } else {
                provider.embed_model.trim()
            };
            let urls = normalize_openai_endpoint_urls(&provider.base_url, "embeddings");
            let mut last_err = String::new();
            let mut parsed_val: Option<Value> = None;

            for url in urls {
                let resp = match client
                    .post(&url)
                    .bearer_auth(&api_key)
                    .json(&json!({ "model": embed_model, "input": clean }))
                    .send()
                    .await
                {
                    Ok(r) => r,
                    Err(e) => {
                        last_err = format!("云端向量化请求失败: {e}");
                        continue;
                    }
                };
                let status = resp.status().as_u16();
                let ct = resp
                    .headers()
                    .get(reqwest::header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_string();
                let text = match resp.text().await {
                    Ok(t) => t,
                    Err(e) => {
                        last_err = format!("读取 Embeddings 响应失败: {e}");
                        continue;
                    }
                };
                if status >= 400 {
                    last_err = format!("Embeddings 接口返回 HTTP {status}");
                    continue;
                }
                if is_html_response(&ct, &text) {
                    last_err = "Embeddings 端点返回了 HTML 网页而非 JSON".into();
                    continue;
                }
                if let Ok(v) = serde_json::from_str::<Value>(&text) {
                    parsed_val = Some(v);
                    break;
                }
            }

            let val = parsed_val.ok_or_else(|| {
                AppError::AiTimeout(if last_err.is_empty() {
                    "云端向量化请求失败".into()
                } else {
                    last_err
                })
            })?;
            let floats: Vec<f32> = val["data"][0]["embedding"]
                .as_array()
                .ok_or_else(|| AppError::Internal("Embeddings 响应缺少 data[0].embedding".into()))?
                .iter()
                .filter_map(|v| v.as_f64().map(|f| f as f32))
                .collect();
            if floats.is_empty() {
                return Err(AppError::Internal("Embeddings 返回空向量".into()));
            }
            Ok((embed_model.to_string(), floats))
        }
        _ => Err(AppError::Validation("当前协议不支持通用 Embeddings 接口，请切至 Ollama 或 OpenAI 兼容供应商".into())),
    }
}

pub fn store_dream_vector(
    db: &Database,
    dream_id: &str,
    model_name: &str,
    floats: &[f32],
    text: &str,
) -> AppResult<()> {
    let bytes = floats_to_le_bytes(floats);
    let hash = vault_service::sha256_hex(text.as_bytes());
    let now = Utc::now().to_rfc3339();
    let vec_ok = db.sqlite_vec_enabled();

    db.with_tx(|tx| {
        tx.execute(
            "INSERT INTO dream_vectors(dream_id, model_name, dim, vector_blob, content_hash, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(dream_id) DO UPDATE SET
               model_name = excluded.model_name,
               dim = excluded.dim,
               vector_blob = excluded.vector_blob,
               content_hash = excluded.content_hash,
               updated_at = excluded.updated_at",
            params![dream_id, model_name, floats.len() as i64, bytes, hash, now],
        )?;
        if vec_ok && floats.len() == 768 {
            let _ = tx.execute("DELETE FROM dream_embeddings WHERE dream_id = ?1", params![dream_id]);
            let _ = tx.execute(
                "INSERT INTO dream_embeddings(dream_id, embedding, model_name, content_hash, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![dream_id, bytes, model_name, hash, now],
            );
        }
        Ok(())
    })
}

async fn try_update_dream_embedding(
    db: &Database,
    provider: &AiProviderDto,
    dream_id: &str,
    text: &str,
) -> AppResult<()> {
    let (model_name, floats) = embed_text_with_provider(provider, text).await?;
    store_dream_vector(db, dream_id, &model_name, &floats, text)
}

pub(crate) fn is_embedding_model_id(id: &str) -> bool {
    let lower = id.trim().to_lowercase();
    lower.contains("embed")
        || lower.contains("bge-")
        || lower.contains("bge/")
        || lower.contains("/bge")
        || lower.contains("m3e")
        || lower.contains("e5-")
        || lower.contains("gte-")
}

pub fn set_active_provider_embed_model(db: &Database, embed_model: &str) -> AppResult<AiProviderDto> {
    let clean = embed_model.trim();
    if clean.is_empty() {
        return Err(AppError::Validation("向量模型名称不能为空".into()));
    }
    let active = get_active_provider(db)?.ok_or_else(|| {
        AppError::Validation("尚未配置或激活 AI 供应商，请先在供应商管理中心配置".into())
    })?;
    let now = Utc::now().to_rfc3339();
    db.with_tx(|tx| {
        tx.execute(
            "UPDATE ai_providers SET embed_model = ?1, updated_at = ?2 WHERE id = ?3",
            params![clean, now, active.id],
        )?;
        Ok(())
    })?;
    get_provider_by_id(db, &active.id)
}

pub async fn probe_embedding_capabilities(db: &Database) -> AppResult<EmbedProbeResultDto> {
    let mode = db.with_conn(|conn| {
        Ok(vault_service::get_setting(conn, "ai_mode")?.unwrap_or_else(|| "offline".into()))
    })?;
    if mode == "offline" {
        return Ok(EmbedProbeResultDto {
            supported: false,
            provider_name: "离线静默模式".into(),
            protocol: "offline".into(),
            current_embed_model: String::new(),
            available_models: Vec::new(),
            tested_model: String::new(),
            dim: None,
            message: "当前处于严格离线模式。软件内置的 FTS5 + jieba 搜索与实体重合推荐可继续 100% 本地使用；若要启用语义向量，请先切换到云端供应商或本地 Ollama。".into(),
        });
    }

    let provider = resolve_active_provider_for_runtime(db)?;
    if provider.protocol != "ollama" && provider.protocol != "openai_compat" {
        return Ok(EmbedProbeResultDto {
            supported: false,
            provider_name: provider.name,
            protocol: provider.protocol,
            current_embed_model: provider.embed_model,
            available_models: Vec::new(),
            tested_model: String::new(),
            dim: None,
            message: "当前协议暂不支持通用 Embeddings 接口；请启用本地 Ollama（nomic-embed-text）或 OpenAI 兼容供应商 / 中转站。".into(),
        });
    }

    let fetched = probe_provider_models(
        db,
        ProbeModelsInput {
            provider_id: Some(provider.id.clone()),
            protocol: provider.protocol.clone(),
            base_url: provider.base_url.clone(),
            api_key: None,
        },
    )
    .await
    .unwrap_or_default();

    let available_models: Vec<String> = fetched
        .into_iter()
        .map(|m| m.id)
        .filter(|id| is_embedding_model_id(id))
        .collect();

    let cur_embed = provider.embed_model.trim().to_string();
    let default_embed = if provider.protocol == "ollama" {
        "nomic-embed-text".to_string()
    } else {
        "text-embedding-3-small".to_string()
    };

    let tested_model = if !cur_embed.is_empty()
        && (available_models.is_empty()
            || available_models.iter().any(|m| m.eq_ignore_ascii_case(&cur_embed)))
    {
        cur_embed.clone()
    } else if available_models
        .iter()
        .any(|m| m.eq_ignore_ascii_case("text-embedding-3-small"))
    {
        "text-embedding-3-small".into()
    } else if let Some(first) = available_models.first() {
        first.clone()
    } else {
        default_embed
    };

    let mut test_provider = provider.clone();
    test_provider.embed_model = tested_model.clone();

    match embed_text_with_provider(&test_provider, "dream atlas vector probe").await {
        Ok((used_model, floats)) => {
            let _ = set_active_provider_embed_model(db, &used_model);
            Ok(EmbedProbeResultDto {
                supported: true,
                provider_name: provider.name,
                protocol: provider.protocol,
                current_embed_model: used_model.clone(),
                available_models: if available_models.is_empty() {
                    vec![used_model.clone()]
                } else {
                    available_models
                },
                tested_model: used_model.clone(),
                dim: Some(floats.len()),
                message: format!(
                    "检测通过！向量模型「{used_model}」可用（维度 {}），已自动设为当前向量模型。",
                    floats.len()
                ),
            })
        }
        Err(err) => {
            let msg = if available_models.is_empty() {
                format!(
                    "供应商「{}」暂未探测到可用的向量模型（{err}）。不影响正常记梦、全文检索与 Agent 对话。",
                    provider.name
                )
            } else {
                format!(
                    "在供应商「{}」中发现 {} 个候选向量模型，但「{}」暂不可用（{err}）；你可在下方下拉框改选其他候选模型后再试。",
                    provider.name,
                    available_models.len(),
                    tested_model
                )
            };
            Ok(EmbedProbeResultDto {
                supported: false,
                provider_name: provider.name,
                protocol: provider.protocol,
                current_embed_model: provider.embed_model,
                available_models,
                tested_model,
                dim: None,
                message: msg,
            })
        }
    }
}

pub fn get_vector_status(db: &Database) -> AppResult<VectorIndexStatusDto> {
    db.with_conn(|conn| {
        let total_dreams: usize = conn.query_row("SELECT COUNT(*) FROM dreams", [], |r| r.get::<_, i64>(0))? as usize;
        let indexed_count: usize =
            conn.query_row("SELECT COUNT(*) FROM dream_vectors", [], |r| r.get::<_, i64>(0))? as usize;
        let model_name: String = conn
            .query_row("SELECT model_name FROM dream_vectors ORDER BY updated_at DESC LIMIT 1", [], |r| r.get(0))
            .optional()?
            .unwrap_or_default();
        Ok(VectorIndexStatusDto {
            total_dreams,
            indexed_count,
            model_name,
            sqlite_vec_enabled: db.sqlite_vec_enabled(),
        })
    })
}

pub async fn rebuild_all_embeddings(db: &Database) -> AppResult<VectorIndexStatusDto> {
    let provider = resolve_active_provider_for_runtime(db)?;
    let vault = vault_service::load_vault_state(db)?;
    let total = vault.dreams.len();
    let mut used_model = String::new();

    for d in &vault.dreams {
        let text = format!("{}\n{}", d.title, d.raw_content);
        if text.trim().is_empty() {
            continue;
        }
        let (model_name, floats) = embed_text_with_provider(&provider, &text).await?;
        used_model = model_name.clone();
        store_dream_vector(db, &d.id, &model_name, &floats, &text)?;
    }

    let mut status = get_vector_status(db)?;
    if status.model_name.is_empty() {
        status.model_name = used_model;
    }
    status.total_dreams = total;
    Ok(status)
}

pub fn search_semantic_dream_ids_by_vec(
    db: &Database,
    query_vec: &[f32],
    exclude_dream_id: Option<&str>,
    limit: usize,
) -> AppResult<Vec<(String, f64)>> {
    let rows: Vec<(String, Vec<u8>)> = db.with_conn(|conn| {
        let mut stmt = conn.prepare("SELECT dream_id, vector_blob FROM dream_vectors")?;
        let collected = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(collected)
    })?;

    let mut scored: Vec<(String, f64)> = rows
        .into_iter()
        .filter(|(id, _)| exclude_dream_id.map_or(true, |ex| ex != id))
        .filter_map(|(id, blob)| {
            let vec = le_bytes_to_floats(&blob);
            if vec.len() != query_vec.len() {
                return None;
            }
            let sim = cosine_similarity(query_vec, &vec);
            if sim > 0.25 {
                Some((id, sim))
            } else {
                None
            }
        })
        .collect();

    scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    scored.truncate(limit);
    Ok(scored)
}

pub async fn search_semantic_dream_ids_by_text(
    db: &Database,
    query: &str,
    limit: usize,
) -> AppResult<Vec<(String, f64)>> {
    let has_vecs = get_vector_status(db).map(|s| s.indexed_count > 0).unwrap_or(false);
    if !has_vecs || query.trim().is_empty() {
        return Ok(Vec::new());
    }
    let provider = resolve_active_provider_for_runtime(db)?;
    let (_, q_vec) = embed_text_with_provider(&provider, query).await?;
    search_semantic_dream_ids_by_vec(db, &q_vec, None, limit)
}

pub fn find_similar_dreams_hybrid(
    db: &Database,
    dream_id: &str,
    limit: usize,
) -> AppResult<Vec<SimilarDreamDto>> {
    let vault = vault_service::load_vault_state(db)?;
    let Some(target) = vault.dreams.iter().find(|d| d.id == dream_id) else {
        return Ok(Vec::new());
    };
    let ent_map: HashMap<String, String> = vault
        .entities
        .iter()
        .map(|e| (e.id.clone(), e.name.clone()))
        .collect();

    let target_vec: Option<Vec<f32>> = db.with_conn(|conn| {
        conn.query_row(
            "SELECT vector_blob FROM dream_vectors WHERE dream_id = ?1",
            params![dream_id],
            |r| r.get::<_, Vec<u8>>(0),
        )
        .optional()
        .map(|opt| opt.map(|b| le_bytes_to_floats(&b)))
        .map_err(AppError::from)
    })?;

    let vec_scores: HashMap<String, f64> = if let Some(ref qv) = target_vec {
        search_semantic_dream_ids_by_vec(db, qv, Some(dream_id), limit.saturating_mul(2))?
            .into_iter()
            .collect()
    } else {
        HashMap::new()
    };

    let target_ents: HashSet<&String> = target.confirmed_entity_ids.iter().collect();
    let mut results: Vec<SimilarDreamDto> = Vec::new();

    for cand in &vault.dreams {
        if cand.id == dream_id {
            continue;
        }
        let shared_names: Vec<String> = cand
            .confirmed_entity_ids
            .iter()
            .filter(|id| target_ents.contains(id))
            .filter_map(|id| ent_map.get(id).cloned())
            .collect();

        let same_type = if cand.dream_type == target.dream_type { 12.0 } else { 0.0 };
        let overlap_score = (shared_names.len() as f64) * 26.0 + same_type;
        let sem_sim = vec_scores.get(&cand.id).copied().unwrap_or(0.0);
        let sem_pct = sem_sim * 100.0;

        let (final_score, kind) = if sem_pct > 0.0 && !shared_names.is_empty() {
            ((sem_pct * 0.6 + overlap_score.min(100.0) * 0.4).round() as i64, "hybrid")
        } else if sem_pct > 0.0 {
            (sem_pct.round() as i64, "semantic")
        } else if overlap_score >= 20.0 {
            (overlap_score.min(96.0).round() as i64, "entity")
        } else {
            continue;
        };

        if final_score >= 25 {
            results.push(SimilarDreamDto {
                dream_id: cand.id.clone(),
                score: final_score.clamp(25, 99),
                match_kind: kind.into(),
                shared_names,
            });
        }
    }

    results.sort_by(|a, b| b.score.cmp(&a.score));
    results.truncate(limit);
    Ok(results)
}

pub async fn generate_story_branch(
    db: &Database,
    input: StoryBranchInput,
) -> AppResult<StoryBranchResultDto> {
    let provider = resolve_active_provider_for_runtime(db)?;
    let vault = vault_service::load_vault_state(db)?;
    let dream = vault
        .dreams
        .iter()
        .find(|d| d.id == input.dream_id)
        .ok_or_else(|| AppError::Validation("未找到指定梦境".into()))?;
    let series_note = dream
        .series_id
        .as_deref()
        .and_then(|sid| vault.series.iter().find(|s| s.id == sid))
        .map(|s| format!("《{}》({})", s.name, s.world_setting))
        .unwrap_or_else(|| "独立梦境".into());

    let sys = "你是 Dream Atlas「如果当时没醒来」交互式梦境剧场编剧。根据原梦境画面、感官与连续剧集世界观，续写一段极具画面感的下一幕，并给出 3 个不同自由意志走向的短选项（每个选项 10~20 字）。请只返回严格 JSON：{\"beat\":\"下一幕正文(120~200字)\",\"choices\":[\"选项1\",\"选项2\",\"选项3\"],\"isEnding\":false}";

    let history_txt = if input.history_beats.is_empty() {
        "尚未开始续写（这是第一轮分支入口）".to_string()
    } else {
        input.history_beats.join("\n---\n")
    };
    let action_txt = input
        .chosen_action
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("沿着梦醒前的瞬间继续留在梦里");

    let user_msg = format!(
        "【原梦标题】{}\n【连续剧集】{}\n【清醒度】{}/5\n【原梦内容】{}\n【已演绎片段】\n{}\n【用户选择的行动】{}",
        dream.title,
        series_note,
        dream.lucidity_score,
        dream.raw_content,
        history_txt,
        action_txt
    );

    let raw = call_provider_messages(&provider, sys, &[("user".into(), user_msg)]).await?;
    let cleaned = raw
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();

    if let Ok(v) = serde_json::from_str::<Value>(cleaned) {
        let beat = v["beat"].as_str().unwrap_or(cleaned).trim().to_string();
        let choices: Vec<String> = v["choices"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                    .filter(|s| !s.is_empty())
                    .take(3)
                    .collect()
            })
            .unwrap_or_default();
        let is_ending = v["isEnding"].as_bool().unwrap_or(choices.is_empty());
        return Ok(StoryBranchResultDto {
            beat,
            choices,
            is_ending,
            provider_name: provider.name,
        });
    }

    Ok(StoryBranchResultDto {
        beat: raw.trim().to_string(),
        choices: if input.history_beats.len() >= 2 {
            Vec::new()
        } else {
            vec![
                "靠近画面里最反常的细节触摸确认".into(),
                "试图呼喊梦里同伴的名字".into(),
                "运用清醒梦视角升空俯瞰全局".into(),
            ]
        },
        is_ending: input.history_beats.len() >= 2,
        provider_name: provider.name,
    })
}

fn build_offline_storyboard(dream: &DreamRecordDto) -> StoryboardResultDto {
    let title = if dream.title.trim().is_empty() {
        "未命名梦境".to_string()
    } else {
        dream.title.trim().to_string()
    };

    let chunks: Vec<String> = if !dream.acts.is_empty() {
        dream
            .acts
            .iter()
            .map(|a| format!("{}：{}", a.title, a.content))
            .collect()
    } else {
        dream
            .raw_content
            .split(['。', '！', '？', '\n'])
            .map(str::trim)
            .filter(|s| s.chars().count() >= 4)
            .take(5)
            .map(String::from)
            .collect()
    };

    let shots = ["远景建立", "中景推近", "主观视角", "特写细节", "逆光定格"];
    let raw_panels = if chunks.is_empty() {
        vec![dream.raw_content.clone()]
    } else {
        chunks
    };

    let panels: Vec<StoryboardPanelDto> = raw_panels
        .into_iter()
        .take(5)
        .enumerate()
        .map(|(idx, line)| StoryboardPanelDto {
            panel_no: idx + 1,
            shot: shots[idx % shots.len()].into(),
            visual_prompt: format!("Cinematic dreamscape, {}, mood: {}", line, dream.dream_type),
            narration: line,
            mood: if dream.emotion_tags.is_empty() {
                dream.dream_type.clone()
            } else {
                dream.emotion_tags.join(" / ")
            },
        })
        .collect();

    let mut md = format!("# 《{title}》4 格漫画分镜脚本\n\n");
    for p in &panels {
        md.push_str(&format!(
            "### 第 {} 镜 · [{}]\n- **画面**：{}\n- **旁白/对白**：{}\n- **氛围情绪**：{}\n\n",
            p.panel_no, p.shot, p.visual_prompt, p.narration, p.mood
        ));
    }

    StoryboardResultDto {
        title,
        source: "offline_template".into(),
        panels,
        markdown: md,
    }
}

pub async fn generate_storyboard(db: &Database, dream_id: &str) -> AppResult<StoryboardResultDto> {
    let vault = vault_service::load_vault_state(db)?;
    let dream = vault
        .dreams
        .iter()
        .find(|d| d.id == dream_id)
        .ok_or_else(|| AppError::Validation("未找到指定梦境".into()))?;

    let Ok(provider) = resolve_active_provider_for_runtime(db) else {
        return Ok(build_offline_storyboard(dream));
    };

    let sys = "你是影视与漫画分镜师，请把梦境拆解为 4~5 格电影感分镜。只输出严格 JSON 数组：[{\"panelNo\":1,\"shot\":\"远景/特写\",\"visualPrompt\":\"画面视觉描述\",\"narration\":\"旁白或短台词\",\"mood\":\"色彩与情绪\"}]";
    let prompt = format!("标题：{}\n正文：{}", dream.title, dream.raw_content);
    let Ok(raw) = call_provider_messages(&provider, sys, &[("user".into(), prompt)]).await else {
        return Ok(build_offline_storyboard(dream));
    };

    let cleaned = raw
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();

    if let Ok(arr) = serde_json::from_str::<Vec<Value>>(cleaned) {
        let mut panels = Vec::new();
        for (i, item) in arr.into_iter().enumerate() {
            panels.push(StoryboardPanelDto {
                panel_no: item["panelNo"].as_u64().map(|n| n as usize).unwrap_or(i + 1),
                shot: item["shot"].as_str().unwrap_or("中景").to_string(),
                visual_prompt: item["visualPrompt"].as_str().unwrap_or("").to_string(),
                narration: item["narration"].as_str().unwrap_or("").to_string(),
                mood: item["mood"].as_str().unwrap_or("星夜氛围").to_string(),
            });
        }
        if !panels.is_empty() {
            let title = if dream.title.trim().is_empty() {
                "未命名梦境".to_string()
            } else {
                dream.title.trim().to_string()
            };
            let mut md = format!("# 《{title}》分镜脚本（{}）\n\n", provider.name);
            for p in &panels {
                md.push_str(&format!(
                    "### 第 {} 镜 · [{}]\n- **画面**：{}\n- **旁白/对白**：{}\n- **氛围**：{}\n\n",
                    p.panel_no, p.shot, p.visual_prompt, p.narration, p.mood
                ));
            }
            return Ok(StoryboardResultDto {
                title,
                source: format!("ai:{}", provider.name),
                panels,
                markdown: md,
            });
        }
    }

    Ok(build_offline_storyboard(dream))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offline_mode_hard_blocks_ai_without_network() {
        let db = Database::open_in_memory().unwrap();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let err = rt
            .block_on(extract_entities_for_dream(&db, "d1"))
            .unwrap_err();
        let payload = err.into_payload();
        assert_eq!(payload.code, "ERR_AI_DISABLED");
        assert_eq!(payload.fallback_action.as_deref(), Some("switch_local_ai"));
    }

    #[test]
    fn cc_switch_provider_activation_maintains_single_active() {
        let db = Database::open_in_memory().unwrap();
        let initial = list_providers(&db).unwrap();
        assert!(initial.len() >= 4);
        assert_eq!(initial.iter().filter(|p| p.is_active).count(), 1);

        let updated = activate_provider(&db, "prov_deepseek").unwrap();
        let active: Vec<&AiProviderDto> = updated.iter().filter(|p| p.is_active).collect();
        assert_eq!(active.len(), 1);
        assert_eq!(active[0].id, "prov_deepseek");
        assert_eq!(get_ai_config(&db).unwrap().mode, "cloud");

        let back = activate_provider(&db, "prov_ollama").unwrap();
        assert_eq!(back.iter().find(|p| p.is_active).unwrap().id, "prov_ollama");
        assert_eq!(get_ai_config(&db).unwrap().mode, "local");
    }

    #[test]
    fn provider_selected_models_round_trips_and_deduplicates() {
        let db = Database::open_in_memory().unwrap();
        let saved = upsert_provider(
            &db,
            AiProviderSaveInput {
                id: Some("prov_deepseek".into()),
                name: "DeepSeek 官方".into(),
                vendor_preset: "deepseek".into(),
                protocol: "openai_compat".into(),
                base_url: "https://api.deepseek.com/v1".into(),
                model: "deepseek-chat".into(),
                embed_model: None,
                selected_models: Some(vec![
                    "deepseek-chat".into(),
                    "deepseek-reasoner".into(),
                    "deepseek-chat".into(),
                ]),
                api_key: None,
                clear_api_key: None,
                activate: Some(false),
            },
        )
        .unwrap();
        let ds = saved.iter().find(|p| p.id == "prov_deepseek").unwrap();
        assert_eq!(
            ds.selected_models,
            vec!["deepseek-chat".to_string(), "deepseek-reasoner".to_string()]
        );
    }

    #[test]
    fn dream_vector_cosine_recall_finds_nearest_neighbor() {
        let db = Database::open_in_memory().unwrap();
        store_dream_vector(&db, "d1", "test-embed", &[1.0, 0.0, 0.0], "glass station").unwrap();
        store_dream_vector(&db, "d2", "test-embed", &[0.95, 0.05, 0.0], "transparent platform").unwrap();
        store_dream_vector(&db, "d3", "test-embed", &[0.0, 1.0, 0.0], "totally unrelated forest").unwrap();

        let status = get_vector_status(&db).unwrap();
        assert_eq!(status.indexed_count, 3);

        let hits = find_similar_dreams_hybrid(&db, "d1", 5).unwrap();
        assert!(!hits.is_empty());
        assert_eq!(hits[0].dream_id, "d2");
        assert!(hits[0].score >= 95);
    }

    #[test]
    fn openai_chat_url_normalization_and_reasoning_detection() {
        assert_eq!(
            normalize_openai_chat_urls("https://relay-test.example.com/"),
            vec![
                "https://relay-test.example.com/v1/chat/completions".to_string(),
                "https://relay-test.example.com/chat/completions".to_string(),
            ]
        );
        assert_eq!(
            normalize_openai_endpoint_urls("https://relay-test.example.com/", "models"),
            vec![
                "https://relay-test.example.com/v1/models".to_string(),
                "https://relay-test.example.com/models".to_string(),
            ]
        );
        assert_eq!(
            normalize_openai_chat_urls("https://api.openai.com/v1/"),
            vec!["https://api.openai.com/v1/chat/completions".to_string()]
        );
        assert_eq!(
            normalize_openai_chat_urls("https://relay.example.com/v1/chat/completions"),
            vec!["https://relay.example.com/v1/chat/completions".to_string()]
        );
        assert!(is_html_response("text/html; charset=utf-8", "<!doctype html>"));
        assert!(!is_html_response("application/json", "{\"data\":[]}"));

        assert!(is_reasoning_model("gpt-6.2-sol"));
        assert!(is_reasoning_model("o3-mini"));
        assert!(!is_reasoning_model("deepseek-chat"));

        let reasoning_payload = build_openai_chat_payload("gpt-6.2-sol", &[], true, None);
        assert!(reasoning_payload.get("temperature").is_none());
        assert_eq!(reasoning_payload["stream"], json!(true));

        let standard_payload = build_openai_chat_payload("deepseek-chat", &[], true, None);
        assert_eq!(standard_payload["temperature"], json!(0.45));
    }

    #[test]
    fn embedding_model_filter_identifies_relay_and_ollama_models() {
        assert!(is_embedding_model_id("snowflake/arctic-embed-l"));
        assert!(is_embedding_model_id("nvidia/embed-qa-4"));
        assert!(is_embedding_model_id("nomic-embed-text:latest"));
        assert!(is_embedding_model_id("BAAI/bge-m3"));
        assert!(is_embedding_model_id("text-embedding-3-small"));
        assert!(!is_embedding_model_id("deepseek-v4-flash"));
        assert!(!is_embedding_model_id("gpt-4o"));
    }
}
