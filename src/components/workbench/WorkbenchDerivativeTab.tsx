import React from 'react';
import { AiMode, DreamMediaDto, DreamRecordDto } from '../../types/domain';
import { RichText } from '../RichText';
import { DreamVisualStudio } from './DreamVisualStudio';

export interface StorySession {
  dreamId: string;
  currentNode: string | null;
  beats: string[];
  aiChoices: string[] | null;
  ended: boolean;
}

export interface StoryChoiceOption {
  label: string;
  next: string;
}

export interface WorkbenchDerivativeTabProps {
  dream: DreamRecordDto;
  aiMode: AiMode;
  storySession: StorySession | null;
  storyBusy: boolean;
  activeChoices: StoryChoiceOption[];
  customStoryAction: string;
  onChangeCustomStoryAction: (value: string) => void;
  onStartTheatre: () => void;
  onAdvanceChoice: (idx: number) => void;
  onAdvanceCustomStory: () => void;
  onSaveNovelChapter: () => void;
  coverMedia: DreamMediaDto | null;
  coverDataUrl?: string;
  coverPromptDraft: string;
  imageModelDraft: string;
  mediaBusy: string | null;
  storyboardBusy: boolean;
  onChangePrompt: (v: string) => void;
  onChangeModel: (v: string) => void;
  onGenerateCover: () => void;
  onDeleteMedia: (id: string) => void;
  onOpenPoster: (dreamId: string) => void;
  onOpenStoryboard: () => void;
}

/**
 * Right-inspector story continuation simulator, novel chapters archive, and visual studio tab (`inspectorTab === 'derive'`).
 */
export const WorkbenchDerivativeTab: React.FC<WorkbenchDerivativeTabProps> = ({
  dream,
  aiMode,
  storySession,
  storyBusy,
  activeChoices,
  customStoryAction,
  onChangeCustomStoryAction,
  onStartTheatre,
  onAdvanceChoice,
  onAdvanceCustomStory,
  onSaveNovelChapter,
  coverMedia,
  coverDataUrl,
  coverPromptDraft,
  imageModelDraft,
  mediaBusy,
  storyboardBusy,
  onChangePrompt,
  onChangeModel,
  onGenerateCover,
  onDeleteMedia,
  onOpenPoster,
  onOpenStoryboard
}) => {
  return (
    <>
      {!storySession || storySession.dreamId !== dream.id ? (
        <div className="sec-card">
          <div className="sec-card-title">
            <span>🎭 「如果当时没醒来」交互式剧场</span>
          </div>
          <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '0 0 10px' }}>
            基于当前梦境（清醒度 {dream.lucidityScore}/5）与连续剧集世界观，
            {aiMode !== 'offline'
              ? '调用已启用大模型实时推演你的自由意志分支。'
              : '使用本地剧情模板离线推演分支。'}
          </p>
          <button
            className="btn btn-primary btn-sm"
            style={{ width: '100%' }}
            disabled={storyBusy}
            onClick={onStartTheatre}
          >
            {storyBusy ? '✦ AI 构思下一幕中…' : '▶ 开启本梦交互分支推演'}
          </button>
        </div>
      ) : (
        <div className="sec-card">
          <div className="sec-card-title">
            <span>🎭 推演进行中</span>
            <button
              className="btn btn-ghost btn-sm"
              disabled={storyBusy}
              onClick={onStartTheatre}
            >
              ↺ 重来
            </button>
          </div>
          {storySession.beats.map((b, i) => (
            <div key={i} className="story-beat">
              <RichText text={b} />
            </div>
          ))}
          {storyBusy && (
            <div className="story-beat muted">✦ AI 编剧正在续写下一幕与自由意志分支…</div>
          )}
          {!storyBusy && activeChoices.length > 0 ? (
            <>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', margin: '8px 0 6px' }}>
                选择你的下一步自由意志行动：
              </div>
              {activeChoices.map((ch, idx) => (
                <button
                  key={idx}
                  className="choice-btn"
                  onClick={() => onAdvanceChoice(idx)}
                >
                  ▸ {ch.label}
                </button>
              ))}
              <div style={{ display: 'flex', gap: 5, marginTop: 6 }}>
                <input
                  type="text"
                  className="input"
                  placeholder="或者自己输入行动..."
                  style={{ flex: 1, padding: '5px 8px', fontSize: 12 }}
                  value={customStoryAction}
                  onChange={e => onChangeCustomStoryAction(e.target.value)}
                />
                <button className="btn btn-sm" onClick={onAdvanceCustomStory}>
                  执行
                </button>
              </div>
            </>
          ) : !storyBusy ? (
            <>
              <div style={{ fontSize: 12, color: 'var(--accent-teal)', margin: '8px 0' }}>
                ✨ 本段推演已到达收束点，可以沉淀为小说章节！
              </div>
              <button
                className="btn btn-teal btn-sm"
                style={{ width: '100%' }}
                onClick={onSaveNovelChapter}
              >
                📖 沉淀为小说章节
              </button>
            </>
          ) : null}
        </div>
      )}

      {dream.novelChapters.length > 0 && (
        <div className="sec-card">
          <div className="sec-card-title">
            <span>📚 已沉淀的小说章节 ({dream.novelChapters.length})</span>
          </div>
          {dream.novelChapters.map((ch, idx) => (
            <div
              key={ch.id}
              style={{
                padding: 8,
                background: 'var(--bg-input)',
                borderRadius: 6,
                marginBottom: 6,
                fontSize: 12
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: 4 }}>
                第 {idx + 1} 章 · {ch.title}
              </div>
              <div style={{ color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' }}>
                {ch.body}
              </div>
            </div>
          ))}
        </div>
      )}

      <DreamVisualStudio
        dreamId={dream.id}
        coverMedia={coverMedia}
        coverDataUrl={coverDataUrl}
        coverPromptDraft={coverPromptDraft}
        imageModelDraft={imageModelDraft}
        mediaBusy={mediaBusy}
        onChangePrompt={onChangePrompt}
        onChangeModel={onChangeModel}
        onGenerateCover={onGenerateCover}
        onDeleteMedia={onDeleteMedia}
        onOpenPoster={onOpenPoster}
        storyboardBusy={storyboardBusy}
        onOpenStoryboard={onOpenStoryboard}
      />
    </>
  );
};
