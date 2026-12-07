import React, { useMemo, useState } from 'react';
import {
  DreamRecordDto,
  EntityDto,
  EntityType,
  SeriesBibleCategory,
  SeriesBibleEntryDto,
  getDreamDisplayTitle
} from '../../types/domain';
import { BIBLE_CATEGORY_META } from './StoryBibleEntriesTab';

export interface StoryBibleLoreTabProps {
  seriesDreams: DreamRecordDto[];
  entities: EntityDto[];
  bibleEntries: SeriesBibleEntryDto[];
  onJumpToDream: (dreamId: string) => void;
  onCreateBibleEntry: (category: SeriesBibleCategory) => void;
  onEditBibleEntry: (entry: SeriesBibleEntryDto) => void;
}

interface AggregatedLoreEntity {
  entity: EntityDto;
  appearances: DreamRecordDto[];
}

const ENTITY_TYPE_META: Record<EntityType, { label: string; icon: string }> = {
  person: { label: '人物', icon: '👤' },
  location: { label: '地点', icon: '📍' },
  symbol: { label: '意象/物品', icon: '🔮' }
};

const LORE_FILTER_OPTIONS = [
  { id: 'all', label: '全部' },
  { id: 'person', label: '👤 人物' },
  { id: 'location', label: '📍 地点' },
  { id: 'symbol', label: '🔮 意象' }
] as const;

export const StoryBibleLoreTab: React.FC<StoryBibleLoreTabProps> = ({
  seriesDreams,
  entities,
  bibleEntries,
  onJumpToDream,
  onCreateBibleEntry,
  onEditBibleEntry
}) => {
  const [loreFilter, setLoreFilter] = useState<'all' | EntityType>('all');

  const dreamById = useMemo(() => {
    const map = new Map<string, DreamRecordDto>();
    for (const d of seriesDreams) {
      map.set(d.id, d);
    }
    return map;
  }, [seriesDreams]);

  const aggregatedLore = useMemo<AggregatedLoreEntity[]>(() => {
    const entityById = new Map<string, EntityDto>();
    for (const ent of entities) {
      entityById.set(ent.id, ent);
    }

    const bucket = new Map<string, AggregatedLoreEntity>();
    for (const dream of seriesDreams) {
      const seenInDream = new Set(dream.confirmedEntityIds);
      for (const eid of seenInDream) {
        const ent = entityById.get(eid);
        if (!ent) continue;
        if (
          ent.entityType !== 'person' &&
          ent.entityType !== 'location' &&
          ent.entityType !== 'symbol'
        ) {
          continue;
        }
        const existing = bucket.get(ent.id);
        if (existing) {
          existing.appearances.push(dream);
        } else {
          bucket.set(ent.id, { entity: ent, appearances: [dream] });
        }
      }
    }

    return Array.from(bucket.values()).sort((a, b) => {
      if (b.appearances.length !== a.appearances.length) {
        return b.appearances.length - a.appearances.length;
      }
      return a.entity.name.localeCompare(b.entity.name, 'zh-Hans-CN');
    });
  }, [entities, seriesDreams]);

  const filteredLore = useMemo(() => {
    if (loreFilter === 'all') return aggregatedLore;
    return aggregatedLore.filter(item => item.entity.entityType === loreFilter);
  }, [aggregatedLore, loreFilter]);

  const loreBibleEntries = useMemo(
    () => bibleEntries.filter(e => e.category === 'character' || e.category === 'location'),
    [bibleEntries]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="sec-card" style={{ background: 'var(--bg-panel)' }}>
        <div className="sec-card-title" style={{ marginBottom: 10 }}>
          <span>✨ 梦境图谱自动聚合实体（{aggregatedLore.length} 项）</span>
          <div className="segmented">
            {LORE_FILTER_OPTIONS.map(opt => (
              <button
                key={opt.id}
                type="button"
                className={loreFilter === opt.id ? 'active' : ''}
                onClick={() => setLoreFilter(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {filteredLore.length === 0 ? (
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', padding: '14px 4px' }}>
            暂无已确认的实体词条。可在单篇梦境工作台中确认人物、地点或意象双链，这里将自动统计出场频次与章节索引。
          </div>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
              gap: 10
            }}
          >
            {filteredLore.map(({ entity, appearances }) => {
              const meta = ENTITY_TYPE_META[entity.entityType];
              return (
                <div
                  key={entity.id}
                  style={{
                    background: 'var(--bg-surface-solid)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '10px 12px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <span>{meta.icon}</span>
                      <span
                        style={{
                          fontWeight: 600,
                          fontSize: 13.5,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {entity.name}
                      </span>
                    </div>
                    <span className="mini-tag entity" style={{ flexShrink: 0 }}>
                      出场 {appearances.length} 篇
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className="mini-tag">{meta.label}</span>
                    {entity.isRealWorld && <span className="mini-tag">现实映射</span>}
                    {entity.aliases.length > 0 && (
                      <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        别名：{entity.aliases.join(' / ')}
                      </span>
                    )}
                  </div>

                  {entity.description && (
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                      {entity.description}
                    </div>
                  )}

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 2 }}>
                    {appearances.map(d => (
                      <button
                        key={d.id}
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{
                          padding: '2px 7px',
                          fontSize: 11.5,
                          border: '1px solid var(--border-subtle)',
                          background: 'rgba(140, 160, 210, 0.08)'
                        }}
                        onClick={() => onJumpToDream(d.id)}
                        title="打开此梦境工作台"
                      >
                        ↗ {getDreamDisplayTitle(d).text}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 设定集内的人物档案与地标设定条目 */}
      <div className="sec-card" style={{ background: 'var(--bg-panel)' }}>
        <div className="sec-card-title">
          <span>🏛️ 设定集人物档案与地标设定（{loreBibleEntries.length} 项）</span>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => onCreateBibleEntry('character')}
          >
            + 在设定集中新增
          </button>
        </div>

        {loreBibleEntries.length === 0 ? (
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', padding: '10px 4px' }}>
            尚未在设定集中创建「人物档案」或「地标设定」，点击右上角按钮即可为本系列撰写深度档案。
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {loreBibleEntries.map(entry => {
              const catMeta = BIBLE_CATEGORY_META[entry.category];
              return (
                <div
                  key={entry.id}
                  style={{
                    background: 'var(--bg-surface-solid)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '10px 12px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span
                        className="mini-tag"
                        style={{
                          background: catMeta.bg,
                          color: catMeta.color,
                          border: `1px solid ${catMeta.border}`
                        }}
                      >
                        {catMeta.icon} {catMeta.label}
                      </span>
                      <span style={{ fontWeight: 600, fontSize: 13.5 }}>{entry.title}</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => onEditBibleEntry(entry)}
                    >
                      编辑
                    </button>
                  </div>

                  {entry.content && (
                    <div
                      style={{
                        fontSize: 12.5,
                        color: 'var(--text-secondary)',
                        lineHeight: 1.6,
                        whiteSpace: 'pre-wrap'
                      }}
                    >
                      {entry.content}
                    </div>
                  )}

                  {entry.linkedDreamIds.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {entry.linkedDreamIds.map(did => {
                        const linked = dreamById.get(did);
                        if (!linked) return null;
                        return (
                          <button
                            key={did}
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{
                              padding: '2px 7px',
                              fontSize: 11.5,
                              border: '1px solid var(--border-subtle)'
                            }}
                            onClick={() => onJumpToDream(did)}
                          >
                            ↗ {getDreamDisplayTitle(linked).text}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
