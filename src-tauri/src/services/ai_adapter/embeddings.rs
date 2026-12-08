use super::chat::{is_html_response, normalize_openai_endpoint_urls, shared_http_client};
use super::providers::{
    get_active_provider, get_provider_by_id, probe_provider_models,
    resolve_active_provider_for_runtime,
};
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    AiProviderDto, EmbedProbeResultDto, ProbeModelsInput, SimilarDreamDto, VectorIndexStatusDto,
};
use crate::services::{security, vault_service};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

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

fn cosine_similarity_with_le_bytes(a: &[f32], a_norm: f64, blob: &[u8]) -> Option<f64> {
    if a_norm <= 1e-12 || blob.len() != a.len() * 4 {
        return None;
    }
    let mut dot = 0.0f64;
    let mut b_norm_sq = 0.0f64;
    for (&x, chunk) in a.iter().zip(blob.chunks_exact(4)) {
        let y = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]) as f64;
        dot += (x as f64) * y;
        b_norm_sq += y * y;
    }
    let denom = a_norm * b_norm_sq.sqrt();
    if denom <= 1e-12 {
        None
    } else {
        Some((dot / denom).clamp(-1.0, 1.0))
    }
}

pub async fn embed_text_with_provider(
    provider: &AiProviderDto,
    text: &str,
) -> AppResult<(String, Vec<f32>)> {
    let clean = text.trim();
    if clean.is_empty() {
        return Err(AppError::Validation("向量化文本不能为空".into()));
    }
    let client = shared_http_client()?;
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
                .timeout(std::time::Duration::from_secs(20))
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
                    .timeout(std::time::Duration::from_secs(20))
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

pub(super) async fn try_update_dream_embedding(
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
    db.with_read_conn(|conn| {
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
    let rows: Vec<(String, String, String, Option<String>)> = db.with_read_conn(|conn| {
        let mut stmt = conn.prepare_cached(
            "SELECT d.id, d.title, d.raw_content, v.content_hash
             FROM dreams d
             LEFT JOIN dream_vectors v ON v.dream_id = d.id
             ORDER BY d.era_order DESC, d.created_at DESC",
        )?;
        let collected = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(collected)
    })?;
    let total = rows.len();
    let mut used_model = String::new();

    for (dream_id, title, raw_content, existing_hash) in rows {
        let text = format!("{title}\n{raw_content}");
        if text.trim().is_empty() {
            continue;
        }
        let text_hash = vault_service::sha256_hex(text.as_bytes());
        if existing_hash.as_deref() == Some(text_hash.as_str()) {
            continue;
        }
        let (model_name, floats) = embed_text_with_provider(&provider, &text).await?;
        used_model = model_name.clone();
        store_dream_vector(db, &dream_id, &model_name, &floats, &text)?;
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
    if query_vec.is_empty() || limit == 0 {
        return Ok(Vec::new());
    }

    if db.sqlite_vec_enabled() && query_vec.len() == 768 {
        let query_bytes = floats_to_le_bytes(query_vec);
        let k_val = (limit + usize::from(exclude_dream_id.is_some()) + 4).clamp(1, 200) as i64;
        let vec_hits: Option<Vec<(String, f64)>> = db
            .with_read_conn(|conn| {
                let has_vec: bool = conn
                    .query_row("SELECT EXISTS(SELECT 1 FROM dream_embeddings LIMIT 1)", [], |r| {
                        r.get::<_, i64>(0)
                    })
                    .unwrap_or(0)
                    != 0;
                if !has_vec {
                    return Ok(None);
                }
                let Ok(mut stmt) = conn.prepare_cached(
                    "SELECT dream_id, distance
                     FROM dream_embeddings
                     WHERE embedding MATCH ?1 AND k = ?2
                     ORDER BY distance ASC",
                ) else {
                    return Ok(None);
                };
                let Ok(rows) = stmt.query_map(params![query_bytes, k_val], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, f64>(1)?))
                }) else {
                    return Ok(None);
                };
                let mut out = Vec::with_capacity(limit);
                for (id, dist) in rows.flatten() {
                    if exclude_dream_id == Some(id.as_str()) {
                        continue;
                    }
                    let sim = (1.0 - dist).clamp(-1.0, 1.0);
                    if sim > 0.25 {
                        out.push((id, sim));
                        if out.len() >= limit {
                            break;
                        }
                    }
                }
                Ok(Some(out))
            })
            .unwrap_or(None);

        if let Some(hits) = vec_hits {
            return Ok(hits);
        }
    }

    let q_norm = query_vec
        .iter()
        .map(|&v| (v as f64) * (v as f64))
        .sum::<f64>()
        .sqrt();
    if q_norm <= 1e-12 {
        return Ok(Vec::new());
    }

    let mut scored: Vec<(String, f64)> = db.with_read_conn(|conn| {
        let mut stmt =
            conn.prepare_cached("SELECT dream_id, vector_blob FROM dream_vectors WHERE dim = ?1")?;
        let mut rows = stmt.query(params![query_vec.len() as i64])?;
        let mut out: Vec<(String, f64)> = Vec::new();
        while let Some(row) = rows.next()? {
            let Ok(id_ref) = row.get_ref(0)?.as_str() else {
                continue;
            };
            if exclude_dream_id == Some(id_ref) {
                continue;
            }
            let Ok(blob) = row.get_ref(1)?.as_blob() else {
                continue;
            };
            if let Some(sim) = cosine_similarity_with_le_bytes(query_vec, q_norm, blob) {
                if sim > 0.25 {
                    out.push((id_ref.to_string(), sim));
                }
            }
        }
        Ok(out)
    })?;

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
    let (target_type_opt, target_vec, shared_by_dream) = db.with_read_conn(|conn| {
        let target_type_opt: Option<String> = conn
            .query_row(
                "SELECT dream_type FROM dreams WHERE id = ?1",
                params![dream_id],
                |r| r.get(0),
            )
            .optional()?;
        if target_type_opt.is_none() {
            return Ok((None, None, HashMap::new()));
        }

        let target_vec: Option<Vec<f32>> = conn
            .query_row(
                "SELECT vector_blob FROM dream_vectors WHERE dream_id = ?1",
                params![dream_id],
                |r| r.get::<_, Vec<u8>>(0),
            )
            .optional()?
            .map(|b| le_bytes_to_floats(&b));

        let mut shared_by_dream: HashMap<String, Vec<String>> = HashMap::new();
        {
            let mut stmt = conn.prepare_cached(
                "SELECT b.dream_id, e.name
                 FROM dream_entity_links a
                 JOIN dream_entity_links b ON a.entity_id = b.entity_id
                 JOIN entities e ON e.id = a.entity_id
                 WHERE a.dream_id = ?1
                   AND a.status = 'confirmed'
                   AND b.status = 'confirmed'
                   AND b.dream_id != ?1",
            )?;
            let rows = stmt.query_map(params![dream_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })?;
            for (cand_id, ent_name) in rows.flatten() {
                let list = shared_by_dream.entry(cand_id).or_default();
                if !list.contains(&ent_name) {
                    list.push(ent_name);
                }
            }
        }

        Ok((target_type_opt, target_vec, shared_by_dream))
    })?;

    let Some(target_type) = target_type_opt else {
        return Ok(Vec::new());
    };

    let vec_scores: HashMap<String, f64> = if let Some(ref qv) = target_vec {
        search_semantic_dream_ids_by_vec(db, qv, Some(dream_id), limit.saturating_mul(2))?
            .into_iter()
            .collect()
    } else {
        HashMap::new()
    };

    let mut unique_cands: HashSet<&String> = HashSet::new();
    for id in shared_by_dream.keys() {
        unique_cands.insert(id);
    }
    for id in vec_scores.keys() {
        unique_cands.insert(id);
    }
    if unique_cands.is_empty() {
        return Ok(Vec::new());
    }

    let cand_id_vec: Vec<&str> = unique_cands.iter().map(|s| s.as_str()).collect();
    let cand_types: HashMap<String, String> = db.with_read_conn(|conn| {
        let mut map = HashMap::with_capacity(cand_id_vec.len());
        for chunk in cand_id_vec.chunks(450) {
            let placeholders = std::iter::repeat_n("?", chunk.len())
                .collect::<Vec<_>>()
                .join(", ");
            let sql = format!("SELECT id, dream_type FROM dreams WHERE id IN ({placeholders})");
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map(rusqlite::params_from_iter(chunk.iter()), |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })?;
            for (cid, dtype) in rows.flatten() {
                map.insert(cid, dtype);
            }
        }
        Ok(map)
    })?;

    let mut results: Vec<SimilarDreamDto> = Vec::new();
    for (cid, cand_type) in &cand_types {
        let shared_names = shared_by_dream.get(cid).cloned().unwrap_or_default();
        let same_type = if cand_type == &target_type { 12.0 } else { 0.0 };
        let overlap_score = (shared_names.len() as f64) * 26.0 + same_type;
        let sem_sim = vec_scores.get(cid).copied().unwrap_or(0.0);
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
                dream_id: cid.clone(),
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

