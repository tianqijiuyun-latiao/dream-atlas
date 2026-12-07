use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::LanDropStatusDto;
use crate::services::{audio_service, vault_service};
use chrono::Utc;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::net::UdpSocket;
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex,
};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

const LAN_DROP_HTML: &str = include_str!("lan_drop.html");

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LanDraftIngestedEvent {
    count: usize,
    source_channel: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LanDropPayload {
    pin: String,
    #[serde(default)]
    title: String,
    content: String,
    #[serde(default)]
    dream_type: String,
    #[serde(default)]
    audio_wav_base64: Option<String>,
}

struct RunningServer {
    port: u16,
    url: String,
    pin: String,
    received_count: Arc<AtomicU64>,
    stop_flag: Arc<AtomicBool>,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

pub struct LanDropManager {
    inner: Mutex<Option<RunningServer>>,
}

impl Default for LanDropManager {
    fn default() -> Self {
        Self::new()
    }
}

impl LanDropManager {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(None),
        }
    }

    pub fn status(&self) -> LanDropStatusDto {
        if let Ok(guard) = self.inner.lock() {
            if let Some(srv) = guard.as_ref() {
                return LanDropStatusDto {
                    running: true,
                    url: srv.url.clone(),
                    pin: srv.pin.clone(),
                    port: srv.port,
                    received_count: srv.received_count.load(Ordering::Relaxed),
                };
            }
        }
        LanDropStatusDto {
            running: false,
            url: String::new(),
            pin: String::new(),
            port: 0,
            received_count: 0,
        }
    }

    pub async fn start(
        &self,
        app: Option<AppHandle>,
        db: Arc<Database>,
    ) -> AppResult<LanDropStatusDto> {
        {
            if let Ok(guard) = self.inner.lock() {
                if let Some(srv) = guard.as_ref() {
                    return Ok(LanDropStatusDto {
                        running: true,
                        url: srv.url.clone(),
                        pin: srv.pin.clone(),
                        port: srv.port,
                        received_count: srv.received_count.load(Ordering::Relaxed),
                    });
                }
            }
        }

        let listener = TcpListener::bind("0.0.0.0:0")
            .await
            .map_err(|e| AppError::Io(format!("无法启动局域网接收端口: {e}")))?;
        let port = listener
            .local_addr()
            .map_err(|e| AppError::Io(format!("获取监听端口失败: {e}")))?
            .port();

        let lan_ip = detect_local_lan_ip().unwrap_or_else(|| "127.0.0.1".to_string());
        let pin = generate_6_digit_pin();
        let url = format!("http://{lan_ip}:{port}/?pin={pin}");

        let received_count = Arc::new(AtomicU64::new(0));
        let stop_flag = Arc::new(AtomicBool::new(false));
        let (tx, mut rx) = oneshot::channel::<()>();

        let srv_pin = pin.clone();
        let srv_count = Arc::clone(&received_count);
        let srv_stop = Arc::clone(&stop_flag);

        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut rx => break,
                    accept_res = listener.accept() => {
                        match accept_res {
                            Ok((stream, _)) => {
                                if srv_stop.load(Ordering::Relaxed) {
                                    break;
                                }
                                let db_c = Arc::clone(&db);
                                let app_c = app.clone();
                                let pin_c = srv_pin.clone();
                                let cnt_c = Arc::clone(&srv_count);
                                tokio::spawn(async move {
                                    let _ = handle_connection(stream, db_c, app_c, pin_c, cnt_c).await;
                                });
                            }
                            Err(_) => break,
                        }
                    }
                }
            }
        });

        let status = LanDropStatusDto {
            running: true,
            url: url.clone(),
            pin: pin.clone(),
            port,
            received_count: 0,
        };

        if let Ok(mut guard) = self.inner.lock() {
            *guard = Some(RunningServer {
                port,
                url,
                pin,
                received_count,
                stop_flag,
                shutdown_tx: Some(tx),
            });
        }

        Ok(status)
    }

    pub fn stop(&self) -> LanDropStatusDto {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(mut srv) = guard.take() {
                srv.stop_flag.store(true, Ordering::Relaxed);
                if let Some(tx) = srv.shutdown_tx.take() {
                    let _ = tx.send(());
                }
            }
        }
        LanDropStatusDto {
            running: false,
            url: String::new(),
            pin: String::new(),
            port: 0,
            received_count: 0,
        }
    }
}

fn detect_local_lan_ip() -> Option<String> {
    let sock = UdpSocket::bind("0.0.0.0:0").ok()?;
    // 不会发包，仅让系统路由表选出默认局域网出口网卡 IP
    sock.connect("192.0.2.1:80").ok()?;
    let addr = sock.local_addr().ok()?;
    let ip = addr.ip();
    if ip.is_loopback() {
        None
    } else {
        Some(ip.to_string())
    }
}

fn generate_6_digit_pin() -> String {
    let bytes = uuid::Uuid::new_v4();
    let num = u32::from_le_bytes([
        bytes.as_bytes()[0],
        bytes.as_bytes()[1],
        bytes.as_bytes()[2],
        bytes.as_bytes()[3],
    ]) % 900_000
        + 100_000;
    format!("{num:06}")
}

async fn write_http_response(
    stream: &mut TcpStream,
    status_line: &str,
    content_type: &str,
    body: &[u8],
) -> std::io::Result<()> {
    let header = format!(
        "HTTP/1.1 {status_line}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(header.as_bytes()).await?;
    stream.write_all(body).await?;
    stream.flush().await?;
    let _ = stream.shutdown().await;
    Ok(())
}

async fn handle_connection(
    mut stream: TcpStream,
    db: Arc<Database>,
    app: Option<AppHandle>,
    expected_pin: String,
    received_count: Arc<AtomicU64>,
) -> std::io::Result<()> {
    let mut buf = Vec::with_capacity(4096);
    let mut tmp = [0u8; 4096];
    let header_end;

    // 1) 读取 HTTP 请求头（限制头不超过 32 KB）
    loop {
        let n = stream.read(&mut tmp).await?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = pos + 4;
            break;
        }
        if buf.len() > 32 * 1024 {
            return write_http_response(
                &mut stream,
                "431 Request Header Fields Too Large",
                "application/json; charset=utf-8",
                r#"{"ok":false,"error":"请求头过大"}"#.as_bytes(),
            )
            .await;
        }
    }

    let head_str = String::from_utf8_lossy(&buf[..header_end]);
    let mut lines = head_str.lines();
    let req_line = lines.next().unwrap_or("");
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("/");
    let path = raw_target.split('?').next().unwrap_or("/");

    let mut content_len: usize = 0;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("content-length") {
                content_len = v.trim().parse::<usize>().unwrap_or(0);
            }
        }
    }

    // 限制单次请求体最大 15 MB（兼容手机高采样短录音 + 文本）
    if content_len > 15 * 1024 * 1024 {
        return write_http_response(
            &mut stream,
            "413 Payload Too Large",
            "application/json; charset=utf-8",
            r#"{"ok":false,"error":"上传体积超出 15MB 限制"}"#.as_bytes(),
        )
        .await;
    }

    if method == "GET" && path == "/" {
        return write_http_response(
            &mut stream,
            "200 OK",
            "text/html; charset=utf-8",
            LAN_DROP_HTML.as_bytes(),
        )
        .await;
    }

    if method == "POST" && path == "/api/drop" {
        while buf.len() < header_end + content_len {
            let n = stream.read(&mut tmp).await?;
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&tmp[..n]);
        }
        let body_bytes = &buf[header_end..buf.len().min(header_end + content_len)];
        let payload: LanDropPayload = match serde_json::from_slice(body_bytes) {
            Ok(p) => p,
            Err(_) => {
                return write_http_response(
                    &mut stream,
                    "400 Bad Request",
                    "application/json; charset=utf-8",
                    r#"{"ok":false,"error":"JSON 格式无效"}"#.as_bytes(),
                )
                .await;
            }
        };

        if payload.pin.trim() != expected_pin {
            return write_http_response(
                &mut stream,
                "401 Unauthorized",
                "application/json; charset=utf-8",
                r#"{"ok":false,"error":"6 位配对 PIN 不正确，请重新扫码获取"}"#.as_bytes(),
            )
            .await;
        }

        let audio_rel = match payload.audio_wav_base64.as_deref() {
            Some(b64) if !b64.trim().is_empty() => match audio_service::save_audio_wav(&db, b64) {
                Ok(rel) => Some(rel),
                Err(e) => {
                    let msg = serde_json::json!({ "ok": false, "error": e.to_string() }).to_string();
                    return write_http_response(
                        &mut stream,
                        "400 Bad Request",
                        "application/json; charset=utf-8",
                        msg.as_bytes(),
                    )
                    .await;
                }
            },
            _ => None,
        };

        match ingest_lan_dream(&db, &payload, audio_rel.as_deref()) {
            Ok((inserted, msg)) => {
                if inserted {
                    received_count.fetch_add(1, Ordering::Relaxed);
                    if let Some(ref handle) = app {
                        let _ = handle.emit(
                            "inbox://draft-ingested",
                            LanDraftIngestedEvent {
                                count: 1,
                                source_channel: "lan_drop".into(),
                            },
                        );
                    }
                }
                let ok_json = serde_json::json!({ "ok": true, "message": msg }).to_string();
                return write_http_response(
                    &mut stream,
                    "200 OK",
                    "application/json; charset=utf-8",
                    ok_json.as_bytes(),
                )
                .await;
            }
            Err(e) => {
                let err_json =
                    serde_json::json!({ "ok": false, "error": e.to_string() }).to_string();
                return write_http_response(
                    &mut stream,
                    "400 Bad Request",
                    "application/json; charset=utf-8",
                    err_json.as_bytes(),
                )
                .await;
            }
        }
    }

    write_http_response(
        &mut stream,
        "404 Not Found",
        "application/json; charset=utf-8",
        br#"{"ok":false,"error":"Not Found"}"#,
    )
    .await
}

fn ingest_lan_dream(
    db: &Database,
    payload: &LanDropPayload,
    audio_rel: Option<&str>,
) -> AppResult<(bool, String)> {
    let label = format!("📱 手机扫码速记 {}", Utc::now().format("%H:%M"));
    let (imported, _log) = vault_service::import_text_idempotent(
        db,
        "mobile_sync",
        "lan://mobile",
        "mobile_zen.txt",
        &payload.content,
        &label,
    )?;

    let Some(dream) = imported else {
        return Ok((false, "该梦境内容已存在于电脑梦库（已幂等去重）".into()));
    };

    let clean_title = payload.title.trim();
    let clean_type = match payload.dream_type.trim() {
        "normal" | "vivid" | "lucid" | "nightmare" | "recurring" => payload.dream_type.trim(),
        _ => "vivid",
    };
    let clean_audio = audio_rel.map(str::to_string);

    db.with_tx(|tx| {
        tx.execute(
            "UPDATE dreams
             SET title = CASE WHEN ?1 != '' THEN ?1 ELSE title END,
                 dream_type = ?2,
                 audio_path = COALESCE(?3, audio_path)
             WHERE id = ?4",
            params![clean_title, clean_type, clean_audio, dream.id],
        )?;
        Ok(())
    })?;

    Ok((true, "已直传收录到你的电脑 Dream Atlas 梦库！".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn lan_drop_serves_html_enforces_pin_and_ingests_once() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let mgr = LanDropManager::new();
        let st = mgr.start(None, Arc::clone(&db)).await.expect("start lan drop");
        assert!(st.running);
        assert_eq!(st.pin.len(), 6);
        assert!(st.port > 0);

        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let base_url = format!("http://127.0.0.1:{}", st.port);

        let html_resp = client.get(&format!("{base_url}/")).send().await.unwrap();
        let html_status = html_resp.status();
        let html = html_resp.text().await.unwrap();
        assert!(
            html.contains("Dream Atlas"),
            "status={html_status}, html_preview={}",
            &html[..html.len().min(200)]
        );

        // 错误 PIN 必须被拒绝
        let bad = client
            .post(&format!("{base_url}/api/drop"))
            .json(&serde_json::json!({
                "pin": "000000",
                "title": "测试梦",
                "content": "这是错误 PIN 的测试梦境",
                "dreamType": "lucid"
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(bad.status(), reqwest::StatusCode::UNAUTHORIZED);

        // 正确 PIN 成功入库
        let ok = client
            .post(&format!("{base_url}/api/drop"))
            .json(&serde_json::json!({
                "pin": st.pin,
                "title": "手机扫码捕梦测试",
                "content": "在醒来前看到一座悬浮于海面上的透明钟楼 [[透明钟楼]]。",
                "dreamType": "lucid"
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(ok.status(), reqwest::StatusCode::OK);
        assert_eq!(mgr.status().received_count, 1);

        let total: i64 = db
            .with_conn(|c| Ok(c.query_row("SELECT COUNT(*) FROM dreams", [], |r| r.get(0))?))
            .unwrap();
        assert_eq!(total, 11);

        let stopped = mgr.stop();
        assert!(!stopped.running);
    }
}
