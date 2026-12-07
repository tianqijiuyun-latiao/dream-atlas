use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{RuntimeProgressEvent, RuntimeStatusDto};
use crate::services::{ai_adapter, audio_service, vault_service};
use reqwest::Client;
use rusqlite::params;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;

fn runtime_root_dir(db: &Database) -> PathBuf {
    let base = db
        .db_path()
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(Path::to_path_buf)
        .unwrap_or_else(|| std::env::temp_dir().join("dream_atlas_runtime"));
    base.join("runtime")
}

fn whisper_managed_dir(db: &Database) -> PathBuf {
    runtime_root_dir(db).join("whisper")
}

fn downloads_temp_dir(db: &Database) -> PathBuf {
    runtime_root_dir(db).join("downloads")
}

fn apply_no_window(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    #[cfg(not(target_os = "windows"))]
    let _ = cmd;
}

fn dir_size_bytes(path: &Path) -> u64 {
    if !path.exists() {
        return 0;
    }
    if path.is_file() {
        return path.metadata().map(|m| m.len()).unwrap_or(0);
    }
    let mut total = 0u64;
    if let Ok(entries) = std::fs::read_dir(path) {
        for entry in entries.flatten() {
            total = total.saturating_add(dir_size_bytes(&entry.path()));
        }
    }
    total
}

fn find_file_named(root: &Path, target_lower: &str) -> Option<PathBuf> {
    if !root.is_dir() {
        return None;
    }
    let entries = std::fs::read_dir(root).ok()?;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() {
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if name.eq_ignore_ascii_case(target_lower) {
                    return Some(p);
                }
            }
        } else if p.is_dir() {
            if let Some(found) = find_file_named(&p, target_lower) {
                return Some(found);
            }
        }
    }
    None
}

fn find_ollama_binary() -> Option<PathBuf> {
    let mut cmd = Command::new(if cfg!(target_os = "windows") {
        "where"
    } else {
        "which"
    });
    apply_no_window(&mut cmd);
    if let Ok(out) = cmd.arg("ollama").output() {
        if out.status.success() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            for line in stdout.lines() {
                let p = PathBuf::from(line.trim());
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let p = PathBuf::from(local).join("Programs").join("Ollama").join("ollama.exe");
            if p.is_file() {
                return Some(p);
            }
        }
        let prog = PathBuf::from(r"C:\Program Files\Ollama\ollama.exe");
        if prog.is_file() {
            return Some(prog);
        }
    }

    None
}

fn ollama_base_url(db: &Database) -> String {
    let active_ollama = ai_adapter::list_providers(db)
        .ok()
        .and_then(|list| {
            list.into_iter()
                .find(|p| p.protocol == "ollama")
                .map(|p| p.base_url)
        })
        .unwrap_or_else(|| "http://127.0.0.1:11434".into());
    active_ollama.trim().trim_end_matches('/').to_string()
}

async fn probe_ollama_models_live(base_url: &str) -> (bool, Vec<String>) {
    let Ok(client) = Client::builder()
        .user_agent("DreamAtlas/1.0")
        .timeout(Duration::from_secs(2))
        .build()
    else {
        return (false, Vec::new());
    };
    let url = format!("{base_url}/api/tags");
    let Ok(resp) = client.get(&url).send().await else {
        return (false, Vec::new());
    };
    if !resp.status().is_success() {
        return (false, Vec::new());
    }
    let Ok(val) = resp.json::<Value>().await else {
        return (true, Vec::new());
    };
    let models = val["models"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m["name"].as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    (true, models)
}

fn emit_progress(
    app: &AppHandle,
    task_id: &str,
    component: &str,
    stage: &str,
    message: String,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
) {
    let percent = match (stage, total_bytes) {
        ("done", _) => 100,
        (_, Some(t)) if t > 0 => ((downloaded_bytes.saturating_mul(100)) / t).min(99) as u8,
        _ => 0,
    };
    let _ = app.emit(
        "runtime://progress",
        RuntimeProgressEvent {
            task_id: task_id.to_string(),
            component: component.to_string(),
            stage: stage.to_string(),
            message,
            downloaded_bytes,
            total_bytes,
            percent,
        },
    );
}

async fn download_file_with_mirrors(
    app: &AppHandle,
    task_id: &str,
    component: &str,
    label: &str,
    urls: &[String],
    dest_path: &Path,
    min_bytes: u64,
    cancel_flag: &Arc<AtomicBool>,
) -> AppResult<u64> {
    if let Some(parent) = dest_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let part_path = PathBuf::from(format!("{}.part", dest_path.display()));
    let client = Client::builder()
        .user_agent("DreamAtlas/1.0")
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| AppError::Internal(format!("初始化下载客户端失败: {e}")))?;

    let mut last_err = String::from("未能连接到下载源");

    for (idx, url) in urls.iter().enumerate() {
        if cancel_flag.load(Ordering::Relaxed) {
            let _ = std::fs::remove_file(&part_path);
            return Err(AppError::Validation("已取消当前下载安装任务".into()));
        }
        emit_progress(
            app,
            task_id,
            component,
            "downloading",
            format!("正在连接源 {}/{} 下载 {}…", idx + 1, urls.len(), label),
            0,
            None,
        );

        let mut resp = match client.get(url).send().await {
            Ok(r) => r,
            Err(e) => {
                last_err = format!("连接源 {} 失败: {e}", idx + 1);
                continue;
            }
        };
        if !resp.status().is_success() {
            last_err = format!("下载源 {} 返回 HTTP {}", idx + 1, resp.status().as_u16());
            continue;
        }
        let ct = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_lowercase();
        if ct.contains("text/html") {
            last_err = format!("下载源 {} 返回了网页而非二进制安装包", idx + 1);
            continue;
        }
        let total = resp.content_length();
        let _ = std::fs::remove_file(&part_path);
        let mut file = tokio::fs::File::create(&part_path).await?;
        let mut downloaded = 0u64;
        let mut last_emit = Instant::now();
        let mut stream_ok = true;

        loop {
            if cancel_flag.load(Ordering::Relaxed) {
                drop(file);
                let _ = std::fs::remove_file(&part_path);
                return Err(AppError::Validation("已取消当前下载安装任务".into()));
            }
            match resp.chunk().await {
                Ok(Some(chunk)) => {
                    if let Err(e) = file.write_all(&chunk).await {
                        last_err = format!("写入临时文件失败: {e}");
                        stream_ok = false;
                        break;
                    }
                    downloaded = downloaded.saturating_add(chunk.len() as u64);
                    if last_emit.elapsed() >= Duration::from_millis(160) {
                        let mb_done = downloaded as f64 / (1024.0 * 1024.0);
                        let msg = if let Some(t) = total {
                            let mb_tot = t as f64 / (1024.0 * 1024.0);
                            format!("正在下载 {label} ({mb_done:.1} / {mb_tot:.1} MB)")
                        } else {
                            format!("正在下载 {label} ({mb_done:.1} MB)")
                        };
                        emit_progress(app, task_id, component, "downloading", msg, downloaded, total);
                        last_emit = Instant::now();
                    }
                }
                Ok(None) => break,
                Err(e) => {
                    last_err = format!("下载流中断: {e}");
                    stream_ok = false;
                    break;
                }
            }
        }

        if !stream_ok {
            drop(file);
            let _ = std::fs::remove_file(&part_path);
            continue;
        }
        let _ = file.flush().await;
        drop(file);

        if downloaded < min_bytes {
            last_err = format!("下载文件体积异常 ({downloaded} bytes)，自动尝试下一镜像源");
            let _ = std::fs::remove_file(&part_path);
            continue;
        }

        if dest_path.exists() {
            let _ = std::fs::remove_file(dest_path);
        }
        std::fs::rename(&part_path, dest_path)?;
        emit_progress(
            app,
            task_id,
            component,
            "downloading",
            format!("{label} 下载完成 ({:.1} MB)", downloaded as f64 / (1024.0 * 1024.0)),
            downloaded,
            Some(downloaded),
        );
        return Ok(downloaded);
    }

    Err(AppError::AiTimeout(format!(
        "所有下载镜像均不可用，请检查网络或代理设置后重试（{last_err}）"
    )))
}

async fn resolve_latest_whisper_zip_urls() -> Vec<String> {
    let mut urls = Vec::new();
    if let Ok(client) = Client::builder()
        .user_agent("DreamAtlas/1.0")
        .timeout(Duration::from_secs(5))
        .build()
    {
        if let Ok(resp) = client
            .get("https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=8")
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(arr) = resp.json::<Vec<Value>>().await {
                    for rel in arr {
                        if let Some(assets) = rel["assets"].as_array() {
                            for asset in assets {
                                let name = asset["name"].as_str().unwrap_or("");
                                if name.eq_ignore_ascii_case("whisper-bin-x64.zip") {
                                    if let Some(u) = asset["browser_download_url"].as_str() {
                                        urls.push(format!("https://gh-proxy.com/{u}"));
                                        urls.push(u.to_string());
                                        return urls;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let pinned_b5907 = "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip";
    let pinned_v192 = "https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-x64.zip";
    urls.push(format!("https://gh-proxy.com/{pinned_b5907}"));
    urls.push(pinned_b5907.to_string());
    urls.push(pinned_v192.to_string());
    urls
}

pub async fn get_runtime_status(db: &Database) -> AppResult<RuntimeStatusDto> {
    let whisper_cfg = audio_service::get_whisper_config(db)?;
    let cli_path_trimmed = whisper_cfg.cli_path.trim().to_string();
    let model_path_trimmed = whisper_cfg.model_path.trim().to_string();

    let whisper_cli_ready = !cli_path_trimmed.is_empty() && Path::new(&cli_path_trimmed).is_file();
    let whisper_model_ready =
        !model_path_trimmed.is_empty() && Path::new(&model_path_trimmed).is_file();
    let whisper_ready = whisper_cli_ready && whisper_model_ready;

    let whisper_model_name = if model_path_trimmed.is_empty() {
        String::new()
    } else {
        Path::new(&model_path_trimmed)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string()
    };

    let whisper_managed_bytes = dir_size_bytes(&whisper_managed_dir(db));
    let ollama_bin = find_ollama_binary();
    let ollama_installed = ollama_bin.is_some();
    let ollama_binary_path = ollama_bin
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    let ollama_url = ollama_base_url(db);
    let (ollama_running, ollama_models) = probe_ollama_models_live(&ollama_url).await;

    let ai_mode = db.with_conn(|conn| {
        Ok(vault_service::get_setting(conn, "ai_mode")?.unwrap_or_else(|| "offline".into()))
    })?;
    let active = ai_adapter::get_active_provider(db)?;

    Ok(RuntimeStatusDto {
        whisper_cli_ready,
        whisper_model_ready,
        whisper_ready,
        whisper_cli_path: cli_path_trimmed,
        whisper_model_path: model_path_trimmed,
        whisper_model_name,
        whisper_api_model: whisper_cfg.api_model,
        whisper_managed_bytes,
        ollama_installed,
        ollama_binary_path,
        ollama_running,
        ollama_models,
        ai_mode,
        active_provider_name: active.as_ref().map(|p| p.name.clone()).unwrap_or_default(),
        active_provider_protocol: active
            .as_ref()
            .map(|p| p.protocol.clone())
            .unwrap_or_default(),
        active_embed_model: active
            .as_ref()
            .map(|p| p.embed_model.clone())
            .unwrap_or_default(),
    })
}

pub async fn install_whisper_runtime(
    app: &AppHandle,
    db: &Database,
    task_id: &str,
    model_tier: &str,
    cancel_flag: Arc<AtomicBool>,
) -> AppResult<RuntimeStatusDto> {
    let managed_dir = whisper_managed_dir(db);
    std::fs::create_dir_all(&managed_dir)?;

    // 1. 确保 whisper-cli.exe 就位
    let mut cli_exe = find_file_named(&managed_dir, "whisper-cli.exe");
    if cli_exe.is_none() {
        let zip_path = downloads_temp_dir(db).join("whisper-bin-x64.zip");
        let zip_urls = resolve_latest_whisper_zip_urls().await;
        download_file_with_mirrors(
            app,
            task_id,
            "whisper",
            "Whisper.cpp 执行引擎",
            &zip_urls,
            &zip_path,
            1_000_000,
            &cancel_flag,
        )
        .await?;

        emit_progress(
            app,
            task_id,
            "whisper",
            "extracting",
            "正在解压 Whisper.cpp 引擎文件…".into(),
            0,
            None,
        );
        let zip_clone = zip_path.clone();
        let dir_clone = managed_dir.clone();
        let extract_out = tokio::task::spawn_blocking(move || {
            let mut cmd = Command::new("tar.exe");
            apply_no_window(&mut cmd);
            cmd.arg("-xf").arg(&zip_clone).arg("-C").arg(&dir_clone).output()
        })
        .await
        .map_err(|e| AppError::Internal(format!("解压线程失败: {e}")))?
        .map_err(|e| AppError::Internal(format!("调用系统解压工具失败: {e}")))?;

        let _ = std::fs::remove_file(&zip_path);
        if !extract_out.status.success() {
            return Err(AppError::Internal(format!(
                "解压 Whisper.cpp 失败: {}",
                String::from_utf8_lossy(&extract_out.stderr)
            )));
        }

        cli_exe = find_file_named(&managed_dir, "whisper-cli.exe");
    }

    let cli_path = cli_exe.ok_or_else(|| {
        AppError::Internal("解压完成但未找到 whisper-cli.exe，请尝试手动指定路径".into())
    })?;

    // 2. 下载对应档位 GGML 中文支持模型
    let (model_filename, min_bytes, label) = if model_tier.eq_ignore_ascii_case("small") {
        (
            "ggml-small-q5_1.bin",
            50_000_000u64,
            "中文高精语音模型 (small-q5_1)",
        )
    } else {
        (
            "ggml-base-q5_1.bin",
            20_000_000u64,
            "轻量极速语音模型 (base-q5_1)",
        )
    };
    let models_dir = managed_dir.join("models");
    std::fs::create_dir_all(&models_dir)?;
    let model_path = models_dir.join(model_filename);

    let model_ready = model_path
        .metadata()
        .map(|m| m.is_file() && m.len() >= min_bytes)
        .unwrap_or(false);

    if !model_ready {
        let model_urls = vec![
            format!("https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/{model_filename}"),
            format!("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/{model_filename}"),
        ];
        download_file_with_mirrors(
            app,
            task_id,
            "whisper",
            label,
            &model_urls,
            &model_path,
            min_bytes,
            &cancel_flag,
        )
        .await?;
    }

    // 3. 自检可执行程序并写入配置
    emit_progress(
        app,
        task_id,
        "whisper",
        "verifying",
        "正在对本地 Whisper.cpp 引擎执行可用性自检…".into(),
        0,
        None,
    );
    let cli_check_path = cli_path.clone();
    let check_res = tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new(&cli_check_path);
        apply_no_window(&mut cmd);
        cmd.arg("--help").output()
    })
    .await
    .map_err(|e| AppError::Internal(format!("引擎自检失败: {e}")))?
    .map_err(|e| AppError::Internal(format!("无法运行 whisper-cli.exe: {e}")))?;

    if !check_res.status.success() {
        return Err(AppError::Internal("Whisper.cpp 自检退出状态异常，可能缺少运行库".into()));
    }

    let existing_cfg = audio_service::get_whisper_config(db)?;
    audio_service::save_whisper_config(
        db,
        crate::models::WhisperConfigDto {
            cli_path: cli_path.to_string_lossy().to_string(),
            model_path: model_path.to_string_lossy().to_string(),
            api_model: existing_cfg.api_model,
        },
    )?;

    emit_progress(
        app,
        task_id,
        "whisper",
        "done",
        "离线语音转写引擎安装并自检就绪！".into(),
        100,
        Some(100),
    );
    get_runtime_status(db).await
}

pub async fn uninstall_whisper_runtime(db: &Database) -> AppResult<RuntimeStatusDto> {
    let managed = whisper_managed_dir(db);
    if managed.exists() {
        std::fs::remove_dir_all(&managed)?;
    }
    let existing = audio_service::get_whisper_config(db)?;
    let managed_str = managed.to_string_lossy().to_lowercase();
    let next_cli = if existing.cli_path.to_lowercase().starts_with(&managed_str) {
        String::new()
    } else {
        existing.cli_path
    };
    let next_model = if existing.model_path.to_lowercase().starts_with(&managed_str) {
        String::new()
    } else {
        existing.model_path
    };
    audio_service::save_whisper_config(
        db,
        crate::models::WhisperConfigDto {
            cli_path: next_cli,
            model_path: next_model,
            api_model: existing.api_model,
        },
    )?;
    get_runtime_status(db).await
}

pub async fn start_ollama_service(db: &Database) -> AppResult<RuntimeStatusDto> {
    let base_url = ollama_base_url(db);
    let (already_running, _) = probe_ollama_models_live(&base_url).await;
    if already_running {
        return get_runtime_status(db).await;
    }
    let bin = find_ollama_binary().ok_or_else(|| {
        AppError::Validation("本机尚未安装 Ollama，请先点击「一键下载并安装 Ollama」".into())
    })?;

    let mut cmd = Command::new(&bin);
    apply_no_window(&mut cmd);
    cmd.arg("serve")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| AppError::Internal(format!("启动 Ollama 服务失败: {e}")))?;

    for _ in 0..8 {
        tokio::time::sleep(Duration::from_millis(500)).await;
        let (ok, _) = probe_ollama_models_live(&base_url).await;
        if ok {
            break;
        }
    }
    get_runtime_status(db).await
}

pub async fn install_ollama_runtime(
    app: &AppHandle,
    db: &Database,
    task_id: &str,
    cancel_flag: Arc<AtomicBool>,
) -> AppResult<RuntimeStatusDto> {
    if find_ollama_binary().is_some() {
        return start_ollama_service(db).await;
    }

    let installer_path = downloads_temp_dir(db).join("OllamaSetup.exe");
    let urls = vec!["https://ollama.com/download/OllamaSetup.exe".to_string()];
    download_file_with_mirrors(
        app,
        task_id,
        "ollama",
        "Ollama 官方安装程序",
        &urls,
        &installer_path,
        50_000_000,
        &cancel_flag,
    )
    .await?;

    Command::new(&installer_path)
        .spawn()
        .map_err(|e| AppError::Internal(format!("拉起 Ollama 安装向导失败: {e}")))?;

    emit_progress(
        app,
        task_id,
        "ollama",
        "done",
        "已拉起 Ollama 安装向导，完成几秒安装后点「刷新状态」即可一键拉取模型".into(),
        100,
        Some(100),
    );
    get_runtime_status(db).await
}

pub async fn pull_ollama_model(
    app: &AppHandle,
    db: &Database,
    task_id: &str,
    model_name: &str,
    cancel_flag: Arc<AtomicBool>,
) -> AppResult<RuntimeStatusDto> {
    let clean_model = model_name.trim();
    if clean_model.is_empty() {
        return Err(AppError::Validation("模型名称不能为空".into()));
    }

    let base_url = ollama_base_url(db);
    let (mut running, _) = probe_ollama_models_live(&base_url).await;
    if !running {
        let _ = start_ollama_service(db).await?;
        let (ok2, _) = probe_ollama_models_live(&base_url).await;
        running = ok2;
    }
    if !running {
        return Err(AppError::AiTimeout(
            "本地 Ollama 服务未响应，请先点击「启动 Ollama 服务」或确认安装完成".into(),
        ));
    }

    let client = Client::builder()
        .user_agent("DreamAtlas/1.0")
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| AppError::Internal(e.to_string()))?;

    let pull_url = format!("{base_url}/api/pull");
    emit_progress(
        app,
        task_id,
        "ollama_model",
        "pulling",
        format!("正在请求 Ollama 拉取模型 {clean_model}…"),
        0,
        None,
    );

    let mut resp = client
        .post(&pull_url)
        .json(&json!({ "name": clean_model, "stream": true }))
        .send()
        .await
        .map_err(|e| AppError::AiTimeout(format!("连接 Ollama 拉取接口失败: {e}")))?;

    if !resp.status().is_success() {
        return Err(AppError::AiTimeout(format!(
            "Ollama 拉取模型返回 HTTP {}",
            resp.status().as_u16()
        )));
    }

    let mut buffer: Vec<u8> = Vec::new();
    let mut last_emit = Instant::now();

    while !cancel_flag.load(Ordering::Relaxed) {
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                buffer.extend_from_slice(&chunk);
                while let Some(pos) = buffer.iter().position(|&b| b == b'\n') {
                    let raw: Vec<u8> = buffer.drain(..=pos).collect();
                    let line = String::from_utf8_lossy(&raw).trim().to_string();
                    if line.is_empty() {
                        continue;
                    }
                    if let Ok(v) = serde_json::from_str::<Value>(&line) {
                        if let Some(err) = v["error"].as_str() {
                            return Err(AppError::AiTimeout(format!("Ollama 拉取失败: {err}")));
                        }
                        let status_text = v["status"].as_str().unwrap_or("pulling");
                        let completed = v["completed"].as_u64().unwrap_or(0);
                        let total = v["total"].as_u64();
                        if last_emit.elapsed() >= Duration::from_millis(160)
                            || status_text == "success"
                        {
                            let msg = if let Some(t) = total.filter(|&n| n > 0) {
                                format!(
                                    "{clean_model} · {status_text} ({:.1} / {:.1} MB)",
                                    completed as f64 / (1024.0 * 1024.0),
                                    t as f64 / (1024.0 * 1024.0)
                                )
                            } else {
                                format!("{clean_model} · {status_text}")
                            };
                            emit_progress(
                                app,
                                task_id,
                                "ollama_model",
                                "pulling",
                                msg,
                                completed,
                                total,
                            );
                            last_emit = Instant::now();
                        }
                    }
                }
            }
            Ok(None) => break,
            Err(e) => return Err(AppError::AiTimeout(format!("读取 Ollama 拉取进度中断: {e}"))),
        }
    }

    if cancel_flag.load(Ordering::Relaxed) {
        return Err(AppError::Validation("已取消模型拉取任务".into()));
    }

    // 同步更新本地 Ollama 供应商配置，免去手工填写模型名
    if let Ok(list) = ai_adapter::list_providers(db) {
        if let Some(ollama_prov) = list.into_iter().find(|p| p.protocol == "ollama") {
            if ai_adapter::is_embedding_model_id(clean_model) {
                let _ = db.with_tx(|tx| {
                    tx.execute(
                        "UPDATE ai_providers SET embed_model = ?1 WHERE id = ?2",
                        params![clean_model, ollama_prov.id],
                    )?;
                    Ok(())
                });
            } else if !ollama_prov.selected_models.iter().any(|m| m == clean_model) {
                let mut next_models = ollama_prov.selected_models;
                next_models.push(clean_model.to_string());
                if let Ok(json_str) = serde_json::to_string(&next_models) {
                    let _ = db.with_tx(|tx| {
                        tx.execute(
                            "UPDATE ai_providers SET selected_models = ?1 WHERE id = ?2",
                            params![json_str, ollama_prov.id],
                        )?;
                        Ok(())
                    });
                }
            }
        }
    }

    emit_progress(
        app,
        task_id,
        "ollama_model",
        "done",
        format!("模型 {clean_model} 已安装就绪！"),
        100,
        Some(100),
    );
    get_runtime_status(db).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_status_reports_defaults_cleanly_in_memory() {
        let db = Database::open_in_memory().unwrap();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let st = rt.block_on(get_runtime_status(&db)).unwrap();
        assert!(!st.whisper_ready);
        assert_eq!(st.whisper_api_model, "whisper-1");
        assert_eq!(st.ai_mode, "offline");
    }
}
