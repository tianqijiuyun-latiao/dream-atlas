use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{AudioTranscribeResultDto, WhisperConfigDto};
use crate::services::{ai_adapter, security, vault_service};
use reqwest::Client;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

pub(crate) fn base64_decode(input: &str) -> AppResult<Vec<u8>> {
    let mut buf = Vec::with_capacity((input.len() * 3) / 4);
    let mut val: u32 = 0;
    let mut valb: i32 = -8;

    for b in input.bytes() {
        if matches!(b, b' ' | b'\n' | b'\r' | b'\t') {
            continue;
        }
        if b == b'=' {
            break;
        }
        let d = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return Err(AppError::Validation("无效的 Base64 音频数据".into())),
        };
        val = (val << 6) | (d as u32);
        valb += 6;
        if valb >= 0 {
            buf.push(((val >> valb) & 0xFF) as u8);
            valb -= 8;
        }
    }
    Ok(buf)
}

pub(crate) fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((bytes.len() + 2) / 3) * 4);
    let mut i = 0;
    while i < bytes.len() {
        let b0 = bytes[i] as u32;
        let b1 = if i + 1 < bytes.len() { bytes[i + 1] as u32 } else { 0 };
        let b2 = if i + 2 < bytes.len() { bytes[i + 2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        out.push(if i + 1 < bytes.len() {
            TABLE[((triple >> 6) & 0x3F) as usize] as char
        } else {
            '='
        });
        out.push(if i + 2 < bytes.len() {
            TABLE[(triple & 0x3F) as usize] as char
        } else {
            '='
        });
        i += 3;
    }
    out
}

fn vault_audio_dir(db: &Database) -> PathBuf {
    let base = db
        .db_path()
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(Path::to_path_buf)
        .unwrap_or_else(|| std::env::temp_dir().join("dream_atlas_audio"));
    base.join("audio")
}

fn resolve_safe_audio_path(db: &Database, rel_path: &str) -> AppResult<PathBuf> {
    let clean = rel_path.trim().replace('\\', "/");
    if clean.is_empty() || clean.contains("..") || !clean.starts_with("audio/") {
        return Err(AppError::Validation("非法的本地音频相对路径".into()));
    }
    let file_name = clean.trim_start_matches("audio/");
    if file_name.is_empty() || file_name.contains('/') {
        return Err(AppError::Validation("音频文件名格式非法".into()));
    }
    Ok(vault_audio_dir(db).join(file_name))
}

pub fn save_audio_wav(db: &Database, base64_wav: &str) -> AppResult<String> {
    let stripped = base64_wav
        .split_once("base64,")
        .map(|(_, rhs)| rhs)
        .unwrap_or(base64_wav);
    let bytes = base64_decode(stripped)?;
    if bytes.len() < 44 || &bytes[..4] != b"RIFF" {
        return Err(AppError::Validation("仅支持合法的 WAV 音频数据".into()));
    }
    let dir = vault_audio_dir(db);
    std::fs::create_dir_all(&dir)?;
    let filename = format!("zen_{}.wav", uuid::Uuid::new_v4().simple());
    let full_path = dir.join(&filename);
    std::fs::write(&full_path, &bytes)?;
    Ok(format!("audio/{filename}"))
}

pub fn read_audio_wav_base64(db: &Database, rel_path: &str) -> AppResult<String> {
    let full = resolve_safe_audio_path(db, rel_path)?;
    if !full.is_file() {
        return Err(AppError::Validation("本地音频文件不存在或已被移除".into()));
    }
    let bytes = std::fs::read(&full)?;
    Ok(base64_encode(&bytes))
}

pub fn get_whisper_config(db: &Database) -> AppResult<WhisperConfigDto> {
    db.with_conn(|conn| {
        Ok(WhisperConfigDto {
            cli_path: vault_service::get_setting(conn, "whisper_cli_path")?.unwrap_or_default(),
            model_path: vault_service::get_setting(conn, "whisper_model_path")?.unwrap_or_default(),
            api_model: vault_service::get_setting(conn, "whisper_api_model")?
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "whisper-1".into()),
        })
    })
}

pub fn save_whisper_config(db: &Database, input: WhisperConfigDto) -> AppResult<WhisperConfigDto> {
    db.with_tx(|tx| {
        vault_service::set_setting(tx, "whisper_cli_path", input.cli_path.trim())?;
        vault_service::set_setting(tx, "whisper_model_path", input.model_path.trim())?;
        let api_model = if input.api_model.trim().is_empty() {
            "whisper-1"
        } else {
            input.api_model.trim()
        };
        vault_service::set_setting(tx, "whisper_api_model", api_model)?;
        Ok(())
    })?;
    get_whisper_config(db)
}

pub async fn transcribe_audio(db: &Database, rel_path: &str) -> AppResult<AudioTranscribeResultDto> {
    let full = resolve_safe_audio_path(db, rel_path)?;
    if !full.is_file() {
        return Err(AppError::Validation("找不到对应的清晨录音文件".into()));
    }

    let cfg = get_whisper_config(db)?;
    let cli = cfg.cli_path.trim();
    let model = cfg.model_path.trim();

    // 1. 优先尝试用户配置的本地 Whisper.cpp CLI（100% 离线转写）
    if !cli.is_empty() && !model.is_empty() && Path::new(cli).is_file() && Path::new(model).is_file() {
        let cli_owned = cli.to_string();
        let model_owned = model.to_string();
        let wav_owned = full.clone();
        let out = tokio::task::spawn_blocking(move || {
            let mut cmd = Command::new(&cli_owned);
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x08000000);
            }
            cmd.args(["-m", &model_owned, "-f"])
                .arg(&wav_owned)
                .args(["-l", "zh", "--no-timestamps"])
                .output()
        })
        .await
        .map_err(|e| AppError::Internal(format!("执行本地 Whisper 线程失败: {e}")))?
        .map_err(|e| AppError::Internal(format!("启动 Whisper.cpp 进程失败: {e}")))?;

        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !text.is_empty() {
                return Ok(AudioTranscribeResultDto {
                    text,
                    engine: "whisper_cpp".into(),
                    message: "已完成本地 Whisper.cpp 离线转写".into(),
                });
            }
        }
    }

    // 2. 若未处于离线模式且当前活跃供应商兼容 OpenAI 协议，则尝试 /audio/transcriptions
    let ai_mode = db.with_conn(|conn| {
        Ok(vault_service::get_setting(conn, "ai_mode")?.unwrap_or_else(|| "offline".into()))
    })?;
    if ai_mode != "offline" {
        if let Ok(provider) = ai_adapter::resolve_active_provider_for_runtime(db) {
            if provider.protocol == "openai_compat" {
                if let Ok(Some(api_key)) = security::get_provider_api_key(&provider.id) {
                    let bytes = std::fs::read(&full)?;
                    let urls = ai_adapter::normalize_openai_endpoint_urls(
                        &provider.base_url,
                        "audio/transcriptions",
                    );
                    let boundary = format!("----DreamAtlasBoundary{}", uuid::Uuid::new_v4().simple());
                    let mut body = Vec::with_capacity(bytes.len() + 512);
                    body.extend_from_slice(
                        format!(
                            "--{boundary}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n{}\r\n\
                             --{boundary}\r\nContent-Disposition: form-data; name=\"language\"\r\n\r\nzh\r\n\
                             --{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"dream.wav\"\r\nContent-Type: audio/wav\r\n\r\n",
                            cfg.api_model
                        )
                        .as_bytes(),
                    );
                    body.extend_from_slice(&bytes);
                    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

                    let client = Client::builder()
                        .user_agent("DreamAtlas/1.0")
                        .timeout(Duration::from_secs(45))
                        .build()
                        .map_err(|e| AppError::Internal(e.to_string()))?;

                    for url in urls {
                        if let Ok(resp) = client
                            .post(&url)
                            .bearer_auth(&api_key)
                            .header("Content-Type", format!("multipart/form-data; boundary={boundary}"))
                            .body(body.clone())
                            .send()
                            .await
                        {
                            if resp.status().is_success() {
                                if let Ok(val) = resp.json::<serde_json::Value>().await {
                                    let text = val["text"].as_str().unwrap_or("").trim().to_string();
                                    if !text.is_empty() {
                                        return Ok(AudioTranscribeResultDto {
                                            text,
                                            engine: "cloud_api".into(),
                                            message: format!("已通过「{}」语音接口转写完成", provider.name),
                                        });
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(AudioTranscribeResultDto {
        text: String::new(),
        engine: "none".into(),
        message: "原声录音已保存在本地仓库。请在「设置 → 语音转写引擎」配置 Whisper.cpp 路径，或启用支持 Whisper 的云端供应商后再试。".into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audio_wav_save_and_read_round_trips_safely() {
        let db = Database::open_in_memory().unwrap();
        let mut fake_wav = Vec::with_capacity(60);
        fake_wav.extend_from_slice(b"RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00");
        fake_wav.resize(60, 0);
        let b64 = base64_encode(&fake_wav);

        let rel = save_audio_wav(&db, &b64).unwrap();
        assert!(rel.starts_with("audio/zen_"));
        assert!(rel.ends_with(".wav"));

        let read_b64 = read_audio_wav_base64(&db, &rel).unwrap();
        assert_eq!(base64_decode(&read_b64).unwrap(), fake_wav);

        assert!(read_audio_wav_base64(&db, "../secret.txt").is_err());

        let full = resolve_safe_audio_path(&db, &rel).unwrap();
        let _ = std::fs::remove_file(full);
    }
}
