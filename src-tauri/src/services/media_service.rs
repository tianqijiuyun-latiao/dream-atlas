use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::DreamMediaDto;
use crate::services::{ai_adapter, audio_service, security};
use chrono::Utc;
use reqwest::Client;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

fn vault_media_dir(db: &Database) -> PathBuf {
    let base = db
        .db_path()
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(Path::to_path_buf)
        .unwrap_or_else(|| std::env::temp_dir().join("dream_atlas_media"));
    base.join("media").join("images")
}

pub(crate) fn resolve_safe_media_path(db: &Database, rel_path: &str) -> AppResult<PathBuf> {
    let clean = rel_path.trim().replace('\\', "/");
    if clean.is_empty() || clean.contains("..") || !clean.starts_with("media/images/") {
        return Err(AppError::Validation("非法的本地图像相对路径".into()));
    }
    let file_name = clean.trim_start_matches("media/images/");
    if file_name.is_empty() || file_name.contains('/') {
        return Err(AppError::Validation("图像文件名格式非法".into()));
    }
    Ok(vault_media_dir(db).join(file_name))
}

fn detect_image_ext(bytes: &[u8], mime_hint: Option<&str>) -> (&'static str, &'static str) {
    if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47]) {
        ("png", "image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        ("jpg", "image/jpeg")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        ("webp", "image/webp")
    } else if mime_hint.is_some_and(|m| m.contains("jpeg") || m.contains("jpg")) {
        ("jpg", "image/jpeg")
    } else if mime_hint.is_some_and(|m| m.contains("webp")) {
        ("webp", "image/webp")
    } else {
        ("png", "image/png")
    }
}

pub fn list_dream_media(db: &Database, dream_id: &str) -> AppResult<Vec<DreamMediaDto>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, dream_id, kind, panel_no, prompt, rel_path, provider_name, model_name, created_at
             FROM dream_media
             WHERE dream_id = ?1
             ORDER BY created_at DESC",
        )?;
        let rows = stmt
            .query_map(params![dream_id], |r| {
                Ok(DreamMediaDto {
                    id: r.get(0)?,
                    dream_id: r.get(1)?,
                    kind: r.get(2)?,
                    panel_no: r.get(3)?,
                    prompt: r.get(4)?,
                    rel_path: r.get(5)?,
                    provider_name: r.get(6)?,
                    model_name: r.get(7)?,
                    created_at: r.get(8)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    })
}

pub fn read_media_data_url(db: &Database, rel_path: &str) -> AppResult<String> {
    let full = resolve_safe_media_path(db, rel_path)?;
    if !full.is_file() {
        return Err(AppError::Validation("本地视觉作品文件不存在或已清理".into()));
    }
    let bytes = std::fs::read(&full)?;
    let (_, mime) = detect_image_ext(&bytes, None);
    let b64 = audio_service::base64_encode(&bytes);
    Ok(format!("data:{mime};base64,{b64}"))
}

pub fn delete_dream_media(db: &Database, media_id: &str) -> AppResult<()> {
    let rel: Option<String> = db.with_conn(|conn| {
        Ok(conn
            .query_row(
                "SELECT rel_path FROM dream_media WHERE id = ?1",
                params![media_id],
                |r| r.get(0),
            )
            .optional()?)
    })?;

    db.with_tx(|tx| {
        tx.execute("DELETE FROM dream_media WHERE id = ?1", params![media_id])?;
        Ok(())
    })?;

    if let Some(rp) = rel {
        if let Ok(full) = resolve_safe_media_path(db, &rp) {
            let _ = std::fs::remove_file(full);
        }
    }
    Ok(())
}

fn default_image_model_for_provider(vendor_preset: &str, protocol: &str, override_model: Option<&str>) -> String {
    if let Some(m) = override_model.map(str::trim).filter(|s| !s.is_empty()) {
        return m.to_string();
    }
    if protocol == "gemini" {
        return "gemini-2.0-flash-preview-image-generation".to_string();
    }
    match vendor_preset {
        "siliconflow" => "black-forest-labs/FLUX.1-schnell".to_string(),
        _ => "gpt-image-1".to_string(),
    }
}

pub async fn generate_dream_image(
    db: &Database,
    dream_id: &str,
    kind: &str,
    panel_no: Option<i64>,
    prompt: &str,
    image_model_override: Option<String>,
) -> AppResult<DreamMediaDto> {
    let clean_prompt = prompt.trim();
    if clean_prompt.is_empty() {
        return Err(AppError::Validation("图像生成提示词不能为空".into()));
    }
    let clean_kind = match kind.trim() {
        "cover" | "storyboard" => kind.trim(),
        _ => "cover",
    };

    let provider = ai_adapter::resolve_active_provider_for_runtime(db)?;
    if provider.protocol == "anthropic" || provider.protocol == "ollama" {
        return Err(AppError::Validation(format!(
            "当前活跃供应商（{}）暂不支持文生图，请切换至 OpenAI 兼容端点 / SiliconFlow / Gemini 供应商",
            provider.name
        )));
    }

    let api_key = security::get_provider_api_key(&provider.id)?
        .ok_or_else(|| AppError::Validation("当前供应商尚未配置 API Key".into()))?;
    let image_model = default_image_model_for_provider(
        &provider.vendor_preset,
        &provider.protocol,
        image_model_override.as_deref(),
    );

    let client = Client::builder()
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|e| AppError::Io(format!("初始化生图 HTTP 客户端失败: {e}")))?;

    let (bytes, mime_hint): (Vec<u8>, Option<String>) = if provider.protocol == "gemini" {
        let base = provider.base_url.trim().trim_end_matches('/');
        let url = format!("{base}/models/{image_model}:generateContent?key={api_key}");
        let body = json!({
            "contents": [{
                "parts": [{ "text": clean_prompt }]
            }],
            "generationConfig": {
                "responseModalities": ["TEXT", "IMAGE"]
            }
        });
        let resp = client
            .post(&url)
            .json(&body)
            .send()
            .await
            .map_err(|e| AppError::Io(format!("请求 Gemini 生图接口失败: {e}")))?;
        let status = resp.status();
        let val: Value = resp
            .json()
            .await
            .map_err(|e| AppError::Io(format!("解析 Gemini 响应失败: {e}")))?;
        if !status.is_success() {
            return Err(AppError::Io(format!("Gemini 生图失败 (HTTP {status}): {val}")));
        }
        let inline = val["candidates"]
            .as_array()
            .and_then(|c| c.first())
            .and_then(|c| c["content"]["parts"].as_array())
            .and_then(|parts| parts.iter().find(|p| p.get("inlineData").is_some()))
            .and_then(|p| {
                let data = p["inlineData"]["data"].as_str()?;
                let mime = p["inlineData"]["mimeType"].as_str().map(str::to_string);
                Some((data.to_string(), mime))
            })
            .ok_or_else(|| AppError::Io("Gemini 未返回有效图像 inlineData".into()))?;
        (audio_service::base64_decode(&inline.0)?, inline.1)
    } else {
        let base = provider.base_url.trim().trim_end_matches('/');
        let url = if base.ends_with("/images/generations") {
            base.to_string()
        } else {
            format!("{base}/images/generations")
        };
        let body = json!({
            "model": image_model,
            "prompt": clean_prompt,
            "n": 1,
            "size": if clean_kind == "storyboard" { "1024x1024" } else { "1024x768" },
            "response_format": "b64_json"
        });
        let resp = client
            .post(&url)
            .bearer_auth(&api_key)
            .json(&body)
            .send()
            .await
            .map_err(|e| AppError::Io(format!("请求生图接口失败: {e}")))?;
        let status = resp.status();
        let val: Value = resp
            .json()
            .await
            .map_err(|e| AppError::Io(format!("解析生图响应失败: {e}")))?;
        if !status.is_success() {
            return Err(AppError::Io(format!("生图接口返回异常 (HTTP {status}): {val}")));
        }
        let item = val["data"]
            .as_array()
            .and_then(|a| a.first())
            .ok_or_else(|| AppError::Io("生图响应缺少 data 项".into()))?;
        if let Some(b64) = item["b64_json"].as_str() {
            (audio_service::base64_decode(b64)?, Some("image/png".into()))
        } else if let Some(img_url) = item["url"].as_str() {
            let dl = client
                .get(img_url)
                .send()
                .await
                .map_err(|e| AppError::Io(format!("下载生图 URL 失败: {e}")))?;
            if !dl.status().is_success() {
                return Err(AppError::Io(format!("下载生图 URL 返回 HTTP {}", dl.status())));
            }
            let raw = dl
                .bytes()
                .await
                .map_err(|e| AppError::Io(format!("读取生图字节流失败: {e}")))?;
            (raw.to_vec(), None)
        } else {
            return Err(AppError::Io("生图响应既无 b64_json 也无 url".into()));
        }
    };

    if bytes.len() < 32 {
        return Err(AppError::Io("返回的图像文件为空或格式无效".into()));
    }

    let (ext, _) = detect_image_ext(&bytes, mime_hint.as_deref());
    let media_id = format!("med_{}", uuid::Uuid::new_v4().simple());
    let file_name = format!("{media_id}.{ext}");
    let dir = vault_media_dir(db);
    std::fs::create_dir_all(&dir)?;
    std::fs::write(dir.join(&file_name), &bytes)?;

    let rel_path = format!("media/images/{file_name}");
    let now = Utc::now().to_rfc3339();
    let dto = DreamMediaDto {
        id: media_id.clone(),
        dream_id: dream_id.to_string(),
        kind: clean_kind.to_string(),
        panel_no,
        prompt: clean_prompt.to_string(),
        rel_path,
        provider_name: provider.name,
        model_name: image_model,
        created_at: now,
    };

    db.with_tx(|tx| {
        // 封面保留最新或替换同类面板（同 dream + 同 kind + 同 panel_no 先删旧索引）
        if clean_kind == "cover" {
            tx.execute(
                "DELETE FROM dream_media WHERE dream_id = ?1 AND kind = 'cover'",
                params![dream_id],
            )?;
        } else if let Some(pno) = panel_no {
            tx.execute(
                "DELETE FROM dream_media WHERE dream_id = ?1 AND kind = 'storyboard' AND panel_no = ?2",
                params![dream_id, pno],
            )?;
        }
        tx.execute(
            "INSERT INTO dream_media(id, dream_id, kind, panel_no, prompt, rel_path, provider_name, model_name, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                dto.id,
                dto.dream_id,
                dto.kind,
                dto.panel_no,
                dto.prompt,
                dto.rel_path,
                dto.provider_name,
                dto.model_name,
                dto.created_at
            ],
        )?;
        Ok(())
    })?;

    Ok(dto)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offline_mode_blocks_image_generation() {
        let db = Database::open_in_memory().unwrap();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let err = rt
            .block_on(generate_dream_image(
                &db,
                "d1",
                "cover",
                None,
                "glass ocean train station under twilight",
                None,
            ))
            .unwrap_err();
        assert_eq!(err.into_payload().code, "ERR_AI_DISABLED");
    }

    #[test]
    fn detects_image_formats_cleanly() {
        assert_eq!(detect_image_ext(&[0x89, 0x50, 0x4E, 0x47, 0x0D], None), ("png", "image/png"));
        assert_eq!(detect_image_ext(&[0xFF, 0xD8, 0xFF, 0xE0], None), ("jpg", "image/jpeg"));
    }
}
