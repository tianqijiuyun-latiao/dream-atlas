import React, { useEffect, useMemo, useState } from 'react';
import { getDreamAura } from '../core/aura';
import { getActiveSensoryKeys } from '../core/importParser';
import {
  STREAK_MILESTONES,
  computeStreakSummary,
  getLocalIsoDate,
  shiftIsoDate
} from '../core/streak';
import {
  DREAM_TYPES,
  DateType,
  DreamRecallState,
  DreamRecordDto,
  DreamSeriesDto,
  DreamType,
  EntityDto,
  LIGHT_SLEEP_TAGS,
  RealityLogDto,
  SENSORY_LIST,
  SLEEP_QUALITY_OPTIONS,
  SensoryKey,
  getDreamDisplayTitle,
  getSensoryMeta
} from '../types/domain';
import { getDayAlmanac } from '../core/lunarCalendar';
import { RichText } from './RichText';
import { StreakBadgeIcon } from './StreakBadgeIcon';
import { AlmanacDetailModal } from './AlmanacDetailModal';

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

  const todayIso = getLocalIsoDate();
  const [calYear, setCalYear] = useState(() => new Date().getFullYear());
  const [calMonth, setCalMonth] = useState(() => new Date().getMonth());
  const [calSelectedDate, setCalSelectedDate] = useState(() => getLocalIsoDate());
  const [almanacModalDate, setAlmanacModalDate] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!pendingDeleteId) return;
    const timer = window.setTimeout(() => {
      setPendingDeleteId(cur => (cur === pendingDeleteId ? null : cur));
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [pendingDeleteId]);

  const draftCount = useMemo(() => dreams.filter(d => d.status === 'draft').length, [dreams]);
  const entityMap = useMemo(() => new Map(entities.map(e => [e.id, e])), [entities]);
  const seriesMap = useMemo(() => new Map(series.map(s => [s.id, s])), [series]);
  const logByDate = useMemo(
    () => new Map(realityLogs.map(r => [r.logDate, r])),
    [realityLogs]
  );
  const streak = useMemo(
    () => computeStreakSummary(dreams, realityLogs, celebratedMilestones, todayIso),
    [dreams, realityLogs, celebratedMilestones, todayIso]
  );

  useEffect(() => {
    setNoteDraft(logByDate.get(calSelectedDate)?.notes ?? '');
  }, [calSelectedDate, logByDate]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return dreams
      .filter(d => {
        if (onlyDrafts && d.status !== 'draft') return false;
        if (filterType !== 'all' && d.dreamType !== filterType) return false;
        if (filterTimeType !== 'all' && d.dateType !== filterTimeType) return false;
        if (minLucidity > 0 && d.lucidityScore < minLucidity) return false;
        if (filterSensory.length > 0) {
          const keys = getActiveSensoryKeys(d.sensoryIntensities);
          if (!filterSensory.every(k => keys.includes(k))) return false;
        }
        if (q) {
          const entNames = d.confirmedEntityIds.map(id => entityMap.get(id)?.name ?? '').join(' ');
          const hay = `${d.title} ${d.rawContent} ${d.fuzzyEra} ${d.emotionTags.join(' ')} ${entNames}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.dateType === 'exact' && b.dateType === 'exact') {
          return (b.dreamDate ?? '').localeCompare(a.dreamDate ?? '');
        }
        if (a.dateType === 'exact') return -1;
        if (b.dateType === 'exact') return 1;
        return (b.eraOrder || 0) - (a.eraOrder || 0);
      });
  }, [dreams, onlyDrafts, filterType, filterTimeType, minLucidity, filterSensory, query, entityMap]);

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

  const shiftCalMonth = (delta: number) => {
    let m = calMonth + delta;
    let y = calYear;
    if (m < 0) {
      m = 11;
      y -= 1;
    } else if (m > 11) {
      m = 0;
      y += 1;
    }
    setCalYear(y);
    setCalMonth(m);
  };

  const renderDeleteControl = (dreamId: string, onBanner = false) => {
    const confirming = pendingDeleteId === dreamId;
    return (
      <button
        type="button"
        className={`dream-card-del-btn ${confirming ? 'confirming' : ''} ${onBanner ? 'on-banner' : ''}`}
        title={confirming ? '再次点击确认彻底删除' : '删除这条梦境'}
        aria-label={confirming ? '确认删除梦境' : '删除梦境'}
        onClick={e => {
          e.stopPropagation();
          if (confirming) {
            setPendingDeleteId(null);
            onDeleteDream(dreamId);
          } else {
            setPendingDeleteId(dreamId);
          }
        }}
      >
        {confirming ? '确认删除?' : '🗑'}
      </button>
    );
  };

  const renderGalleryCard = (d: DreamRecordDto) => {
    const aura = getDreamAura(d);
    const dt = DREAM_TYPES[d.dreamType];
    const titleObj = getDreamDisplayTitle(d);
    const ser = d.seriesId ? seriesMap.get(d.seriesId) : undefined;
    const sKeys = getActiveSensoryKeys(d.sensoryIntensities);

    return (
      <div
        key={d.id}
        className={`gallery-card ${d.status === 'draft' ? 'is-draft' : ''}`}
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
              {renderDeleteControl(d.id, true)}
            </div>
            {d.status === 'draft' && (
              <span className="aura-badge" style={{ background: 'rgba(245,185,113,0.32)', borderColor: '#f5b971' }}>
                待整理草稿
              </span>
            )}
          </div>
        </div>
        <div className="gallery-body">
          <h3 className={`card-title ${titleObj.untitled ? 'untitled' : ''}`}>{titleObj.text}</h3>
          <p className="card-excerpt">
            <RichText text={d.rawContent} preserveLines={false} />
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
              {ser && (
                <button
                  type="button"
                  className="series-tag"
                  style={{ cursor: onOpenStoryBible ? 'pointer' : undefined, border: 'none' }}
                  title="打开连续梦设定圣经 & EPUB 导出"
                  onClick={e => {
                    if (!onOpenStoryBible) return;
                    e.stopPropagation();
                    onOpenStoryBible(ser.id);
                  }}
                >
                  🎬 {ser.name}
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
  };

  const renderTimelineCard = (d: DreamRecordDto) => {
    const dt = DREAM_TYPES[d.dreamType];
    const titleObj = getDreamDisplayTitle(d);
    const ser = d.seriesId ? seriesMap.get(d.seriesId) : undefined;
    const sKeys = getActiveSensoryKeys(d.sensoryIntensities);

    return (
      <div
        key={d.id}
        className={`dream-card ${d.status === 'draft' ? 'is-draft' : ''}`}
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
            {renderDeleteControl(d.id, false)}
          </div>
        </div>
        <h3 className={`card-title ${titleObj.untitled ? 'untitled' : ''}`} style={{ margin: '6px 0' }}>
          {titleObj.text}
        </h3>
        <p className="card-excerpt">
          <RichText text={d.rawContent} preserveLines={false} />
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
            {ser && <span className="series-tag">🎬 {ser.name}</span>}
          </div>
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{d.realityAnchor}</span>
        </div>
      </div>
    );
  };

  const renderCalendar = () => {
    const firstDay = new Date(calYear, calMonth, 1).getDay();
    const mondayOffset = (firstDay + 6) % 7;
    const monthStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}`;
    const firstMonthIso = `${monthStr}-01`;
    const gridStartIso = shiftIsoDate(firstMonthIso, -mondayOffset);
    const calCells = Array.from({ length: 42 }, (_, idx) => shiftIsoDate(gridStartIso, idx));

    const byDate = new Map<string, DreamRecordDto[]>();
    dreams.forEach(d => {
      if (d.dateType === 'exact' && d.dreamDate) {
        const list = byDate.get(d.dreamDate) ?? [];
        list.push(d);
        byDate.set(d.dreamDate, list);
      }
    });

    const dayDreams = byDate.get(calSelectedDate) ?? [];
    const fuzzyDreams = dreams.filter(d => d.dateType === 'fuzzy');
    const selectedLog = logByDate.get(calSelectedDate);
    const selectedAlmanac = getDayAlmanac(calSelectedDate, todayIso);
    const isSelectedFuture = calSelectedDate > todayIso;

    const saveLightLog = (patch: Partial<RealityLogDto>) => {
      if (calSelectedDate > todayIso) return;
      const base: RealityLogDto = selectedLog ?? {
        logDate: calSelectedDate,
        dreamRecallState: dayDreams.length > 0 ? 'dreamed' : 'none',
        sleepQuality: 4,
        stressLevel: null,
        physioTags: [],
        notes: ''
      };
      onUpsertRealityLog({ ...base, ...patch, logDate: calSelectedDate });
    };

    const activeRecallState: DreamRecallState =
      selectedLog?.dreamRecallState ?? (dayDreams.length > 0 ? 'dreamed' : 'none');

    const jumpToday = () => {
      const [ty, tm] = todayIso.split('-').map(Number);
      setCalYear(ty);
      setCalMonth(tm - 1);
      setCalSelectedDate(todayIso);
    };

    const yearOptions = Array.from({ length: 16 }, (_, i) => 2020 + i);

    return (
      <>
        <div className="streak-banner">
          <div className="streak-banner-left">
            <div className={`streak-badge-orb ${streak.currentStreak >= 8 ? 'ringed' : ''}`}>
              {streak.currentBadge ? (
                <StreakBadgeIcon kind={streak.currentBadge.iconKind} size={26} />
              ) : (
                <span style={{ fontSize: 18 }}>🌙</span>
              )}
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 15 }}>
                  星轨连续观测 {streak.currentStreak} 天
                </strong>
                {streak.currentBadge ? (
                  <span className="mini-tag" style={{ background: 'var(--accent-teal-soft)', color: 'var(--accent-teal)' }}>
                    ✦ {streak.currentBadge.title}
                  </span>
                ) : (
                  <span className="mini-tag">距首个星章还差 {Math.max(1, 3 - streak.currentStreak)} 天</span>
                )}
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  历史最长 {streak.longestStreak} 天
                  {streak.nextMilestone
                    ? ` · 下一里程碑 ${streak.nextMilestone.days} 天「${streak.nextMilestone.title}」`
                    : ' · 已达成全星章'}
                </span>
              </div>
              <div className="streak-milestones-row">
                {STREAK_MILESTONES.map(m => {
                  const unlocked = streak.longestStreak >= m.days || streak.currentStreak >= m.days;
                  return (
                    <button
                      key={m.days}
                      className={`streak-ms-pill ${unlocked ? 'unlocked' : ''}`}
                      title={
                        unlocked
                          ? `${m.days}天 · ${m.title}（点击重温星章庆典）`
                          : `连续 ${m.days} 天解锁「${m.title}」`
                      }
                      onClick={() => {
                        if (unlocked) onReplayCelebration(m.days);
                      }}
                    >
                      <StreakBadgeIcon kind={m.iconKind} size={14} glow={unlocked} />
                      <span>{m.days}天</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {!streak.todayChecked ? (
              <button
                className="btn btn-teal btn-sm"
                onClick={() => {
                  setCalSelectedDate(todayIso);
                  onQuickCheckInNoDream(todayIso);
                }}
              >
                ☁️ 今日无梦打卡 (续接星轨)
              </button>
            ) : (
              <span className="mini-tag" style={{ background: 'var(--accent-teal-soft)', color: 'var(--accent-teal)', padding: '5px 10px' }}>
                ✓ 今日星夜已观测
              </span>
            )}
          </div>
        </div>

        <div className="calendar-layout">
          <div className="panel-box">
            <div className="cal-header">
              <div className="cal-nav-controls">
                <select
                  className="input cal-select"
                  value={calYear}
                  aria-label="选择年份"
                  onChange={e => setCalYear(Number(e.target.value))}
                >
                  {yearOptions.map(y => (
                    <option key={y} value={y}>
                      {y}年
                    </option>
                  ))}
                </select>
                <button className="btn btn-sm" onClick={() => shiftCalMonth(-1)} aria-label="上一月">
                  ◀
                </button>
                <select
                  className="input cal-select"
                  value={calMonth}
                  aria-label="选择月份"
                  onChange={e => setCalMonth(Number(e.target.value))}
                >
                  {Array.from({ length: 12 }, (_, m) => (
                    <option key={m} value={m}>
                      {m + 1}月
                    </option>
                  ))}
                </select>
                <button className="btn btn-sm" onClick={() => shiftCalMonth(1)} aria-label="下一月">
                  ▶
                </button>
                <button className="btn btn-sm" onClick={jumpToday}>
                  今天
                </button>
              </div>
              <div className="cal-legend">
                <span>🌙 记梦</span>
                <span style={{ color: 'var(--accent-teal)' }}>✦ 清醒</span>
                <span>☁️ 无梦</span>
                <span style={{ color: 'var(--accent-amber)' }}>🪐 8天+</span>
                <span className="cal-legend-hint">双击看黄历</span>
              </div>
            </div>

            <div className="cal-grid">
              {['一', '二', '三', '四', '五', '六', '日'].map((w, idx) => (
                <div key={w} className={`cal-weekday ${idx >= 5 ? 'weekend' : ''}`}>
                  {w}
                </div>
              ))}
              {calCells.map((iso, idx) => {
                const day = Number(iso.slice(8, 10));
                const isOutsideMonth = !iso.startsWith(monthStr);
                const items = byDate.get(iso) ?? [];
                const dayLog = logByDate.get(iso);
                const almanac = getDayAlmanac(iso, todayIso);
                const maxLuc = items.reduce((m, x) => Math.max(m, x.lucidityScore), 0);
                const heatCls = items.length
                  ? maxLuc >= 4
                    ? 'heat-3'
                    : items.length > 1
                      ? 'heat-2'
                      : 'heat-1'
                  : dayLog
                    ? 'checked-no-dream'
                    : '';
                const inStreak = streak.streakDates.has(iso);
                const runLen = streak.streakRunLengthByDate.get(iso) ?? 0;
                const colIdx = idx % 7;
                const linkNext =
                  colIdx < 6 &&
                  streak.activeDates.has(iso) &&
                  streak.activeDates.has(shiftIsoDate(iso, 1));
                const hasLucid = items.some(x => x.dreamType === 'lucid' || x.lucidityScore >= 4);
                const isFuture = iso > todayIso;
                const holidayCls =
                  almanac.holidayBadge === '休'
                    ? 'holiday-rest'
                    : almanac.holidayBadge === '班'
                      ? 'holiday-work'
                      : '';

                return (
                  <div
                    key={iso}
                    className={`cal-cell ${heatCls} ${holidayCls} ${isOutsideMonth ? 'outside-month' : ''} ${isFuture ? 'future-day' : ''} ${inStreak ? 'streak-active' : ''} ${calSelectedDate === iso ? 'selected' : ''} ${iso === todayIso ? 'is-today' : ''}`}
                    title={`${iso} ${almanac.lunarFullText}${isFuture ? ' · 尚未到来（双击可查黄历）' : ' · 双击查看完整黄历 宜/忌'}`}
                    onClick={() => {
                      setCalSelectedDate(iso);
                      if (isOutsideMonth) {
                        const [y, m] = iso.split('-').map(Number);
                        setCalYear(y);
                        setCalMonth(m - 1);
                      }
                    }}
                    onDoubleClick={() => {
                      setCalSelectedDate(iso);
                      setAlmanacModalDate(iso);
                    }}
                  >
                    {linkNext && <span className="cal-streak-line" />}
                    {almanac.holidayBadge && (
                      <span
                        className={`cal-holiday-badge ${almanac.holidayBadge === '休' ? 'rest' : 'work'}`}
                      >
                        {almanac.holidayBadge}
                      </span>
                    )}
                    <div className="cal-cell-top">
                      <span
                        className={`cal-day-num ${almanac.isWeekend && almanac.holidayBadge !== '班' ? 'weekend' : ''}`}
                      >
                        {day}
                      </span>
                      <span
                        className="cal-celestial"
                        title={runLen >= 8 ? `连续第 ${runLen} 天（星环达成）` : undefined}
                      >
                        {runLen >= 8 ? (
                          <StreakBadgeIcon kind="saturn" size={12} />
                        ) : hasLucid ? (
                          <span style={{ color: 'var(--accent-teal)' }}>✦</span>
                        ) : items.length > 0 ? (
                          <span>🌙</span>
                        ) : dayLog?.dreamRecallState === 'vague' ? (
                          <span>🌫️</span>
                        ) : dayLog ? (
                          <span style={{ opacity: 0.75 }}>☁️</span>
                        ) : null}
                      </span>
                    </div>

                    <div className={`cal-lunar-sub ${almanac.subLabelKind}`}>
                      {almanac.cellSubLabel}
                    </div>

                    <div className="cal-dots">
                      {items.map(x => (
                        <span key={x.id} className={`cal-dot ${x.status === 'draft' ? 'draft' : ''}`} />
                      ))}
                      {dayLog?.sleepQuality && (
                        <span
                          className={`cal-sleep-dot q-${dayLog.sleepQuality}`}
                          title={`睡眠体感 ${dayLog.sleepQuality}/5`}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 农历 & 黄历摘要条（点击/双击唤出完整弹框） */}
            <div
              className="almanac-strip"
              role="button"
              tabIndex={0}
              onClick={() => setAlmanacModalDate(calSelectedDate)}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setAlmanacModalDate(calSelectedDate);
                }
              }}
            >
              <div className="almanac-strip-left">
                <div className="almanac-strip-lunar">{selectedAlmanac.lunarFullText}</div>
                <div className="almanac-strip-year">
                  {selectedAlmanac.ganZhiYear} {selectedAlmanac.zodiac}年
                  {selectedAlmanac.holidayName ? ` · ${selectedAlmanac.holidayName}` : ''}
                </div>
              </div>
              <div className="almanac-strip-mid">
                <div className="almanac-strip-line">
                  <span className="almanac-badge-yi">宜</span>
                  <span className="almanac-strip-text">
                    {selectedAlmanac.yi.slice(0, 10).join('.')}
                  </span>
                </div>
                <div className="almanac-strip-line">
                  <span className="almanac-badge-ji">忌</span>
                  <span className="almanac-strip-text">
                    {selectedAlmanac.ji.slice(0, 8).join('.')}
                  </span>
                </div>
                <div className="almanac-strip-dist">
                  <span>🕒 {selectedAlmanac.distanceLabel || `${selectedAlmanac.isoDate} · 今日`}</span>
                  {selectedAlmanac.solarTerm && <span> · 节气 {selectedAlmanac.solarTerm}</span>}
                </div>
              </div>
              <span className="almanac-strip-cta">完整黄历 ▸</span>
            </div>
          </div>

          <div className="panel-box" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="light-sleep-card">
              <div className="cal-header" style={{ marginBottom: 8 }}>
                <strong style={{ fontSize: 13.5 }}>🌌 {calSelectedDate} · 晨间观测 & 轻睡眠</strong>
                {isSelectedFuture ? (
                  <span className="mini-tag" style={{ color: 'var(--accent-amber)' }}>⏳ 尚未到来</span>
                ) : selectedLog || dayDreams.length > 0 ? (
                  <span className="mini-tag" style={{ color: 'var(--accent-teal)' }}>✓ 已点亮当日</span>
                ) : (
                  <span className="mini-tag">未打卡</span>
                )}
              </div>

              {isSelectedFuture ? (
                <div className="future-lock-notice">
                  <strong>⏳ {calSelectedDate} 尚未到来，不能提前签到打卡</strong>
                  <p>
                    星轨连签与晨间观测只允许记录今天及以前的日期。你仍可在左侧预览该日的农历、节假日安排，或双击卡片查看完整黄历宜忌。
                  </p>
                </div>
              ) : (
                <>
                  <div className="segmented" style={{ width: '100%', marginBottom: 8 }}>
                    {(
                      [
                        { key: 'dreamed', label: '🌙 有清晰梦' },
                        { key: 'vague', label: '🌫️ 模糊片段' },
                        { key: 'none', label: '☁️ 今日无梦' }
                      ] as const
                    ).map(opt => (
                      <button
                        key={opt.key}
                        style={{ flex: 1 }}
                        className={activeRecallState === opt.key ? 'active' : ''}
                        onClick={() => saveLightLog({ dreamRecallState: opt.key })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 5 }}>
                    昨夜睡眠体感（轻点 1 次即保存）：
                  </div>
                  <div className="sleep-emoji-row">
                    {SLEEP_QUALITY_OPTIONS.map(opt => {
                      const active = selectedLog?.sleepQuality === opt.score;
                      return (
                        <button
                          key={opt.score}
                          className={`sleep-emoji-btn ${active ? 'active' : ''}`}
                          onClick={() => saveLightLog({ sleepQuality: opt.score })}
                        >
                          <span>{opt.icon}</span>
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 8 }}>
                    {LIGHT_SLEEP_TAGS.map(tag => {
                      const currentTags = selectedLog?.physioTags ?? [];
                      const active = currentTags.includes(tag);
                      return (
                        <span
                          key={tag}
                          className={`chip ${active ? 'active' : ''}`}
                          style={{ fontSize: 11, padding: '2px 8px' }}
                          onClick={() => {
                            const nextTags = active
                              ? currentTags.filter(t => t !== tag)
                              : [...currentTags, tag];
                            saveLightLog({ physioTags: nextTags });
                          }}
                        >
                          {tag}
                        </span>
                      );
                    })}
                  </div>

                  <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                    <input
                      type="text"
                      className="input"
                      style={{ flex: 1, fontSize: 12, padding: '5px 8px' }}
                      placeholder="可选一句话记录今天状态（如：睡前喝茶/早起神清）..."
                      value={noteDraft}
                      onChange={e => setNoteDraft(e.target.value)}
                      onBlur={() => {
                        if (noteDraft !== (selectedLog?.notes ?? '')) {
                          saveLightLog({ notes: noteDraft });
                        }
                      }}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          saveLightLog({ notes: noteDraft });
                        }
                      }}
                    />
                  </div>
                </>
              )}
            </div>

            <div>
              <div className="cal-header">
                <strong>📅 {calSelectedDate} 的梦境</strong>
                <button
                  className="btn btn-primary btn-sm"
                  disabled={isSelectedFuture}
                  title={isSelectedFuture ? '该日期尚未到来，暂不可记录梦境' : undefined}
                  onClick={() => onOpenQuickDraft(calSelectedDate, false)}
                >
                  + 补记当天
                </button>
              </div>
              {dayDreams.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {dayDreams.map(renderTimelineCard)}
                </div>
              ) : (
                <div style={{ padding: '18px 10px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 12.5 }}>
                  {isSelectedFuture
                    ? '⏳ 这一天还没有到来，等当天醒来后再来记录梦境吧。'
                    : '这一天还没有记录梦境内容。上方可直接打「今日无梦」延续星轨，或点击右上角补记梦境。'}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="panel-box" style={{ marginTop: 16 }}>
          <div className="cal-header" style={{ marginBottom: 10 }}>
            <div>
              <strong>🕰️ 模糊时间 / 童年记忆档案馆（不落入具体日历的老梦）</strong>
              <span style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 8 }}>共 {fuzzyDreams.length} 条</span>
            </div>
            <button className="btn btn-sm" onClick={() => onOpenQuickDraft(undefined, true)}>
              + 补录一条老梦
            </button>
          </div>
          <div className="dream-gallery">{fuzzyDreams.map(renderGalleryCard)}</div>
        </div>
      </>
    );
  };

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

      <div className="content-scroll">
        {viewMode === 'calendar' ? (
          renderCalendar()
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
                      <b>{dreams.filter(d => d.seriesId === 's1').length}</b> 集，支持时间轴演化回放。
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
              <div className="dream-gallery">{filtered.map(renderGalleryCard)}</div>
            ) : (
              <div className="timeline-rail">{filtered.map(renderTimelineCard)}</div>
            )}
          </>
        )}
      </div>

      <AlmanacDetailModal
        isoDate={almanacModalDate}
        dayDreams={
          almanacModalDate
            ? dreams.filter(d => d.dateType === 'exact' && d.dreamDate === almanacModalDate)
            : []
        }
        realityLog={almanacModalDate ? logByDate.get(almanacModalDate) : undefined}
        onClose={() => setAlmanacModalDate(null)}
        onOpenDream={onOpenDream}
        onQuickCreateDream={dateIso => onOpenQuickDraft(dateIso)}
      />
    </>
  );
};
