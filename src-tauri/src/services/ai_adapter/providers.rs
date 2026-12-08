use super::chat::{
    call_provider_messages_internal, is_html_response, normalize_gemini_base,
    normalize_openai_endpoint_urls, shared_http_client,
};
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    AiConfigDto, AiProviderDto, AiProviderSaveInput, AiSaveConfigInput, ProbeModelsInput,
    ProviderModelItemDto, ProviderTestResultDto,
};
use crate::services::{security, vault_service};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde_json::Value;
use std::collections::HashSet;
use std::time::Instant;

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

    let client = shared_http_client()?;

    match input.protocol.as_str() {
        "ollama" => {
            let url = format!("{base_url}/api/tags");
            let resp = client
                .get(&url)
                .timeout(std::time::Duration::from_secs(12))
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
                .timeout(std::time::Duration::from_secs(12))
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
                .timeout(std::time::Duration::from_secs(12))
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
                let resp = match client
                    .get(&url)
                    .timeout(std::time::Duration::from_secs(12))
                    .bearer_auth(&api_key)
                    .send()
                    .await
                {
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

