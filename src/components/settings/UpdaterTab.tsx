import React from 'react';
import {
  UpdateChannel,
  UpdateCheckResultDto,
  UpdateConfigDto
} from '../../types/domain';

export interface UpdaterTabProps {
  updateConfig: UpdateConfigDto | null;
  updateCheck: UpdateCheckResultDto | null;
  updateChecking: boolean;
  onSaveUpdateConfig: (channel: UpdateChannel, autoCheck: boolean) => void;
  onCheckUpdate: (channel?: UpdateChannel) => void;
  onOpenUpdateModal: () => void;
}

/** Dual-channel auto-updater settings, version/EXE directory display, and update check controls. */
export const UpdaterTab: React.FC<UpdaterTabProps> = ({
  updateConfig,
  updateCheck,
  updateChecking,
  onSaveUpdateConfig,
  onCheckUpdate,
  onOpenUpdateModal
}) => {
  const activeChannel = updateConfig?.channel ?? 'dev';

  return (
    <div className="sec-card">
      <div className="sec-card-title">
        <span>🔄 软件更新与发布通道</span>
        <span className="mini-tag entity">
          当前 {activeChannel === 'dev' ? 'Dev 测试版' : 'Stable 稳定版'}
        </span>
      </div>

      <div className="update-channel-grid">
        <button
          type="button"
          className={`update-channel-card ${activeChannel === 'dev' ? 'active' : ''}`}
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
          onChange={e => onSaveUpdateConfig(activeChannel, e.target.checked)}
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
          onClick={() => onCheckUpdate(activeChannel)}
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
  );
};
