import React, { useEffect, useMemo, useState } from 'react';
import { getDayAlmanac } from '../../core/lunarCalendar';
import {
  STREAK_MILESTONES,
  computeStreakSummary,
  getLocalIsoDate,
  shiftIsoDate
} from '../../core/streak';
import {
  DreamRecallState,
  DreamRecordDto,
  LIGHT_SLEEP_TAGS,
  RealityLogDto,
  SLEEP_QUALITY_OPTIONS
} from '../../types/domain';
import { AlmanacDetailModal } from '../AlmanacDetailModal';
import { StreakBadgeIcon } from '../StreakBadgeIcon';

export interface CalendarBoardProps {
  dreams: DreamRecordDto[];
  realityLogs: RealityLogDto[];
  celebratedMilestones: number[];
  onOpenDream: (dreamId: string) => void;
  onOpenQuickDraft: (presetDate?: string, forceFuzzy?: boolean) => void;
  onUpsertRealityLog: (log: RealityLogDto) => void;
  onQuickCheckInNoDream: (dateIso: string) => void;
  onReplayCelebration: (days: number) => void;
  renderTimelineCard: (d: DreamRecordDto) => React.ReactNode;
  renderGalleryCard: (d: DreamRecordDto) => React.ReactNode;
}

export const CalendarBoard: React.FC<CalendarBoardProps> = ({
  dreams,
  realityLogs,
  celebratedMilestones,
  onOpenDream,
  onOpenQuickDraft,
  onUpsertRealityLog,
  onQuickCheckInNoDream,
  onReplayCelebration,
  renderTimelineCard,
  renderGalleryCard
}) => {
  const todayIso = getLocalIsoDate();
  const [calYear, setCalYear] = useState(() => new Date().getFullYear());
  const [calMonth, setCalMonth] = useState(() => new Date().getMonth());
  const [calSelectedDate, setCalSelectedDate] = useState(() => getLocalIsoDate());
  const [almanacModalDate, setAlmanacModalDate] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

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

  const { monthStr, calCells } = useMemo(() => {
    const firstDay = new Date(calYear, calMonth, 1).getDay();
    const mondayOffset = (firstDay + 6) % 7;
    const mStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}`;
    const firstMonthIso = `${mStr}-01`;
    const gridStartIso = shiftIsoDate(firstMonthIso, -mondayOffset);
    const cells = Array.from({ length: 42 }, (_, idx) => shiftIsoDate(gridStartIso, idx));
    return { monthStr: mStr, calCells: cells };
  }, [calYear, calMonth]);

  const { byDate, fuzzyDreams } = useMemo(() => {
    const dateMap = new Map<string, DreamRecordDto[]>();
    const fuzzy: DreamRecordDto[] = [];
    for (const d of dreams) {
      if (d.dateType === 'exact' && d.dreamDate) {
        let list = dateMap.get(d.dreamDate);
        if (!list) {
          list = [];
          dateMap.set(d.dreamDate, list);
        }
        list.push(d);
      } else if (d.dateType === 'fuzzy') {
        fuzzy.push(d);
      }
    }
    return { byDate: dateMap, fuzzyDreams: fuzzy };
  }, [dreams]);

  const dayDreams = byDate.get(calSelectedDate) ?? [];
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
                <span
                  className="mini-tag"
                  style={{ background: 'var(--accent-teal-soft)', color: 'var(--accent-teal)' }}
                >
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
            <span
              className="mini-tag"
              style={{ background: 'var(--accent-teal-soft)', color: 'var(--accent-teal)', padding: '5px 10px' }}
            >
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
