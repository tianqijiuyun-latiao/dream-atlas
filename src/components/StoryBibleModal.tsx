import React, { useEffect, useMemo, useState } from 'react';
import { bridge } from '../services/bridge';
import {
  DreamRecordDto,
  DreamSeriesDto,
  EntityDto,
  SeriesBibleCategory,
  SeriesBibleEntryDto
} from '../types/domain';
import {
  BibleFormRequest,
  StoryBibleEntriesTab
} from './storyBible/StoryBibleEntriesTab';
import { StoryBibleExportTab } from './storyBible/StoryBibleExportTab';
import { StoryBibleLoreTab } from './storyBible/StoryBibleLoreTab';
import { StoryBibleTimelineTab } from './storyBible/StoryBibleTimelineTab';

export interface StoryBibleModalProps {
  open: boolean;
  series: DreamSeriesDto | null;
  dreams: DreamRecordDto[];
  entities: EntityDto[];
  onClose: () => void;
  onOpenDream: (dreamId: string) => void;
  onToast: (msg: string) => void;
}

type StoryBibleTab = 'timeline' | 'lore' | 'bible' | 'export';

const TAB_ITEMS: Array<{ id: StoryBibleTab; label: string }> = [
  { id: 'timeline', label: '📜 剧情时间轴' },
  { id: 'lore', label: '👥 人物与地点志' },
  { id: 'bible', label: '🌌 世界法则与伏笔' },
  { id: 'export', label: '📕 导出电子书' }
];

export const StoryBibleModal: React.FC<StoryBibleModalProps> = ({
  open,
  series,
  dreams,
  entities,
  onClose,
  onOpenDream,
  onToast
}) => {
  const [activeTab, setActiveTab] = useState<StoryBibleTab>('timeline');
  const [bibleEntries, setBibleEntries] = useState<SeriesBibleEntryDto[]>([]);
  const [loadingBible, setLoadingBible] = useState(false);
  const [formRequest, setFormRequest] = useState<BibleFormRequest | null>(null);

  useEffect(() => {
    if (!open || !series) return;
    let cancelled = false;

    setFormRequest(null);
    setLoadingBible(true);

    bridge
      .listSeriesBibleEntries(series.id)
      .then(res => {
        if (cancelled) return;
        if (res.ok && res.data) {
          setBibleEntries(res.data);
        } else {
          setBibleEntries([]);
          if (res.error?.message) {
            onToast(res.error.message);
          }
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingBible(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, series?.id]);

  const seriesDreams = useMemo(() => {
    if (!series) return [];
    return dreams
      .filter(d => d.seriesId === series.id)
      .slice()
      .sort((a, b) => {
        if (a.eraOrder !== b.eraOrder) return a.eraOrder - b.eraOrder;
        const da = a.dreamDate ?? a.createdAt;
        const db = b.dreamDate ?? b.createdAt;
        return da.localeCompare(db);
      });
  }, [dreams, series]);

  const openForeshadowCount = useMemo(
    () => bibleEntries.filter(e => e.category === 'foreshadow' && e.status === 'open').length,
    [bibleEntries]
  );

  if (!open || !series) return null;

  const handleJumpToDream = (dreamId: string) => {
    onClose();
    onOpenDream(dreamId);
  };

  const handleOpenCreateForm = (category: SeriesBibleCategory = 'world_rule') => {
    setActiveTab('bible');
    setFormRequest({ key: Date.now(), category });
  };

  const handleOpenEditForm = (entry: SeriesBibleEntryDto) => {
    setActiveTab('bible');
    setFormRequest({ key: Date.now(), entry });
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal wide" style={{ maxWidth: 920 }}>
        {/* 顶部标题栏 */}
        <div className="modal-header" style={{ alignItems: 'flex-start', gap: 12 }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <div className="modal-title">📖 {series.name} · 连续梦设定集</div>
              <span
                className="mini-tag"
                style={{
                  fontFamily: 'var(--font-mono)',
                  background: 'var(--accent-primary-soft)',
                  color: 'var(--accent-primary)',
                  border: '1px solid rgba(126, 148, 255, 0.28)'
                }}
              >
                {seriesDreams.length} 篇梦境
              </span>
              {openForeshadowCount > 0 && (
                <span
                  className="mini-tag"
                  style={{
                    background: 'var(--accent-amber-soft)',
                    color: 'var(--accent-amber)',
                    border: '1px solid rgba(245, 185, 113, 0.30)'
                  }}
                >
                  🪝 {openForeshadowCount} 条未解伏笔
                </span>
              )}
            </div>
            <div
              style={{
                fontSize: 12.5,
                color: 'var(--text-secondary)',
                marginTop: 4,
                lineHeight: 1.5
              }}
            >
              {series.worldSetting?.trim() || '尚未填写世界观总纲，可在「世界法则与伏笔」中补充核心设定。'}
            </div>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} title="关闭">
            ✕
          </button>
        </div>

        {/* 四大功能标签页 */}
        <div className="inspector-tabs">
          {TAB_ITEMS.map(tab => (
            <button
              key={tab.id}
              type="button"
              className={`inspector-tab ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* 主体内容区 */}
        <div className="modal-body" style={{ minHeight: 420 }}>
          {activeTab === 'timeline' && (
            <StoryBibleTimelineTab
              seriesName={series.name}
              seriesDreams={seriesDreams}
              onJumpToDream={handleJumpToDream}
            />
          )}

          {activeTab === 'lore' && (
            <StoryBibleLoreTab
              seriesDreams={seriesDreams}
              entities={entities}
              bibleEntries={bibleEntries}
              onJumpToDream={handleJumpToDream}
              onCreateBibleEntry={handleOpenCreateForm}
              onEditBibleEntry={handleOpenEditForm}
            />
          )}

          {activeTab === 'bible' && (
            <StoryBibleEntriesTab
              seriesId={series.id}
              seriesDreams={seriesDreams}
              bibleEntries={bibleEntries}
              loading={loadingBible}
              formRequest={formRequest}
              onEntriesChange={setBibleEntries}
              onJumpToDream={handleJumpToDream}
              onToast={onToast}
            />
          )}

          {activeTab === 'export' && (
            <StoryBibleExportTab
              series={series}
              seriesDreams={seriesDreams}
              bibleEntriesCount={bibleEntries.length}
              onToast={onToast}
            />
          )}
        </div>

        {/* 底部栏 */}
        <div className="modal-footer">
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            系列 ID：<span style={{ fontFamily: 'var(--font-mono)' }}>{series.id}</span>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            关闭设定集
          </button>
        </div>
      </div>
    </div>
  );
};
