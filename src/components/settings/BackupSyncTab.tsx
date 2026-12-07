import React, { useEffect, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { bridge, isTauriRuntime } from '../../services/bridge';
import {
  BackupSnapshotInfoDto,
  VaultStatusDto,
  WebDavConfigDto
} from '../../types/domain';

export interface BackupSyncTabProps {
  status: VaultStatusDto | null;
  onBackupSnapshot: () => Promise<void> | void;
  onRefreshVault: () => Promise<void>;
  onSetPinLock: (pin: string | null) => void;
  onSetWatchDir: (dir: string | null) => void;
  onScanInboxNow: () => void;
  onToast: (msg: string) => void;
}

/** Local SQLite WAL snapshot backup/restore, inbox watch directory, PIN lock, and WebDAV E2E sync. */
export const BackupSyncTab: React.FC<BackupSyncTabProps> = ({
  status,
  onBackupSnapshot,
  onRefreshVault,
  onSetPinLock,
  onSetWatchDir,
  onScanInboxNow,
  onToast
}) => {
  const [pinInput, setPinInput] = useState('');

  // Backup & Restore state
  const [backups, setBackups] = useState<BackupSnapshotInfoDto[]>([]);
  const [confirmRestore, setConfirmRestore] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  // WebDAV state
  const [wdCfg, setWdCfg] = useState<WebDavConfigDto | null>(null);
  const [wdEnabled, setWdEnabled] = useState(false);
  const [wdEndpoint, setWdEndpoint] = useState('');
  const [wdUsername, setWdUsername] = useState('');
  const [wdRemotePath, setWdRemotePath] = useState('/DreamAtlas/dream-atlas-vault.daenc');
  const [wdIncludeMedia, setWdIncludeMedia] = useState(false);
  const [wdPassword, setWdPassword] = useState('');
  const [wdPassphrase, setWdPassphrase] = useState('');
  const [wdConflictMsg, setWdConflictMsg] = useState<string | null>(null);
  const [wdBusy, setWdBusy] = useState(false);

  const loadBackupAndSync = async () => {
    const [bRes, wRes] = await Promise.all([bridge.listBackups(), bridge.getWebDavConfig()]);
    if (bRes.ok && bRes.data) setBackups(bRes.data);
    if (wRes.ok && wRes.data) {
      setWdCfg(wRes.data);
      setWdEnabled(wRes.data.enabled);
      setWdEndpoint(wRes.data.endpoint);
      setWdUsername(wRes.data.username);
      setWdRemotePath(wRes.data.remotePath);
      setWdIncludeMedia(Boolean(wRes.data.includeMedia));
    }
  };

  useEffect(() => {
    setConfirmRestore(null);
    void loadBackupAndSync();
  }, []);

  const pickWatchFolder = async () => {
    if (!isTauriRuntime()) return;
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: '选择同步收件箱目录'
    });
    if (typeof selected === 'string' && selected) {
      onSetWatchDir(selected);
    }
  };

  const handleRestoreSnapshot = async (path: string) => {
    setRestoring(true);
    const res = await bridge.restoreBackupSnapshot(path);
    setRestoring(false);
    setConfirmRestore(null);
    if (res.ok) {
      await onRefreshVault();
      await loadBackupAndSync();
      onToast('已安全恢复该 SQLite 快照（恢复前状态已自动备份）');
    } else {
      onToast(res.error?.message ?? '快照恢复失败');
    }
  };

  const handleSaveWebDav = async () => {
    setWdBusy(true);
    const res = await bridge.saveWebDavConfig({
      enabled: wdEnabled,
      endpoint: wdEndpoint,
      username: wdUsername,
      remotePath: wdRemotePath,
      password: wdPassword || undefined,
      passphrase: wdPassphrase || undefined,
      includeMedia: wdIncludeMedia
    });
    setWdBusy(false);
    if (res.ok && res.data) {
      setWdCfg(res.data);
      setWdPassword('');
      setWdPassphrase('');
      onToast('已保存 WebDAV 与端到端加密同步配置（密码与口令存入系统密钥链）');
    } else {
      onToast(res.error?.message ?? '保存 WebDAV 配置失败');
    }
  };

  const handleTestWebDav = async () => {
    setWdBusy(true);
    const res = await bridge.testWebDavConnection();
    setWdBusy(false);
    onToast(res.ok && res.data ? res.data : res.error?.message ?? '连接测试失败');
  };

  const handlePushWebDav = async (force = false) => {
    setWdBusy(true);
    setWdConflictMsg(null);
    const res = await bridge.pushWebDavSync(wdPassphrase || undefined, force);
    setWdBusy(false);
    if (res.ok && res.data) {
      await loadBackupAndSync();
      onToast(res.data.message);
    } else {
      const msg = res.error?.message ?? '加密上传失败';
      if (msg.startsWith('CONFLICT:')) {
        setWdConflictMsg(msg.replace(/^CONFLICT:\s*/, ''));
      }
      onToast(msg);
    }
  };

  const handlePullWebDav = async () => {
    setWdBusy(true);
    setWdConflictMsg(null);
    const res = await bridge.pullWebDavSync(wdPassphrase || undefined);
    setWdBusy(false);
    if (res.ok && res.data) {
      await onRefreshVault();
      await loadBackupAndSync();
      onToast(res.data.message);
    } else {
      onToast(res.error?.message ?? '远端拉取解密失败');
    }
  };

  const renderSnapshotKind = (kind: string) => {
    if (kind === 'auto') return '每日自动';
    if (kind === 'pre_restore') return '恢复前保护';
    return '手动快照';
  };

  return (
    <>
      <div className="sec-card">
        <div className="sec-card-title">
          <span>💾 本地 SQLite 存储、轮转备份与一键恢复</span>
          {status?.sqliteVecEnabled && (
            <span className="mini-tag" style={{ color: 'var(--accent-teal)' }}>
              sqlite-vec 已激活
            </span>
          )}
        </div>
        <div
          style={{
            fontFamily: 'var(--font-mono)',
            fontSize: 11.5,
            color: 'var(--text-secondary)',
            marginBottom: 8
          }}
        >
          数据库位置：{status?.dbPath || 'browser://localStorage'}
        </div>
        <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
          桌面端每日首次启动会自动生成每日轮转备份（保留最近 7 天）＋ 最多 10 份手动 WAL 快照；恢复任意快照前会自动为当前库生成安全保护副本。
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          <button
            className="btn btn-primary btn-sm"
            onClick={async () => {
              await onBackupSnapshot();
              await loadBackupAndSync();
            }}
          >
            💾 立即生成 SQLite WAL 快照
          </button>
          {isTauriRuntime() && (
            <>
              <button className="btn btn-sm" onClick={() => void pickWatchFolder()}>
                📁 绑定同步收件箱目录
              </button>
              {status?.watchDir && (
                <button className="btn btn-sm" onClick={onScanInboxNow}>
                  🔄 扫描同步目录
                </button>
              )}
            </>
          )}
        </div>

        {backups.length > 0 && (
          <div className="backup-list">
            {backups.map(b => (
              <div key={b.path} className="backup-row">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span className="mini-tag">{renderSnapshotKind(b.kind)}</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {b.fileName}
                    </span>
                  </div>
                  <div className="muted" style={{ fontSize: 11, fontFamily: 'var(--font-mono)', marginTop: 2 }}>
                    {(b.sizeBytes / 1024).toFixed(1)} KB · {new Date(b.createdAt).toLocaleString()}
                  </div>
                </div>
                {confirmRestore === b.path ? (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="btn btn-danger btn-sm"
                      disabled={restoring}
                      onClick={() => void handleRestoreSnapshot(b.path)}
                    >
                      {restoring ? '恢复中…' : '确认覆盖恢复'}
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => setConfirmRestore(null)}
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    className="btn btn-sm"
                    onClick={() => setConfirmRestore(b.path)}
                  >
                    ↺ 恢复此快照
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {isTauriRuntime() && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12 }}>
            <input
              type="password"
              className="input"
              style={{ width: 220 }}
              value={pinInput}
              onChange={e => setPinInput(e.target.value)}
              placeholder="设置至少 4 位应用锁 PIN..."
            />
            <button
              className="btn btn-sm"
              onClick={() => {
                onSetPinLock(pinInput);
                setPinInput('');
              }}
            >
              {status?.hasPinLock ? '更新 Argon2id 锁' : '开启应用锁'}
            </button>
            {status?.hasPinLock && (
              <button className="btn btn-ghost btn-sm" onClick={() => onSetPinLock(null)}>
                关闭应用锁
              </button>
            )}
          </div>
        )}
      </div>

      <div className="sec-card">
        <div className="sec-card-title">
          <span>🔐 WebDAV 端到端加密同步（Argon2id + AES-256-GCM）</span>
          <span className="mini-tag entity">
            {wdCfg?.lastSyncAt ? '已配置' : '零明文上云'}
          </span>
        </div>
        <div className="muted" style={{ fontSize: 12, marginBottom: 10, lineHeight: 1.5 }}>
          本地先将 SQLite 快照用你的主口令通过 <strong>Argon2id + AES-256-GCM</strong> 加密为 <code>.daenc</code> 密文包后再上传坚果云 / Nextcloud / NAS，服务端看不到任何梦境正文。
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
          <div>
            <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>WebDAV 服务器地址</div>
            <input
              className="input"
              placeholder="https://dav.jianguoyun.com/dav/"
              value={wdEndpoint}
              onChange={e => setWdEndpoint(e.target.value)}
            />
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>远端备份路径</div>
            <input
              className="input"
              placeholder="/DreamAtlas/dream-atlas-vault.daenc"
              value={wdRemotePath}
              onChange={e => setWdRemotePath(e.target.value)}
            />
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>WebDAV 用户名</div>
            <input
              className="input"
              placeholder="例如：example@qq.com"
              value={wdUsername}
              onChange={e => setWdUsername(e.target.value)}
            />
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>
              应用专用密码 {wdCfg?.hasPassword ? '（✓ 已存入系统密钥链）' : ''}
            </div>
            <input
              type="password"
              className="input"
              placeholder={wdCfg?.hasPassword ? '留空保持原有密钥链密码' : '输入 WebDAV 应用密码'}
              value={wdPassword}
              onChange={e => setWdPassword(e.target.value)}
            />
          </div>
        </div>

        <div style={{ marginBottom: 10 }}>
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>
            端到端加密主口令（≥ 6 位，换机解密必填）{wdCfg?.hasPassphrase ? '（✓ 已存入系统密钥链）' : ''}
          </div>
          <input
            type="password"
            className="input"
            placeholder={wdCfg?.hasPassphrase ? '留空使用密钥链内保存的口令' : '设置仅自己知道的加密口令'}
            value={wdPassphrase}
            onChange={e => setWdPassphrase(e.target.value)}
          />
        </div>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 12.5,
            marginBottom: 10,
            cursor: 'pointer'
          }}
        >
          <input
            type="checkbox"
            checked={wdIncludeMedia}
            onChange={e => setWdIncludeMedia(e.target.checked)}
          />
          <span>同步语音录音与梦境视觉插画（打包为 DAENC02 加密归档，换机完整恢复多媒体）</span>
        </label>

        {wdCfg?.lastSyncAt && (
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 8 }}>
            最近同步：{new Date(wdCfg.lastSyncAt).toLocaleString()} · {wdCfg.lastSyncStatus}
          </div>
        )}

        {wdConflictMsg && (
          <div
            className="sec-card"
            style={{
              borderColor: 'rgba(245, 185, 113, 0.48)',
              background: 'rgba(245, 185, 113, 0.08)',
              marginBottom: 10,
              padding: '10px 12px'
            }}
          >
            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--accent-amber)', marginBottom: 6 }}>
              ⚠️ 检测到多端版本冲突：{wdConflictMsg}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                className="btn btn-teal btn-sm"
                disabled={wdBusy}
                onClick={() => void handlePullWebDav()}
              >
                ⬇ 先拉取远端恢复本地
              </button>
              <button
                className="btn btn-danger btn-sm"
                disabled={wdBusy}
                onClick={() => void handlePushWebDav(true)}
              >
                ⚠️ 强制以本机覆盖远端
              </button>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className="btn btn-sm"
            disabled={wdBusy}
            onClick={() => void handleSaveWebDav()}
          >
            保存同步配置
          </button>
          <button
            className="btn btn-sm"
            disabled={wdBusy}
            onClick={() => void handleTestWebDav()}
          >
            🔌 测试连接
          </button>
          <button
            className="btn btn-primary btn-sm"
            disabled={wdBusy}
            onClick={() => void handlePushWebDav(false)}
          >
            ⬆ 加密上传快照
          </button>
          <button
            className="btn btn-teal btn-sm"
            disabled={wdBusy}
            onClick={() => void handlePullWebDav()}
          >
            ⬇ 拉取解密并恢复
          </button>
        </div>
      </div>
    </>
  );
};
