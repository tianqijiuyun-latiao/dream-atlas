import React, { useEffect, useMemo, useRef, useState } from 'react';
import { encodeQrMatrix } from '../core/qrCode';
import { bridge } from '../services/bridge';
import { LanDropStatusDto } from '../types/domain';

export interface LanDropModalProps {
  open: boolean;
  onClose: () => void;
  onRefreshVault: () => Promise<void>;
  onToast: (msg: string) => void;
  onStatusChange?: (running: boolean) => void;
}

const POLL_INTERVAL_MS = 2500;
const QR_SIZE_PX = 200;
const QR_MARGIN = 3;
const QR_FG = '#0f172a';
const QR_BG = '#ffffff';

interface QrPathModel {
  total: number;
  pathD: string;
}

function buildQrPathModel(text: string, margin: number): QrPathModel | null {
  if (!text.trim()) return null;
  try {
    const matrix = encodeQrMatrix(text);
    const total = matrix.size + margin * 2;
    const parts: string[] = [];

    for (let r = 0; r < matrix.size; r++) {
      const row = matrix.modules[r];
      let c = 0;
      while (c < matrix.size) {
        if (!row[c]) {
          c++;
          continue;
        }
        let run = 1;
        while (c + run < matrix.size && row[c + run]) {
          run++;
        }
        parts.push(`M${c + margin},${r + margin}h${run}v1h-${run}z`);
        c += run;
      }
    }

    return { total, pathD: parts.join('') };
  } catch {
    return null;
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for restricted webview contexts
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

const QrCodeSvg: React.FC<{ value: string }> = ({ value }) => {
  const model = useMemo(() => buildQrPathModel(value, QR_MARGIN), [value]);

  if (!model) {
    return (
      <div
        className="muted"
        style={{
          width: QR_SIZE_PX,
          height: QR_SIZE_PX,
          display: 'grid',
          placeItems: 'center',
          fontSize: 12,
          textAlign: 'center',
          padding: 12
        }}
      >
        二维码生成失败，请使用下方链接或 PIN 配对
      </div>
    );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${model.total} ${model.total}`}
      width={QR_SIZE_PX}
      height={QR_SIZE_PX}
      shapeRendering="crispEdges"
      role="img"
      aria-label="局域网传梦二维码"
      style={{ display: 'block', borderRadius: 6 }}
    >
      <rect width={model.total} height={model.total} fill={QR_BG} />
      <path d={model.pathD} fill={QR_FG} />
    </svg>
  );
};

export const LanDropModal: React.FC<LanDropModalProps> = ({
  open,
  onClose,
  onRefreshVault,
  onToast,
  onStatusChange
}) => {
  const [status, setStatus] = useState<LanDropStatusDto | null>(null);
  const [selectedIp, setSelectedIp] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const prevCountRef = useRef<number | null>(null);
  const onRefreshVaultRef = useRef(onRefreshVault);
  const onToastRef = useRef(onToast);
  const onStatusChangeRef = useRef(onStatusChange);

  useEffect(() => {
    onRefreshVaultRef.current = onRefreshVault;
  }, [onRefreshVault]);

  useEffect(() => {
    onToastRef.current = onToast;
  }, [onToast]);

  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);

  // Initialize status and auto-start service seamlessly when modal opens
  useEffect(() => {
    if (!open) {
      prevCountRef.current = null;
      setCopied(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const initService = async () => {
      const statusRes = await bridge.getLanDropStatus();
      if (cancelled) return;

      if (!statusRes.ok || !statusRes.data) {
        setError(statusRes.error?.message ?? '获取局域网服务状态失败');
        setLoading(false);
        return;
      }

      if (statusRes.data.running) {
        prevCountRef.current = statusRes.data.receivedCount;
        setStatus(statusRes.data);
        setSelectedIp(prev =>
          prev && statusRes.data?.localIps?.includes(prev)
            ? prev
            : statusRes.data?.localIps?.[0] ?? ''
        );
        onStatusChangeRef.current?.(true);
        setLoading(false);
        return;
      }

      const startRes = await bridge.startLanDrop();
      if (cancelled) return;

      if (startRes.ok && startRes.data) {
        prevCountRef.current = startRes.data.receivedCount;
        setStatus(startRes.data);
        setSelectedIp(startRes.data.localIps?.[0] ?? '');
        onStatusChangeRef.current?.(startRes.data.running);
      } else {
        prevCountRef.current = statusRes.data.receivedCount;
        setStatus(statusRes.data);
        onStatusChangeRef.current?.(false);
        setError(startRes.error?.message ?? '启动局域网接收服务失败');
      }
      setLoading(false);
    };

    void initService();

    return () => {
      cancelled = true;
    };
  }, [open]);

  // Poll status every 2.5s while open and running to update receivedCount live
  useEffect(() => {
    if (!open || !status?.running) return;

    let cancelled = false;
    const timer = window.setInterval(async () => {
      const res = await bridge.getLanDropStatus();
      if (cancelled || !res.ok || !res.data) return;

      const next = res.data;
      const prevCount = prevCountRef.current;
      prevCountRef.current = next.receivedCount;
      setStatus(next);

      if (prevCount !== null && next.receivedCount > prevCount) {
        const delta = next.receivedCount - prevCount;
        void onRefreshVaultRef.current();
        onToastRef.current(`📥 已从手机接收 ${delta} 条新梦境并同步入库`);
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, status?.running]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const isRunning = Boolean(status?.running);
  const localIps = status?.localIps && status.localIps.length > 0 ? status.localIps : [];
  const activeUrl = useMemo(() => {
    if (!status) return '';
    if (selectedIp && status.port > 0 && status.pin) {
      return `http://${selectedIp}:${status.port}/?pin=${status.pin}`;
    }
    return status.url;
  }, [status, selectedIp]);
  const formattedPin = status?.pin
    ? status.pin.replace(/(\d{3})(?=\d)/g, '$1 ')
    : '------';

  const handleToggleService = async () => {
    setToggling(true);
    setError(null);

    const res = isRunning
      ? await bridge.stopLanDrop()
      : await bridge.startLanDrop();

    setToggling(false);

    if (!res.ok || !res.data) {
      setError(res.error?.message ?? (isRunning ? '停止服务失败' : '开启服务失败'));
      return;
    }

    prevCountRef.current = res.data.receivedCount;
    setStatus(res.data);
    if (res.data.localIps?.length) {
      setSelectedIp(prev =>
        prev && res.data?.localIps?.includes(prev) ? prev : res.data?.localIps?.[0] ?? ''
      );
    }
    onStatusChangeRef.current?.(res.data.running);
    onToast(res.data.running ? '📡 局域网接收服务已开启' : '⏹ 已停止局域网监听');
  };

  const handleCopyUrl = async () => {
    if (!activeUrl) return;
    const ok = await copyTextToClipboard(activeUrl);
    if (!ok) {
      onToast('复制失败，请手动选中链接复制');
      return;
    }
    setCopied(true);
    onToast('已复制局域网传梦链接');
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" style={{ maxWidth: 540 }}>
        <div className="modal-header">
          <div className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>📱 手机局域网秒传</span>
            <span
              className="mini-tag entity"
              style={
                isRunning
                  ? {
                      background: 'var(--accent-teal-soft)',
                      color: 'var(--accent-teal)',
                      borderColor: 'rgba(56, 226, 199, 0.35)'
                    }
                  : {
                      background: 'rgba(140, 160, 210, 0.12)',
                      color: 'var(--text-secondary)',
                      borderColor: 'var(--border-subtle)'
                    }
              }
            >
              {loading ? '连接中…' : isRunning ? '● 监听中' : '○ 已停止'}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label="关闭"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="modal-body" style={{ gap: 14 }}>
          <div
            className="sec-card"
            style={{
              background: 'rgba(56, 226, 199, 0.06)',
              borderColor: 'rgba(56, 226, 199, 0.24)',
              fontSize: 12.5,
              color: 'var(--text-primary)',
              lineHeight: 1.55
            }}
          >
            手机连同一 Wi-Fi → 微信/相机扫一扫 → 语音或打字秒传电脑梦库，不经云端
          </div>

          {error && (
            <div
              className="sec-card"
              style={{
                borderColor: 'rgba(248, 113, 113, 0.45)',
                background: 'rgba(248, 113, 113, 0.08)',
                color: 'var(--danger)',
                fontSize: 12.5
              }}
            >
              ⚠ {error}
            </div>
          )}

          {loading ? (
            <div
              className="sec-card"
              style={{
                padding: '36px 16px',
                textAlign: 'center',
                color: 'var(--text-secondary)',
                fontSize: 13
              }}
            >
              正在启动局域网接收服务…
            </div>
          ) : isRunning && status ? (
            <>
              <div
                className="sec-card"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: 18,
                  padding: 16
                }}
              >
                <div
                  style={{
                    background: '#ffffff',
                    padding: 10,
                    borderRadius: 12,
                    border: '1px solid var(--border-subtle)',
                    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.22)',
                    flexShrink: 0,
                    margin: '0 auto'
                  }}
                >
                  <QrCodeSvg value={activeUrl} />
                </div>

                <div
                  style={{
                    flex: '1 1 200px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 12
                  }}
                >
                  <div
                    style={{
                      background: 'var(--bg-panel)',
                      border: '1px solid var(--border-strong)',
                      borderRadius: 10,
                      padding: '10px 12px',
                      textAlign: 'center'
                    }}
                  >
                    <div className="muted" style={{ fontSize: 11, marginBottom: 4 }}>
                      6 位安全配对 PIN 码
                    </div>
                    <div
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 28,
                        fontWeight: 800,
                        letterSpacing: 4,
                        color: 'var(--accent-primary)',
                        lineHeight: 1.2
                      }}
                    >
                      {formattedPin}
                    </div>
                  </div>

                  <div
                    style={{
                      background: 'var(--bg-panel)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 10,
                      padding: '10px 12px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between'
                    }}
                  >
                    <div>
                      <div className="muted" style={{ fontSize: 11 }}>本次已接收梦境</div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                        每 2.5 秒实时同步
                      </div>
                    </div>
                    <div
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 22,
                        fontWeight: 700,
                        color: 'var(--accent-teal)'
                      }}
                    >
                      {status.receivedCount}
                      <span style={{ fontSize: 12, fontWeight: 500, marginLeft: 4 }}>条</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="sec-card">
                <div className="sec-card-title" style={{ marginBottom: 6 }}>
                  <span>🔗 局域网访问地址</span>
                  {status.port > 0 && (
                    <span className="muted" style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                      Port :{status.port}
                    </span>
                  )}
                </div>
                {localIps.length > 1 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                    <span className="muted" style={{ fontSize: 11.5, whiteSpace: 'nowrap' }}>
                      网卡 IP（多网卡/VPN 时可切换）：
                    </span>
                    <select
                      className="input"
                      style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: 12 }}
                      value={selectedIp || localIps[0]}
                      onChange={e => setSelectedIp(e.target.value)}
                    >
                      {localIps.map(ip => (
                        <option key={ip} value={ip}>
                          {ip}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="text"
                    readOnly
                    className="input"
                    value={activeUrl}
                    onFocus={e => e.currentTarget.select()}
                    style={{
                      flex: 1,
                      fontFamily: 'var(--font-mono)',
                      fontSize: 12,
                      color: 'var(--text-primary)'
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleCopyUrl}
                  >
                    {copied ? '✓ 已复制' : '📋 复制链接'}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div
              className="sec-card"
              style={{
                padding: '28px 18px',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 12
              }}
            >
              <div style={{ fontSize: 28 }}>📡</div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>局域网接收服务未开启</div>
              <div className="muted" style={{ fontSize: 12.5, maxWidth: 360 }}>
                开启后将生成仅限当前局域网可用的临时二维码与 6 位 PIN 码，手机扫码即可秒传梦境到本机。
              </div>
              <button
                type="button"
                className="btn btn-teal"
                disabled={toggling}
                onClick={handleToggleService}
              >
                {toggling ? '正在开启…' : '📡 开启局域网接收服务'}
              </button>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {isRunning ? (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={loading || toggling}
                onClick={handleToggleService}
              >
                {toggling ? '停止中…' : '⏹ 停止监听'}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-teal btn-sm"
                disabled={loading || toggling}
                onClick={handleToggleService}
              >
                {toggling ? '开启中…' : '📡 开启局域网接收服务'}
              </button>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                void onRefreshVault();
                onToast('已刷新梦库');
              }}
            >
              🔄 刷新梦库
            </button>
            <button type="button" className="btn btn-sm" onClick={onClose}>
              关闭
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
