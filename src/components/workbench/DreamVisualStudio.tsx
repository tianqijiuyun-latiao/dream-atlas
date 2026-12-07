import React from 'react';
import { DreamMediaDto } from '../../types/domain';

export interface DreamVisualStudioProps {
  dreamId: string;
  coverMedia: DreamMediaDto | null;
  coverDataUrl?: string;
  coverPromptDraft: string;
  imageModelDraft: string;
  mediaBusy: string | null;
  onChangePrompt: (v: string) => void;
  onChangeModel: (v: string) => void;
  onGenerateCover: () => void;
  onDeleteMedia: (id: string) => void;
  onOpenPoster: (dreamId: string) => void;
  storyboardBusy: boolean;
  onOpenStoryboard: () => void;
}

/**
 * Dream visual cover generation & derivative studio card in the workbench inspector.
 */
export const DreamVisualStudio: React.FC<DreamVisualStudioProps> = ({
  dreamId,
  coverMedia,
  coverDataUrl,
  coverPromptDraft,
  imageModelDraft,
  mediaBusy,
  onChangePrompt,
  onChangeModel,
  onGenerateCover,
  onDeleteMedia,
  onOpenPoster,
  storyboardBusy,
  onOpenStoryboard
}) => {
  return (
    <div className="sec-card">
      <div className="sec-card-title">
        <span>🎨 梦境视觉生图 & 衍生工坊</span>
      </div>

      {coverMedia && coverDataUrl && (
        <div className="dream-cover-preview">
          <img src={coverDataUrl} alt="梦境视觉封面" />
          <div className="dream-cover-meta">
            <span className="muted" style={{ fontSize: 11 }}>
              {coverMedia.providerName} · {coverMedia.modelName}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ color: 'var(--danger)' }}
              onClick={() => onDeleteMedia(coverMedia.id)}
            >
              删除封面
            </button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
        <textarea
          className="input"
          rows={3}
          style={{ fontSize: 12, resize: 'vertical' }}
          placeholder="描述希望生成的梦境视觉封面提示词…"
          value={coverPromptDraft}
          onChange={e => onChangePrompt(e.target.value)}
        />
        <input
          type="text"
          className="input"
          style={{ fontSize: 11.5 }}
          placeholder="生图模型（留空自动匹配：gpt-image-1 / FLUX.1-schnell / gemini）"
          value={imageModelDraft}
          onChange={e => onChangeModel(e.target.value)}
        />
        <button
          type="button"
          className="btn btn-teal btn-sm"
          disabled={mediaBusy !== null}
          onClick={onGenerateCover}
        >
          {mediaBusy === 'cover'
            ? '✨ 正在调用 AI 绘制梦境封面…'
            : coverMedia
              ? '🔄 重新生成梦境视觉封面'
              : '✨ 一键生成梦境视觉封面'}
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <button type="button" className="btn btn-sm" onClick={() => onOpenPoster(dreamId)}>
          🖼️ 生成情绪氛围海报 (PNG，自动融入封面图)
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={storyboardBusy}
          onClick={onOpenStoryboard}
        >
          {storyboardBusy ? '🎞️ 拆解分镜脚本中…' : '🎞️ 生成并查看漫画分镜画板'}
        </button>
      </div>
    </div>
  );
};
