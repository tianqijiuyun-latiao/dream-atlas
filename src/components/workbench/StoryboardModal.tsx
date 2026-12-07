import React from 'react';
import {
  DreamMediaDto,
  DreamRecordDto,
  StoryboardResultDto,
  getDreamDisplayTitle
} from '../../types/domain';

export interface StoryboardModalProps {
  dream: DreamRecordDto;
  storyboard: StoryboardResultDto | null;
  mediaList: DreamMediaDto[];
  mediaUrls: Record<string, string>;
  mediaBusy: string | null;
  onClose: () => void;
  onRenderPanel: (panelNo: number, visualPrompt: string) => void;
  onRenderAllPanels: () => void;
  onSaveAsChapter: (chapterTitle: string, body: string) => void;
  onToast: (msg: string) => void;
}

/**
 * Full-screen modal for reviewing dream comic storyboards and rendering panel illustrations.
 */
export const StoryboardModal: React.FC<StoryboardModalProps> = ({
  dream,
  storyboard,
  mediaList,
  mediaUrls,
  mediaBusy,
  onClose,
  onRenderPanel,
  onRenderAllPanels,
  onSaveAsChapter,
  onToast
}) => {
  if (!storyboard) return null;

  const displayTitle = storyboard.title || getDreamDisplayTitle(dream).text;
  const sourceLabel =
    storyboard.source === 'offline_template' ? '本地离线感官分镜模板' : storyboard.source;

  const handleCopyMarkdown = () => {
    if (!navigator.clipboard?.writeText) {
      onToast('当前环境不支持剪贴板写入');
      return;
    }
    void navigator.clipboard.writeText(storyboard.markdown).then(
      () => onToast('分镜脚本 Markdown 已复制到剪贴板'),
      () => onToast('复制失败，请手动选中复制')
    );
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <div className="modal-title">🎞️ 漫画分镜画板 — 《{displayTitle}》</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              来源：{sourceLabel} · 共 {storyboard.panels.length} 镜
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-teal btn-sm"
              disabled={mediaBusy !== null}
              onClick={onRenderAllPanels}
            >
              {mediaBusy === 'all' ? '批量绘制分镜中…' : '✨ 一键渲染全部分镜图'}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              ✕
            </button>
          </div>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {storyboard.panels.map(panel => {
            const panelAsset = mediaList.find(
              media => media.kind === 'storyboard' && media.panelNo === panel.panelNo
            );
            const panelUrl = panelAsset ? mediaUrls[panelAsset.id] : undefined;
            const panelBusy = mediaBusy === `panel-${panel.panelNo}`;

            return (
              <div key={panel.panelNo} className="sec-card">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 6,
                    gap: 8
                  }}
                >
                  <strong>
                    第 {panel.panelNo} 镜 · {panel.shot}
                  </strong>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span className="mini-tag" style={{ color: 'var(--accent-amber)' }}>
                      {panel.mood}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={mediaBusy !== null}
                      onClick={() => onRenderPanel(panel.panelNo, panel.visualPrompt)}
                    >
                      {panelBusy ? '绘制中…' : panelAsset ? '🔄 重绘本镜' : '🖼️ 渲染本镜'}
                    </button>
                  </div>
                </div>

                {panelUrl && (
                  <div className="dream-cover-preview" style={{ marginBottom: 8 }}>
                    <img src={panelUrl} alt={`第 ${panel.panelNo} 镜`} />
                  </div>
                )}

                <div style={{ fontSize: 12.5, color: 'var(--text-primary)', marginBottom: 4 }}>
                  🎬 <b>画面</b>：{panel.visualPrompt}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  💬 <b>旁白/台词</b>：{panel.narration}
                </div>
              </div>
            );
          })}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={handleCopyMarkdown}>
            📋 复制 Markdown
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onSaveAsChapter(`${displayTitle} · 分镜脚本`, storyboard.markdown)}
          >
            📖 存入衍生章节
          </button>
        </div>
      </div>
    </div>
  );
};
