use super::embeddings::try_update_dream_embedding;
use super::providers::resolve_active_provider_for_runtime;
use super::type_label;
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{AiCandidateDto, AiChatMessageDto, AiProviderDto, EntityDto};
use crate::services::{security, vault_service};
use chrono::Utc;
use reqwest::Client;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, OnceLock,
};
use std::time::Duration;

pub(super) fn shared_http_client() -> AppResult<&'static Client> {
    static CLIENT: OnceLock<Result<Client, String>> = OnceLock::new();
    let res = CLIENT.get_or_init(|| {
        Client::builder()
            .user_agent("DreamAtlas/1.0")
            .connect_timeout(Duration::from_secs(15))
            .pool_max_idle_per_host(8)
            .pool_idle_timeout(Duration::from_secs(90))
            .build()
            .map_err(|e| e.to_string())
    });
    res.as_ref()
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

pub(super) fn normalize_gemini_base(base_url: &str) -> String {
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

pub(super) fn normalize_openai_chat_urls(base_url: &str) -> Vec<String> {
    normalize_openai_endpoint_urls(base_url, "chat/completions")
}

pub(super) fn is_html_response(content_type: &str, body_preview: &str) -> bool {
    content_type.to_lowercase().contains("text/html") || body_preview.trim_start().starts_with('<')
}

pub(super) fn is_reasoning_model(model: &str) -> bool {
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

pub(super) fn build_openai_chat_payload(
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

pub(super) async fn call_provider_messages_internal(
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
            let client = shared_http_client()?;
            let resp = client
                .post(&url)
                .timeout(Duration::from_secs(timeout_override.unwrap_or(75)))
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
            let client = shared_http_client()?;
            let resp = client
                .post(&url)
                .timeout(Duration::from_secs(timeout_override.unwrap_or(45)))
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
            let client = shared_http_client()?;
            let resp = client
                .post(&url)
                .timeout(Duration::from_secs(timeout_override.unwrap_or(45)))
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
            let client = shared_http_client()?;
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
                        .timeout(Duration::from_secs(timeout_override.unwrap_or(45)))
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
    let client = shared_http_client()?;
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
                .timeout(Duration::from_secs(120))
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
                .timeout(Duration::from_secs(120))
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
                .timeout(Duration::from_secs(120))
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
                    .timeout(Duration::from_secs(120))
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

