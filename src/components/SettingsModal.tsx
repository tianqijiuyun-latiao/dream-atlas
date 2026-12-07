import React, { useEffect, useState } from 'react';
import {
  DesensitizeRuleDto,
  DesktopPrefsDto,
  LucidPrefsDto,
  ThemeId,
  UpdateChannel,
  UpdateCheckResultDto,
  UpdateConfigDto,
  VaultStatusDto
} from '../types/domain';
import { ProviderManager } from './ProviderManager';
import { RuntimeManager } from './RuntimeManager';
import { AppearanceTab } from './settings/AppearanceTab';
import { BackupSyncTab } from './settings/BackupSyncTab';
import { DesktopLucidTab } from './settings/DesktopLucidTab';
import { UpdaterTab } from './settings/UpdaterTab';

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

const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: 'appearance', label: '🎨 外观与脱敏' },
  { id: 'ai', label: '🤖 AI 与运行时' },
  { id: 'backup', label: '💾 备份与加密同步' },
  { id: 'desktop', label: '🖥️ 托盘与清醒梦' },
  { id: 'updater', label: '🔄 更新通道' }
];

/** System settings modal shell coordinating appearance, AI, backup/sync, desktop/lucid, and updater tabs. */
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

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
  }, [open, initialTab]);

  if (!open) return null;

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
            <AppearanceTab
              theme={theme}
              celebrationEnabled={celebrationEnabled}
              rules={rules}
              onChangeTheme={onChangeTheme}
              onChangeCelebrationEnabled={onChangeCelebrationEnabled}
              onAddRule={onAddRule}
              onRemoveRule={onRemoveRule}
            />
          )}

          {tab === 'ai' && (
            <>
              <ProviderManager />
              <RuntimeManager onToast={onToast} />
            </>
          )}

          {tab === 'backup' && (
            <BackupSyncTab
              status={status}
              onBackupSnapshot={onBackupSnapshot}
              onRefreshVault={onRefreshVault}
              onSetPinLock={onSetPinLock}
              onSetWatchDir={onSetWatchDir}
              onScanInboxNow={onScanInboxNow}
              onToast={onToast}
            />
          )}

          {tab === 'desktop' && (
            <DesktopLucidTab
              lucidPrefs={lucidPrefs}
              onSaveLucidPrefs={onSaveLucidPrefs}
              onDesktopPrefsSaved={onDesktopPrefsSaved}
              onToast={onToast}
            />
          )}

          {tab === 'updater' && (
            <UpdaterTab
              updateConfig={updateConfig}
              updateCheck={updateCheck}
              updateChecking={updateChecking}
              onSaveUpdateConfig={onSaveUpdateConfig}
              onCheckUpdate={onCheckUpdate}
              onOpenUpdateModal={onOpenUpdateModal}
            />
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
