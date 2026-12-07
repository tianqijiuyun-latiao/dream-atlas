import React, { useEffect, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { bridge, isTauriRuntime } from '../services/bridge';
import {
  BackupSnapshotInfoDto,
  DesensitizeRuleDto,
  DesktopPrefsDto,
  LucidPrefsDto,
  ThemeId,
  UpdateChannel,
  UpdateCheckResultDto,
  UpdateConfigDto,
  VaultStatusDto,
  WebDavConfigDto
} from '../types/domain';
import { ProviderManager } from './ProviderManager';
import { RuntimeManager } from './RuntimeManager';

export type SettingsTab = 'appearance' | 'ai' | 'backup' | 'desktop' | 'updater';

export interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  theme: ThemeId;
  celebrationEnabled: boolean;
  status: VaultStatusDto | null;
  rules: DesensitizeRuleDto[];
  updateConfig: UpdateConfigDto | null;
  updateCheck: UpdateCheckResultDto | null;
  updateChecking: boolean;
  lucidPrefs: LucidPrefsDto;
  onClose: () => void;
  onDesktopPrefsSaved?: (prefs: DesktopPrefsDto) => void;
  onChangeTheme: (t: ThemeId) => void;
  onChangeCelebrationEnabled: (enabled: boolean) => void;
  onBackupSnapshot: () => Promise<void> | void;
  onRefreshVault: () => Promise<void>;
  onSetPinLock: (pin: string | null) => void;
  onSetWatchDir: (dir: string | null) => void;
  onScanInboxNow: () => void;
  onAddRule: (findText: string, replaceText: string) => void;
  onRemoveRule: (id: string) => void;
  onResetDemo: () => void;
  onSaveUpdateConfig: (channel: UpdateChannel, autoCheck: boolean) => void;
  onCheckUpdate: (channel?: UpdateChannel) => void;
  onOpenUpdateModal: () => void;
  onSaveLucidPrefs: (prefs: LucidPrefsDto) => void;
  onToast?: (msg: string) => void;
}

const HOTKEY_PRESETS = ['Alt+Shift+D', 'Ctrl+Shift+D', 'Ctrl+Alt+D', 'Alt+Shift+N'];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = 'appearance',
  theme,
  celebrationEnabled,
  status,
  rules,
  updateConfig,
  updateCheck,
  updateChecking,
  lucidPrefs,
  onClose,
  onDesktopPrefsSaved,
  onChangeTheme,
  onChangeCelebrationEnabled,
  onBackupSnapshot,
  onRefreshVault,
  onSetPinLock,
  onSetWatchDir,
  onScanInboxNow,
  onAddRule,
  onRemoveRule,
  onResetDemo,
  onSaveUpdateConfig,
  onCheckUpdate,
  onOpenUpdateModal,
  onSaveLucidPrefs,
  onToast = () => {}
}) => {
  const [tab, setTab] = useState<SettingsTab>('appearance');
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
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

  // Desktop tray & hotkey state
  const [desktopPrefs, setDesktopPrefs] = useState<DesktopPrefsDto>({
    closeToTray: false,
    zenHotkey: 'Alt+Shift+D',
    autostart: false
  });
  const [desktopBusy, setDesktopBusy] = useState(false);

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
    if (!open) return;
    setTab(initialTab);
    setConfirmRestore(null);
    void loadBackupAndSync();
    void bridge.getDesktopPrefs().then(res => {
      if (res.ok && res.data) setDesktopPrefs(res.data);
    });
  }, [open, initialTab]);

  if (!open) return null;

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

  const handleSaveDesktopPrefs = async () => {
    setDesktopBusy(true);
    const res = await bridge.saveDesktopPrefs(
      desktopPrefs.closeToTray,
      desktopPrefs.zenHotkey,
      desktopPrefs.autostart
    );
    setDesktopBusy(false);
    if (res.ok && res.data) {
      setDesktopPrefs(res.data);
      onDesktopPrefsSaved?.(res.data);
      onToast(
        `已应用桌面偏好：全局速记热键 ${res.data.zenHotkey}${res.data.closeToTray ? ' · 关闭最小化到托盘' : ''}${res.data.autostart ? ' · 开机自启' : ''}`
      );
    } else {
      onToast(res.error?.message ?? '保存桌面偏好失败');
    }
  };

  const TABS: Array<{ id: SettingsTab; label: string }> = [
    { id: 'appearance', label: '🎨 外观与脱敏' },
    { id: 'ai', label: '🤖 AI 与运行时' },
    { id: 'backup', label: '💾 备份与加密同步' },
    { id: 'desktop', label: '🖥️ 托盘与清醒梦' },
    { id: 'updater', label: '🔄 更新通道' }
  ];

  return (
    <div
      className="modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal wide" style={{ maxWidth: 820 }}>
        <div className="modal-header">
          <div className="modal-title">⚙ 系统设置 · AI 引擎 · 灾备同步 · 更新通道</div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="settings-tabs">
          {TABS.map(item => (
            <button
              key={item.id}
              type="button"
              className={`settings-tab-btn ${tab === item.id ? 'active' : ''}`}
              onClick={() => setTab(item.id)}
            >
              <span>{item.label}</span>
              {item.id === 'updater' && updateCheck?.hasUpdate && (
                <span className="settings-tab-dot" title="发现新版本" />
              )}
            </button>
          ))}
        </div>

        <div className="modal-body" style={{ gap: 14 }}>
          {tab === 'appearance' && (
            <>
              <div className="sec-card">
                <div className="sec-card-title">
                  <span>🎨 界面主题皮肤</span>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    className={`btn ${theme === 'starlight' ? 'btn-primary' : ''}`}
                    onClick={() => onChangeTheme('starlight')}
                  >
                    🌌 星夜天文台 (默认)
                  </button>
                  <button
                    className={`btn ${theme === 'dreamcore' ? 'btn-primary' : ''}`}
                    onClick={() => onChangeTheme('dreamcore')}
                  >
                    🔮 梦核暮紫
                  </button>
                  <button
                    className={`btn ${theme === 'morning' ? 'btn-primary' : ''}`}
                    onClick={() => onChangeTheme('morning')}
                  >
                    ☀️ 晨雾纸张 (浅色)
                  </button>
                </div>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    marginTop: 10,
                    fontSize: 12.5,
                    cursor: 'pointer',
                    color: 'var(--text-secondary)'
                  }}
                >
                  <input
                    type="checkbox"
                    checked={celebrationEnabled}
                    onChange={e => onChangeCelebrationEnabled(e.target.checked)}
                  />
                  <span>🎉 开启星轨连续观测里程碑庆祝动效（关闭后仍保留徽章与连签统计）</span>
                </label>
              </div>

              <div className="sec-card">
                <div className="sec-card-title">
                  <span>🛡️ 全局隐私脱敏词典（发布及导出海报时单遍无级联替换）</span>
                </div>
                {rules.map(r => (
                  <div
                    key={r.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      marginBottom: 6,
                      fontSize: 12.5
                    }}
                  >
                    <span className="mini-tag">{r.findText}</span>
                    <span>→</span>
                    <span className="mini-tag" style={{ color: 'var(--accent-teal)' }}>
                      {r.replaceText}
                    </span>
                    <button className="btn btn-ghost btn-sm" onClick={() => onRemoveRule(r.id)}>
                      删除
                    </button>
                  </div>
                ))}
                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                  <input
                    type="text"
                    className="input"
                    placeholder="敏感词/真名，如：陈某"
                    style={{ flex: 1 }}
                    value={findText}
                    onChange={e => setFindText(e.target.value)}
                  />
                  <input
                    type="text"
                    className="input"
                    placeholder="替换为，如：[同事C]"
                    style={{ flex: 1 }}
                    value={replaceText}
                    onChange={e => setReplaceText(e.target.value)}
                  />
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      if (!findText.trim() || !replaceText.trim()) return;
                      onAddRule(findText.trim(), replaceText.trim());
                      setFindText('');
                      setReplaceText('');
                    }}
                  >
                    添加规则
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'ai' && (
            <>
              <ProviderManager />
              <RuntimeManager onToast={onToast} />
            </>
          )}

          {tab === 'backup' && (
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
                            <span className="mini-tag">
                              {b.kind === 'auto' ? '每日自动' : b.kind === 'pre_restore' ? '恢复前保护' : '手动快照'}
                            </span>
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
          )}

          {tab === 'desktop' && (
            <>
              <div className="sec-card">
                <div className="sec-card-title">
                  <span>🖥️ 常驻托盘与全局晨间速记热键</span>
                </div>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 13,
                    marginBottom: 10,
                    cursor: 'pointer'
                  }}
                >
                  <input
                    type="checkbox"
                    checked={desktopPrefs.closeToTray}
                    onChange={e =>
                      setDesktopPrefs(p => ({ ...p, closeToTray: e.target.checked }))
                    }
                  />
                  <span>点击窗口关闭按钮时隐藏至系统托盘（右键托盘图标可彻底退出）</span>
                </label>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 13,
                    marginBottom: 12,
                    cursor: 'pointer'
                  }}
                >
                  <input
                    type="checkbox"
                    checked={desktopPrefs.autostart}
                    onChange={e =>
                      setDesktopPrefs(p => ({ ...p, autostart: e.target.checked }))
                    }
                  />
                  <span>开机自动启动 Dream Atlas（写入 Windows 当前用户启动项，配合托盘实现全天候梦境捕捉）</span>
                </label>

                <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
                  全局一键唤醒「晨间 60s 暗光速记」快捷键（推荐预设或输入组合，如 <code>Alt+Shift+D</code>）：
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                  {HOTKEY_PRESETS.map(hk => (
                    <button
                      key={hk}
                      type="button"
                      className={`btn btn-sm ${desktopPrefs.zenHotkey === hk ? 'btn-primary' : ''}`}
                      onClick={() => setDesktopPrefs(p => ({ ...p, zenHotkey: hk }))}
                    >
                      {hk}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    className="input"
                    style={{ maxWidth: 240, fontFamily: 'var(--font-mono)' }}
                    value={desktopPrefs.zenHotkey}
                    onChange={e =>
                      setDesktopPrefs(p => ({ ...p, zenHotkey: e.target.value }))
                    }
                    placeholder="Alt+Shift+D"
                  />
                  <button
                    className="btn btn-teal btn-sm"
                    disabled={desktopBusy}
                    onClick={() => void handleSaveDesktopPrefs()}
                  >
                    {desktopBusy ? '应用中…' : '保存并生效'}
                  </button>
                </div>
              </div>

              <div className="sec-card">
                <div className="sec-card-title">
                  <span>🌀 清醒梦 · 现实检验（Reality Check）定时提醒</span>
                  <span className="mini-tag entity">
                    {lucidPrefs.enabled ? '已开启' : '未开启'}
                  </span>
                </div>
                <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
                  在白天清醒时段每隔固定时间发送温和提醒，并附带你在「洞察 → 梦兆雷达」中钉选的个人梦兆，帮助建立条件反射。
                </div>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 13,
                    marginBottom: 10,
                    cursor: 'pointer'
                  }}
                >
                  <input
                    type="checkbox"
                    checked={lucidPrefs.enabled}
                    onChange={e =>
                      onSaveLucidPrefs({ ...lucidPrefs, enabled: e.target.checked })
                    }
                  />
                  <span>启用日间温和现实检验提示（应用运行期间自动触发）</span>
                </label>

                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                  <label style={{ fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span>间隔</span>
                    <select
                      className="input"
                      style={{ width: 110 }}
                      value={lucidPrefs.intervalMinutes}
                      onChange={e =>
                        onSaveLucidPrefs({
                          ...lucidPrefs,
                          intervalMinutes: Number(e.target.value) || 90
                        })
                      }
                    >
                      <option value={45}>45 分钟</option>
                      <option value={60}>60 分钟</option>
                      <option value={90}>90 分钟</option>
                      <option value={120}>120 分钟</option>
                      <option value={180}>180 分钟</option>
                    </select>
                  </label>

                  <label style={{ fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span>活跃时段</span>
                    <input
                      type="number"
                      min={0}
                      max={23}
                      className="input"
                      style={{ width: 64 }}
                      value={lucidPrefs.startHour}
                      onChange={e =>
                        onSaveLucidPrefs({
                          ...lucidPrefs,
                          startHour: Math.max(0, Math.min(23, Number(e.target.value) || 9))
                        })
                      }
                    />
                    <span>:00 —</span>
                    <input
                      type="number"
                      min={0}
                      max={23}
                      className="input"
                      style={{ width: 64 }}
                      value={lucidPrefs.endHour}
                      onChange={e =>
                        onSaveLucidPrefs({
                          ...lucidPrefs,
                          endHour: Math.max(0, Math.min(23, Number(e.target.value) || 22))
                        })
                      }
                    />
                    <span>:00</span>
                  </label>
                </div>

                {lucidPrefs.pinnedSigns.length > 0 && (
                  <div style={{ marginTop: 10, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <span className="muted" style={{ fontSize: 11.5 }}>已钉选梦兆锚点：</span>
                    {lucidPrefs.pinnedSigns.map(sign => (
                      <span key={sign} className="mini-tag entity">
                        🌀 {sign}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'updater' && (
            <div className="sec-card">
              <div className="sec-card-title">
                <span>🔄 软件更新与发布通道</span>
                <span className="mini-tag entity">
                  当前 {(updateConfig?.channel ?? 'dev') === 'dev' ? 'Dev 测试版' : 'Stable 稳定版'}
                </span>
              </div>

              <div className="update-channel-grid">
                <button
                  type="button"
                  className={`update-channel-card ${(updateConfig?.channel ?? 'dev') === 'dev' ? 'active' : ''}`}
                  onClick={() => onSaveUpdateConfig('dev', updateConfig?.autoCheck ?? true)}
                >
                  <div style={{ fontWeight: 700, fontSize: 13 }}>🧪 Dev 测试版（默认）</div>
                  <div className="muted" style={{ fontSize: 11.5, marginTop: 4, lineHeight: 1.5 }}>
                    跟随 GitHub <code>dev</code> 分支每次合并自动构建的 Rolling Pre-release，第一时间体验新功能。
                  </div>
                </button>

                <button
                  type="button"
                  className={`update-channel-card ${updateConfig?.channel === 'stable' ? 'active' : ''}`}
                  onClick={() => onSaveUpdateConfig('stable', updateConfig?.autoCheck ?? true)}
                >
                  <div style={{ fontWeight: 700, fontSize: 13 }}>🛡️ Stable 稳定版</div>
                  <div className="muted" style={{ fontSize: 11.5, marginTop: 4, lineHeight: 1.5 }}>
                    仅接收 <code>release</code> 分支通过验证并镜像至 <code>main</code> 的正式版本（v1.0.0+）。
                  </div>
                </button>
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 12.5,
                  marginTop: 10,
                  cursor: 'pointer'
                }}
              >
                <input
                  type="checkbox"
                  checked={updateConfig?.autoCheck ?? true}
                  onChange={e =>
                    onSaveUpdateConfig(updateConfig?.channel ?? 'dev', e.target.checked)
                  }
                />
                <span>启动后自动静默检测所选通道更新，并在右上角标题栏提示</span>
              </label>

              <div
                className="muted"
                style={{
                  fontSize: 11.5,
                  marginTop: 10,
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: 'rgba(148, 163, 184, 0.08)',
                  fontFamily: 'var(--font-mono)',
                  lineHeight: 1.6,
                  wordBreak: 'break-all'
                }}
              >
                <div>
                  当前版本：{updateConfig?.currentVersion ?? '1.0.0'} · Build SHA:{' '}
                  {updateConfig?.currentSha ?? 'local'}
                </div>
                <div>更新目录：{updateConfig?.currentExeDir ?? '当前运行目录'}（原地替换升级，不硬编码 C 盘）</div>
              </div>

              <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={updateChecking}
                  onClick={() => onCheckUpdate(updateConfig?.channel ?? 'dev')}
                >
                  {updateChecking ? '正在检查远端版本…' : '🔄 立即检查更新'}
                </button>

                {updateCheck?.hasUpdate ? (
                  <button
                    type="button"
                    className="btn btn-teal btn-sm"
                    onClick={onOpenUpdateModal}
                  >
                    🚀 发现新版本 {updateCheck.latestVersion} · 查看并升级
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={onOpenUpdateModal}
                  >
                    打开更新详情面板
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn btn-sm" style={{ color: 'var(--danger)' }} onClick={onResetDemo}>
            ↺ 重置演示数据
          </button>
          <button className="btn btn-primary btn-sm" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
