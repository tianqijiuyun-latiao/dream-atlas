import React, { Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { getDreamAura } from '../core/aura';
import { getActiveSensoryKeys } from '../core/importParser';
import { useVirtualWindow } from '../hooks/useVirtualWindow';
import {
  DREAM_TYPES,
  DateType,
  DreamRecordDto,
  DreamSeriesDto,
  DreamType,
  EntityDto,
  RealityLogDto,
  SENSORY_LIST,
  SensoryKey,
  getDreamDisplayTitle,
  getSensoryMeta
} from '../types/domain';
import { RichText } from './RichText';

const CalendarBoard = React.lazy(() =>
  import('./timeline/CalendarBoard').then(m => ({ default: m.CalendarBoard }))
);

function cardExcerpt(raw: string): string {
  return raw.length > 260 ? `${raw.slice(0, 260)}…` : raw;
}

interface CardProps {
  dream: DreamRecordDto;
  entityMap: Map<string, EntityDto>;
  seriesName?: string;
  isDeleting: boolean;
  onOpenDream: (dreamId: string) => void;
  onRequestDelete: (dreamId: string) => void;
  onCancelDelete: () => void;
  onConfirmDelete: (dreamId: string) => void;
  onOpenStoryBible?: (seriesId: string) => void;
}

const GalleryCardItem = React.memo<CardProps>(
  ({
    dream: d,
    entityMap,
    seriesName,
    isDeleting,
    onOpenDream,
    onRequestDelete,
    onCancelDelete,
    onConfirmDelete,
    onOpenStoryBible
  }) => {
    const aura = getDreamAura(d);
    const dt = DREAM_TYPES[d.dreamType];
    const titleObj = getDreamDisplayTitle(d);
    const sKeys = getActiveSensoryKeys(d.sensoryIntensities);

    return (
      <div
        className={`gallery-card ${d.status === 'draft' ? 'is-draft' : ''} ${isDeleting ? 'is-deleting' : ''}`}
        onClick={() => onOpenDream(d.id)}
      >
        <div className="aura-banner" style={{ background: aura.gradient }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <span className="aura-badge">
              {d.dateType === 'exact' ? d.dreamDate : `🕰️ ${d.fuzzyEra || '模糊时间'}`}
            </span>
            <span className="aura-badge">{dt.label}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="aura-badge">清醒 {d.lucidityScore}/5</span>
              <button
                type="button"
                className="dream-card-del-btn on-banner"
                title="删除这条梦境"
                aria-label="删除梦境"
                onClick={e => {
                  e.stopPropagation();
                  onRequestDelete(d.id);
                }}
              >
                🗑
              </button>
            </div>
            {d.status === 'draft' && (
              <span className="aura-badge" style={{ background: 'rgba(245,185,113,0.32)', borderColor: '#f5b971' }}>
                待整理草稿
              </span>
            )}
          </div>
          {isDeleting && (
            <div className="gallery-delete-overlay" onClick={e => e.stopPropagation()}>
              <span className="gallery-delete-prompt">🗑 删除这条梦境？</span>
              <div className="gallery-delete-actions">
                <button
                  type="button"
                  className="dream-del-cancel-btn"
                  onClick={e => {
                    e.stopPropagation();
                    onCancelDelete();
                  }}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="dream-del-confirm-btn"
                  onClick={e => {
                    e.stopPropagation();
                    onConfirmDelete(d.id);
                  }}
                >
                  确认删除
                </button>
              </div>
            </div>
          )}
        </div>
        <div className="gallery-body">
          <h3 className={`card-title ${titleObj.untitled ? 'untitled' : ''}`}>{titleObj.text}</h3>
          <p className="card-excerpt">
            <RichText text={cardExcerpt(d.rawContent)} preserveLines={false} />
          </p>
          <div className="tag-group">
            {sKeys.map(sk => {
              const sm = getSensoryMeta(sk);
              return (
                <span key={sk} className="mini-tag">
                  {sm.icon} {sm.label} {d.sensoryIntensities[sk] ?? 3}/5
                </span>
              );
            })}
          </div>
          <div className="card-bottom">
            <div className="tag-group">
              {d.confirmedEntityIds.slice(0, 3).map(eid => {
                const ent = entityMap.get(eid);
                if (!ent) return null;
                return (
                  <span key={eid} className="mini-tag entity">
                    {ent.entityType === 'person' ? '@' : ''}
                    {ent.name}
                  </span>
                );
              })}
              {d.seriesId && seriesName && (
                <button
                  type="button"
                  className="series-tag"
                  style={{ cursor: onOpenStoryBible ? 'pointer' : undefined, border: 'none' }}
                  title="打开连续梦设定圣经 & EPUB 导出"
                  onClick={e => {
                    if (!onOpenStoryBible || !d.seriesId) return;
                    e.stopPropagation();
                    onOpenStoryBible(d.seriesId);
                  }}
                >
                  🎬 {seriesName}
                </button>
              )}
            </div>
            {d.isPublic && (
              <span className="mini-tag" style={{ background: 'var(--accent-teal-soft)', color: 'var(--accent-teal)' }}>
                🌐 已发布
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }
);

const TimelineCardItem = React.memo<CardProps>(
  ({
    dream: d,
    entityMap,
    seriesName,
    isDeleting,
    onOpenDream,
    onRequestDelete,
    onCancelDelete,
    onConfirmDelete
  }) => {
    const dt = DREAM_TYPES[d.dreamType];
    const titleObj = getDreamDisplayTitle(d);
    const sKeys = getActiveSensoryKeys(d.sensoryIntensities);

    return (
      <div
        className={`dream-card ${d.status === 'draft' ? 'is-draft' : ''} ${isDeleting ? 'is-deleting' : ''}`}
        onClick={() => onOpenDream(d.id)}
      >
        <div className="card-top">
          <div className="card-meta-left">
            {d.dateType === 'exact' ? (
              <span className="date-badge">{d.dreamDate}</span>
            ) : (
              <span className="date-badge fuzzy">🕰️ {d.fuzzyEra || '模糊时间'}</span>
            )}
            <span className={`type-pill ${dt.cls}`}>{dt.label}</span>
            {d.status === 'draft' && <span className="draft-badge">待整理草稿</span>}
            {d.sourceLabel && d.sourceLabel !== '桌面端记录' && (
              <span className="source-badge">{d.sourceLabel}</span>
            )}
            {d.isPublic && (
              <span className="mini-tag" style={{ background: 'var(--accent-teal-soft)', color: 'var(--accent-teal)' }}>
                🌐 已脱敏发布
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="lucidity-dots">
              {[1, 2, 3, 4, 5].map(i => (
                <span key={i} className={`l-dot ${i <= d.lucidityScore ? 'on' : ''}`} />
              ))}
              <span style={{ marginLeft: 3 }}>{d.lucidityScore}/5</span>
            </span>
            {isDeleting ? (
              <div className="dream-del-confirm-group" onClick={e => e.stopPropagation()}>
                <button
                  type="button"
                  className="dream-del-cancel-btn inline"
                  onClick={e => {
                    e.stopPropagation();
                    onCancelDelete();
                  }}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="dream-del-confirm-btn"
                  onClick={e => {
                    e.stopPropagation();
                    onConfirmDelete(d.id);
                  }}
                >
                  确认删除
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="dream-card-del-btn"
                title="删除这条梦境"
                aria-label="删除梦境"
                onClick={e => {
                  e.stopPropagation();
                  onRequestDelete(d.id);
                }}
              >
                🗑
              </button>
            )}
          </div>
        </div>
        <h3 className={`card-title ${titleObj.untitled ? 'untitled' : ''}`} style={{ margin: '6px 0' }}>
          {titleObj.text}
        </h3>
        <p className="card-excerpt">
          <RichText text={cardExcerpt(d.rawContent)} preserveLines={false} />
        </p>
        <div className="card-bottom">
          <div className="tag-group">
            {sKeys.map(sk => {
              const sm = getSensoryMeta(sk);
              return (
                <span key={sk} className="mini-tag">
                  {sm.icon} {sm.label} {d.sensoryIntensities[sk] ?? 3}
                </span>
              );
            })}
            {d.confirmedEntityIds.map(eid => {
              const ent = entityMap.get(eid);
              if (!ent) return null;
              return (
                <span key={eid} className="mini-tag entity">
                  {ent.entityType === 'person' ? '@' : ''}
                  {ent.name}
                </span>
              );
            })}
            {seriesName && <span className="series-tag">🎬 {seriesName}</span>}
          </div>
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{d.realityAnchor}</span>
        </div>
      </div>
    );
  }
);

interface TimelineViewProps {
  dreams: DreamRecordDto[];
  entities: EntityDto[];
  series: DreamSeriesDto[];
  realityLogs: RealityLogDto[];
  celebratedMilestones: number[];
  heroCollapsed: boolean;
  onToggleHero: () => void;
  onOpenDream: (dreamId: string) => void;
  onDeleteDream: (dreamId: string) => void;
  onOpenQuickDraft: (presetDate?: string, forceFuzzy?: boolean) => void;
  onOpenZen: () => void;
  onOpenImport: () => void;
  onGoAtlas: () => void;
  onOpenStoryBible?: (seriesId: string) => void;
  onUpsertRealityLog: (log: RealityLogDto) => void;
  onQuickCheckInNoDream: (dateIso: string) => void;
  onReplayCelebration: (days: number) => void;
}

export const TimelineView: React.FC<TimelineViewProps> = ({
  dreams,
  entities,
  series,
  realityLogs,
  celebratedMilestones,
  heroCollapsed,
  onToggleHero,
  onOpenDream,
  onDeleteDream,
  onOpenQuickDraft,
  onOpenZen,
  onOpenImport,
  onGoAtlas,
  onOpenStoryBible,
  onUpsertRealityLog,
  onQuickCheckInNoDream,
  onReplayCelebration
}) => {
  const [viewMode, setViewMode] = useState<'gallery' | 'list' | 'calendar'>('gallery');
  const [query, setQuery] = useState('');
  const [filterType, setFilterType] = useState<DreamType | 'all'>('all');
  const [filterTimeType, setFilterTimeType] = useState<DateType | 'all'>('all');
  const [filterSensory, setFilterSensory] = useState<SensoryKey[]>([]);
  const [minLucidity, setMinLucidity] = useState(0);
  const [onlyDrafts, setOnlyDrafts] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const deferredQuery = useDeferredValue(query);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const listWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!pendingDeleteId) return;
    const timer = window.setTimeout(() => {
      setPendingDeleteId(cur => (cur === pendingDeleteId ? null : cur));
    }, 5000);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingDeleteId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [pendingDeleteId]);

  const draftCount = useMemo(() => dreams.filter(d => d.status === 'draft').length, [dreams]);
  const series1Count = useMemo(() => dreams.filter(d => d.seriesId === 's1').length, [dreams]);
  const entityMap = useMemo(() => new Map(entities.map(e => [e.id, e])), [entities]);
  const seriesMap = useMemo(() => new Map(series.map(s => [s.id, s])), [series]);

  const sortedDreams = useMemo(() => {
    return [...dreams].sort((a, b) => {
      if (a.dateType === 'exact' && b.dateType === 'exact') {
        return (b.dreamDate ?? '').localeCompare(a.dreamDate ?? '');
      }
      if (a.dateType === 'exact') return -1;
      if (b.dateType === 'exact') return 1;
      return (b.eraOrder || 0) - (a.eraOrder || 0);
    });
  }, [dreams]);

  const searchCorpus = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of sortedDreams) {
      const entNames = d.confirmedEntityIds
        .map(id => entityMap.get(id)?.name ?? '')
        .filter(Boolean)
        .join(' ');
      map.set(
        d.id,
        `${d.title}\n${d.rawContent}\n${d.fuzzyEra}\n${d.emotionTags.join(' ')}\n${entNames}`.toLowerCase()
      );
    }
    return map;
  }, [sortedDreams, entityMap]);

  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return sortedDreams.filter(d => {
      if (onlyDrafts && d.status !== 'draft') return false;
      if (filterType !== 'all' && d.dreamType !== filterType) return false;
      if (filterTimeType !== 'all' && d.dateType !== filterTimeType) return false;
      if (minLucidity > 0 && d.lucidityScore < minLucidity) return false;
      if (filterSensory.length > 0) {
        const keys = getActiveSensoryKeys(d.sensoryIntensities);
        if (!filterSensory.every(k => keys.includes(k))) return false;
      }
      if (q) {
        const hay = searchCorpus.get(d.id) ?? '';
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sortedDreams, onlyDrafts, filterType, filterTimeType, minLucidity, filterSensory, deferredQuery, searchCorpus]);

  const virtualWindow = useVirtualWindow({
    scrollContainerRef,
    contentRef: listWrapRef,
    mode: viewMode === 'list' ? 'list' : 'gallery',
    itemCount: viewMode === 'calendar' ? 0 : filtered.length
  });

  const featured = dreams[0];
  const hasFilters = Boolean(
    query || filterType !== 'all' || filterTimeType !== 'all' || filterSensory.length || minLucidity || onlyDrafts
  );

  const toggleSensory = (key: SensoryKey) => {
    setFilterSensory(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]));
  };

  const resetFilters = () => {
    setQuery('');
    setFilterType('all');
    setFilterTimeType('all');
    setFilterSensory([]);
    setMinLucidity(0);
    setOnlyDrafts(false);
  };

  const handleRequestDelete = useCallback((dreamId: string) => {
    setPendingDeleteId(dreamId);
  }, []);

  const handleCancelDelete = useCallback(() => {
    setPendingDeleteId(null);
  }, []);

  const handleConfirmDelete = useCallback(
    (dreamId: string) => {
      setPendingDeleteId(null);
      onDeleteDream(dreamId);
    },
    [onDeleteDream]
  );

  const renderGalleryCard = useCallback(
    (d: DreamRecordDto) => (
      <GalleryCardItem
        key={d.id}
        dream={d}
        entityMap={entityMap}
        seriesName={d.seriesId ? seriesMap.get(d.seriesId)?.name : undefined}
        isDeleting={pendingDeleteId === d.id}
        onOpenDream={onOpenDream}
        onRequestDelete={handleRequestDelete}
        onCancelDelete={handleCancelDelete}
        onConfirmDelete={handleConfirmDelete}
        onOpenStoryBible={onOpenStoryBible}
      />
    ),
    [entityMap, seriesMap, pendingDeleteId, onOpenDream, handleRequestDelete, handleCancelDelete, handleConfirmDelete, onOpenStoryBible]
  );

  const renderTimelineCard = useCallback(
    (d: DreamRecordDto) => (
      <TimelineCardItem
        key={d.id}
        dream={d}
        entityMap={entityMap}
        seriesName={d.seriesId ? seriesMap.get(d.seriesId)?.name : undefined}
        isDeleting={pendingDeleteId === d.id}
        onOpenDream={onOpenDream}
        onRequestDelete={handleRequestDelete}
        onCancelDelete={handleCancelDelete}
        onConfirmDelete={handleConfirmDelete}
      />
    ),
    [entityMap, seriesMap, pendingDeleteId, onOpenDream, handleRequestDelete, handleCancelDelete, handleConfirmDelete]
  );

  return (
    <>
      <div className="topbar">
        <div className="topbar-left">
          <span className="topbar-title">📖 梦境天文台 · 个人梦库</span>
          <span className="topbar-sub">
            共 {dreams.length} 场梦 · {entities.length} 个世界观实体 · 匹配 {filtered.length} 条
          </span>
        </div>
        <div className="topbar-right">
          <div className="segmented">
            <button className={viewMode === 'gallery' ? 'active' : ''} onClick={() => setViewMode('gallery')}>
              画廊卡片墙
            </button>
            <button className={viewMode === 'list' ? 'active' : ''} onClick={() => setViewMode('list')}>
              星轨时间轴
            </button>
            <button className={viewMode === 'calendar' ? 'active' : ''} onClick={() => setViewMode('calendar')}>
              日历热力图
            </button>
          </div>
          <button className="btn btn-sm" onClick={onToggleHero}>
            {heroCollapsed ? '展开概览' : '收起概览'}
          </button>
          <button className="btn btn-primary btn-sm" onClick={() => onOpenQuickDraft()}>
            + 记新梦
          </button>
        </div>
      </div>

      <div ref={scrollContainerRef} className="content-scroll">
        {viewMode === 'calendar' ? (
          <Suspense fallback={<div className="panel-box" style={{ padding: 28, textAlign: 'center' }}>正在唤醒星轨日历…</div>}>
            <CalendarBoard
              dreams={dreams}
              realityLogs={realityLogs}
              celebratedMilestones={celebratedMilestones}
              onOpenDream={onOpenDream}
              onOpenQuickDraft={onOpenQuickDraft}
              onUpsertRealityLog={onUpsertRealityLog}
              onQuickCheckInNoDream={onQuickCheckInNoDream}
              onReplayCelebration={onReplayCelebration}
              renderTimelineCard={renderTimelineCard}
              renderGalleryCard={renderGalleryCard}
            />
          </Suspense>
        ) : (
          <>
            {!heroCollapsed && (
              <div className="hero-strip">
                <div className="hero-card observatory">
                  <div>
                    <div className="hero-kicker">STARLIGHT OBSERVATORY · 本地优先档案</div>
                    <h2 className="hero-heading">捕捉醒来后最脆弱的 5 分钟</h2>
                    <p className="hero-desc">
                      所有原始梦境默认 100% 存储在本地。刚睁眼时推荐使用「晨间 60s 暗光速记」，支持语音直接转写。
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="btn btn-zen btn-sm" onClick={onOpenZen}>
                      🌙 晨间 60s 速记 (含语音)
                    </button>
                    <button className="btn btn-sm" onClick={onOpenImport}>
                      📥 导入手机碎片
                    </button>
                  </div>
                </div>

                {featured && (
                  <div
                    className="hero-card"
                    style={{
                      cursor: 'pointer',
                      background: getDreamAura(featured).gradient,
                      borderColor: 'rgba(255,255,255,0.18)'
                    }}
                    onClick={() => onOpenDream(featured.id)}
                  >
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                        <span className="aura-badge">✨ 最近高拟真回响 · {getDreamAura(featured).label}</span>
                        <span className="aura-badge">
                          {featured.dateType === 'exact' ? featured.dreamDate : featured.fuzzyEra}
                        </span>
                      </div>
                      <div style={{ fontSize: 16, fontWeight: 700, color: '#fff', marginBottom: 5 }}>
                        {getDreamDisplayTitle(featured).text}
                      </div>
                      <div
                        style={{
                          fontSize: 12.5,
                          color: 'rgba(235,242,255,0.82)',
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden'
                        }}
                      >
                        {featured.rawContent}
                      </div>
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginTop: 10,
                        fontSize: 12,
                        color: '#fff'
                      }}
                    >
                      <span>
                        清醒度 {featured.lucidityScore}/5 · {featured.acts.length} 幕场景
                      </span>
                      <span>进入工作台 →</span>
                    </div>
                  </div>
                )}

                <div className="hero-card">
                  <div>
                    <div className="hero-kicker" style={{ color: 'var(--accent-amber)' }}>
                      TRIAGE & CONTINUITY
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>
                      {draftCount > 0 ? `有 ${draftCount} 条手机速记待整理` : '所有梦境已归档就绪'}
                    </div>
                    <p className="hero-desc" style={{ marginBottom: 10 }}>
                      连续梦剧集《海底车站系列》已累积{' '}
                      <b>{series1Count}</b> 集，支持时间轴演化回放。
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {draftCount > 0 && (
                      <button className="btn btn-amber btn-sm" onClick={() => setOnlyDrafts(true)}>
                        📝 去整理草稿
                      </button>
                    )}
                    <button className="btn btn-sm" onClick={onGoAtlas}>
                      🕸 查看星云图谱
                    </button>
                    {onOpenStoryBible && series[0] && (
                      <button className="btn btn-sm" onClick={() => onOpenStoryBible(series[0].id)}>
                        📖 设定圣经 / EPUB
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="filter-panel">
              <div className="filter-row">
                <input
                  type="text"
                  className="input"
                  style={{ flex: 1, minWidth: 200 }}
                  placeholder="过滤关键词 / 实体 / 情绪..."
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                />
                <select
                  className="input"
                  value={filterType}
                  onChange={e => setFilterType(e.target.value as DreamType | 'all')}
                >
                  <option value="all">全部性质</option>
                  <option value="vivid">高拟真梦</option>
                  <option value="lucid">清醒梦</option>
                  <option value="recurring">连续梦</option>
                  <option value="nightmare">噩梦</option>
                  <option value="normal">普通梦</option>
                </select>
                <select
                  className="input"
                  value={filterTimeType}
                  onChange={e => setFilterTimeType(e.target.value as DateType | 'all')}
                >
                  <option value="all">全部时间类型</option>
                  <option value="exact">仅精确日期</option>
                  <option value="fuzzy">仅模糊老梦/童年</option>
                </select>
                <select
                  className="input"
                  value={minLucidity}
                  onChange={e => setMinLucidity(Number(e.target.value))}
                >
                  <option value={0}>清醒度: 全部</option>
                  <option value={3}>清醒度 ≥ 3</option>
                  <option value={4}>清醒度 ≥ 4 (高自由意志)</option>
                </select>
                <span
                  className={`chip amber ${onlyDrafts ? 'active' : ''}`}
                  onClick={() => setOnlyDrafts(v => !v)}
                >
                  📝 仅看草稿 ({draftCount})
                </span>
              </div>
              <div className="filter-row">
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>多感官筛选:</span>
                {SENSORY_LIST.map(s => (
                  <span
                    key={s.key}
                    className={`chip ${filterSensory.includes(s.key) ? 'active' : ''}`}
                    onClick={() => toggleSensory(s.key)}
                  >
                    {s.icon} {s.label}
                  </span>
                ))}
                {hasFilters && (
                  <button className="btn btn-ghost btn-sm" onClick={resetFilters}>
                    清空筛选
                  </button>
                )}
              </div>
            </div>

            {filtered.length === 0 ? (
              <div className="panel-box" style={{ textAlign: 'center', padding: 42, color: 'var(--text-muted)' }}>
                没有符合条件的梦境记录，试试放宽筛选条件或点击右上角「+ 记新梦」。
              </div>
            ) : viewMode === 'gallery' ? (
              <div ref={listWrapRef}>
                {virtualWindow.topSpacer > 0 && (
                  <div style={{ height: virtualWindow.topSpacer }} aria-hidden="true" />
                )}
                <div className="dream-gallery">
                  {filtered
                    .slice(virtualWindow.startIndex, virtualWindow.endIndex)
                    .map(renderGalleryCard)}
                </div>
                {virtualWindow.bottomSpacer > 0 && (
                  <div style={{ height: virtualWindow.bottomSpacer }} aria-hidden="true" />
                )}
              </div>
            ) : (
              <div ref={listWrapRef}>
                {virtualWindow.topSpacer > 0 && (
                  <div style={{ height: virtualWindow.topSpacer }} aria-hidden="true" />
                )}
                <div className="timeline-rail">
                  {filtered
                    .slice(virtualWindow.startIndex, virtualWindow.endIndex)
                    .map(renderTimelineCard)}
                </div>
                {virtualWindow.bottomSpacer > 0 && (
                  <div style={{ height: virtualWindow.bottomSpacer }} aria-hidden="true" />
                )}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
};
