import React from 'react';
import {
  UpdateChannel,
  UpdateCheckResultDto,
  UpdateConfigDto,
  UpdateDownloadResultDto,
  UpdateProgressEvent
} from '../types/domain';
import { MarkdownView } from './MarkdownView';

interface UpdateModalProps {
  open: boolean;
  config: UpdateConfigDto | null;
  checkResult: UpdateCheckResultDto | null;
  checking: boolean;
  downloading: boolean;
  progress: UpdateProgressEvent | null;
  staged: UpdateDownloadResultDto | null;
  error: string | null;
  onClose: () => void;
  onRecheck: (channel?: UpdateChannel) => void;
  onStartDownload: () => void;
  onCancelDownload: () => void;
  onApplyAndRestart: () => void;
  onSkipVersion?: (version: string) => void;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  open,
  config,
  checkResult,
  checking,
  downloading,
  progress,
  staged,
  error,
  onClose,
  onRecheck,
  onStartDownload,
  onCancelDownload,
  onApplyAndRestart,
  onSkipVersion
}) => {
  if (!open) return null;

  const activeChannel = checkResult?.channel ?? config?.channel ?? 'dev';
  const installDir = checkResult?.installDir || config?.currentExeDir || '当前运行目录';
  const currentVersion = checkResult?.currentVersion || config?.currentVersion || '1.0.0';
  const currentSha = checkResult?.currentSha || config?.currentSha || 'local';

  return (
    <div
      className="modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget && !downloading) onClose();
      }}
    >
      <div className="modal wide" style={{ maxWidth: 640 }}>
        <div className="modal-header">
          <div className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>🔄 Dream Atlas 版本更新</span>
            <span className="mini-tag entity">
              {activeChannel === 'dev' ? '🧪 Dev 测试通道' : '🛡️ Stable 稳定通道'}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={downloading}
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="modal-body" style={{ gap: 14 }}>
          {/* 版本与安装路径概览 */}
          <div className="update-summary-grid">
            <div className="sec-card">
              <div className="muted" style={{ fontSize: 11.5 }}>当前运行版本</div>
              <div style={{ fontWeight: 700, fontSize: 14.5, marginTop: 4 }}>
                {currentVersion}
              </div>
              <div className="muted" style={{ fontFamily: 'var(--font-mono)', fontSize: 11, marginTop: 2 }}>
                SHA: {currentSha}
              </div>
            </div>

            <div className="sec-card">
              <div className="muted" style={{ fontSize: 11.5 }}>远端最新版本</div>
              <div
                style={{
                  fontWeight: 700,
                  fontSize: 14.5,
                  marginTop: 4,
                  color: checkResult?.hasUpdate ? 'var(--accent-teal)' : 'var(--text-primary)'
                }}
              >
                {checkResult?.latestVersion || (checking ? '检查中…' : '暂无远端版本')}
              </div>
              <div className="muted" style={{ fontFamily: 'var(--font-mono)', fontSize: 11, marginTop: 2 }}>
                Tag: {checkResult?.tag || '—'}
                {checkResult?.latestSha ? ` · SHA: ${checkResult.latestSha}` : ''}
              </div>
            </div>
          </div>

          <div className="sec-card" style={{ padding: '10px 12px' }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
              📍 更新位置与方式（不写入硬编码 C 盘路径）
            </div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--text-secondary)', wordBreak: 'break-all' }}>
              目标目录：{installDir}
            </div>
            <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
              {checkResult?.asset?.kind === 'portable'
                ? '✅ 将校验 SHA256 后自动关闭当前窗口，并在上述当前所在目录原地替换可执行文件后自动重启新版（若异常自动回滚）。'
                : checkResult?.asset
                  ? `📦 当前包类型为 ${checkResult.asset.kind}，下载校验后将自动关闭当前程序并启动安装向导。`
                  : 'ℹ️ 请点击重新检查以匹配当前系统架构的安装包。'}
            </div>
          </div>

          {error && (
            <div
              className="sec-card"
              style={{
                borderColor: 'rgba(248, 113, 113, 0.5)',
                background: 'rgba(248, 113, 113, 0.08)',
                color: 'var(--danger)',
                fontSize: 12.5
              }}
            >
              ⚠ {error}
            </div>
          )}

          {/* 更新日志 */}
          {checkResult?.releaseNotes && (
            <div className="sec-card" style={{ maxHeight: 220, overflowY: 'auto' }}>
              <div className="sec-card-title">
                <span>📝 更新日志</span>
              </div>
              <div style={{ fontSize: 12.5 }}>
                <MarkdownView content={checkResult.releaseNotes} />
              </div>
            </div>
          )}

          {/* 下载进度条 */}
          {(downloading || progress) && !staged && (
            <div className="sec-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                <span>{progress?.message || '正在下载更新包…'}</span>
                <span style={{ fontFamily: 'var(--font-mono)' }}>{progress?.percent ?? 0}%</span>
              </div>
              <div className="update-progress-track">
                <div
                  className="update-progress-fill"
                  style={{ width: `${Math.min(100, progress?.percent ?? 0)}%` }}
                />
              </div>
            </div>
          )}

          {/* 下载校验完成，等待用户确认关闭窗口并原地更新 */}
          {staged && (
            <div
              className="sec-card"
              style={{
                borderColor: 'rgba(56, 226, 199, 0.5)',
                background: 'rgba(56, 226, 199, 0.08)'
              }}
            >
              <strong style={{ fontSize: 13, color: 'var(--accent-teal)' }}>
                ✅ 更新包已就绪且 SHA256 校验通过！
              </strong>
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                文件：{staged.assetName}（{(staged.size / (1024 * 1024)).toFixed(1)} MB）。
                <br />
                点击下方「确认关闭并立即更新」后，软件会先将你正在编辑的所有梦境保存写入 SQLite，随后关闭窗口、在当前目录完成替换并自动重启打开新版。
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={checking || downloading}
              onClick={() => onRecheck(activeChannel)}
            >
              {checking ? '检查中…' : '🔄 重新检查'}
            </button>
            {checkResult?.htmlUrl && (
              <a
                className="btn btn-sm"
                href={checkResult.htmlUrl}
                target="_blank"
                rel="noreferrer"
                style={{ textDecoration: 'none' }}
              >
                🌐 GitHub 查看
              </a>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            {downloading ? (
              <button
                type="button"
                className="btn btn-sm"
                style={{ color: 'var(--danger)' }}
                onClick={onCancelDownload}
              >
                ⏹ 取消下载
              </button>
            ) : staged ? (
              <>
                <button type="button" className="btn btn-sm" onClick={onClose}>
                  稍后手动更新
                </button>
                <button
                  type="button"
                  className="btn btn-teal btn-sm"
                  onClick={onApplyAndRestart}
                >
                  🚀 确认关闭并立即更新
                </button>
              </>
            ) : (
              <>
                {checkResult?.hasUpdate && checkResult.latestVersion && onSkipVersion && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onSkipVersion(checkResult.latestVersion)}
                  >
                    ⏭ 跳过此版本
                  </button>
                )}
                <button type="button" className="btn btn-sm" onClick={onClose}>
                  关闭
                </button>
                {checkResult?.hasUpdate && checkResult.asset && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={checking}
                    onClick={onStartDownload}
                  >
                    ⬇ 下载并更新 ({(checkResult.asset.size / (1024 * 1024)).toFixed(1)} MB)
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
