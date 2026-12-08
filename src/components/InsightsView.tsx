import React, { useMemo, useState } from 'react';
import {
  computeDailyRhythmSeries,
  computeLunarPhaseCorrelation,
  computeTagTriggerStats
} from '../core/insightsAnalytics';
import { analyzeLucidTraining } from '../core/lucidAnalytics';
import { computeSleepDreamInsights, computeStreakSummary } from '../core/streak';
import { DreamRecordDto, EntityDto, RealityLogDto, SENSORY_LIST, SensoryMap } from '../types/domain';
import { MonthlyReportModal } from './MonthlyReportModal';
import { SensoryRadar } from './SensoryRadar';
import { StreakBadgeIcon } from './StreakBadgeIcon';

interface InsightsViewProps {
  dreams: DreamRecordDto[];
  entities: EntityDto[];
  realityLogs: RealityLogDto[];
  celebratedMilestones: number[];
  pinnedSigns?: string[];
  onTogglePinSign?: (label: string) => void;
  onOpenLucidSettings?: () => void;
  onOpenExport: (mode: 'counselor' | 'markdown') => void;
  onToast?: (msg: string) => void;
}

export const InsightsView: React.FC<InsightsViewProps> = ({
  dreams,
  entities,
  realityLogs,
  celebratedMilestones,
  pinnedSigns = [],
  onTogglePinSign,
  onOpenLucidSettings,
  onOpenExport,
  onToast = () => {}
}) => {
  const [reportOpen, setReportOpen] = useState(false);
  const [lucidWindowDays, setLucidWindowDays] = useState<number | null>(90);
  const [checkDoneAt, setCheckDoneAt] = useState<string | null>(null);

  const { total, avgLuc, lucidCount, avgSensory, sensoryStats } = useMemo(() => {
    const totalCount = dreams.length;
    let lucSum = 0;
    let lucidCnt = 0;
    const sensorySums = new Array<number>(SENSORY_LIST.length).fill(0);
    const sensoryCounts = new Array<number>(SENSORY_LIST.length).fill(0);

    for (const d of dreams) {
      lucSum += d.lucidityScore;
      if (d.dreamType === 'lucid' || d.lucidityScore >= 4) {
        lucidCnt += 1;
      }
      for (let i = 0; i < SENSORY_LIST.length; i += 1) {
        const lv = d.sensoryIntensities[SENSORY_LIST[i].key] ?? 0;
        if (lv > 0) {
          sensoryCounts[i] += 1;
          sensorySums[i] += lv;
        }
      }
    }

    const avgSens: SensoryMap = {};
    const stats = SENSORY_LIST.map((s, idx) => {
      const cnt = sensoryCounts[idx];
      const sum = sensorySums[idx];
      const weighted = totalCount
        ? Math.min(5, Math.max(1, Math.round((sum / totalCount) * 1.4)))
        : 1;
      avgSens[s.key] = cnt ? (weighted as 1 | 2 | 3 | 4 | 5) : undefined;
      const pct = totalCount ? Math.round((cnt / totalCount) * 100) : 0;
      return {
        ...s,
        cnt,
        pct,
        avgLv: cnt ? (sum / cnt).toFixed(1) : '0'
      };
    }).sort((a, b) => b.cnt - a.cnt);

    return {
      total: totalCount,
      avgLuc: totalCount ? (lucSum / totalCount).toFixed(1) : '0',
      lucidCount: lucidCnt,
      avgSensory: avgSens,
      sensoryStats: stats
    };
  }, [dreams]);

  const streak = useMemo(
    () => computeStreakSummary(dreams, realityLogs, celebratedMilestones),
    [dreams, realityLogs, celebratedMilestones]
  );
  const sleepInsights = useMemo(
    () => computeSleepDreamInsights(dreams, realityLogs),
    [dreams, realityLogs]
  );
  const rhythm30 = useMemo(
    () => computeDailyRhythmSeries(dreams, realityLogs, 30),
    [dreams, realityLogs]
  );
  const lunarStats = useMemo(() => computeLunarPhaseCorrelation(dreams), [dreams]);
  const tagTriggers = useMemo(
    () => computeTagTriggerStats(dreams, realityLogs),
    [dreams, realityLogs]
  );
  const lucidSummary = useMemo(
    () => analyzeLucidTraining(dreams, entities, lucidWindowDays),
    [dreams, entities, lucidWindowDays]
  );

  const maxLunarCount = Math.max(1, ...lunarStats.map(l => l.dreamCount));

  // SVG points for lucidity line (y=15..115 maps 5..1)
  const lucPoints = rhythm30
    .map((p, idx) => {
      if (p.avgLucidity === null) return null;
      const x = 18 + idx * 21;
      const y = 115 - ((p.avgLucidity - 1) / 4) * 90;
      return `${x},${y.toFixed(1)}`;
    })
    .filter((s): s is string => Boolean(s));

  return (
    <>
      <div className="topbar">
        <div className="topbar-left">
          <span className="topbar-title">📊 感官与节律洞察</span>
          <span className="topbar-sub">基于本地 SQLite 统计（无 AI 也可实时计算）</span>
        </div>
        <div className="topbar-right">
          <button className="btn btn-teal btn-sm" onClick={() => setReportOpen(true)}>
            🌌 生成天文台月报
          </button>
          <button className="btn btn-sm" onClick={() => onOpenExport('counselor')}>
            🩺 导出咨询师复盘报告
          </button>
          <button className="btn btn-primary btn-sm" onClick={() => onOpenExport('markdown')}>
            📦 全量导出 Markdown
          </button>
        </div>
      </div>

      <div className="content-scroll">
        <div className="stats-grid">
          <div className="stat-card">
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>累计归档梦境</div>
            <div className="stat-val">{total}</div>
          </div>
          <div className="stat-card">
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>平均自由意志清醒度</div>
            <div className="stat-val" style={{ color: 'var(--accent-amber)' }}>
              {avgLuc} / 5
            </div>
          </div>
          <div className="stat-card">
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>星轨连续观测</div>
            <div className="stat-val" style={{ color: 'var(--accent-teal)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span>{streak.currentStreak} 天</span>
              {streak.currentBadge && <StreakBadgeIcon kind={streak.currentBadge.iconKind} size={22} />}
            </div>
          </div>
          <div className="stat-card">
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>高清醒 / 实体图谱</div>
            <div className="stat-val" style={{ color: 'var(--accent-violet)' }}>
              {lucidCount} / {entities.length}
            </div>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 14 }}>
          <div className="panel-box" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
            <div style={{ fontWeight: 600, marginBottom: 8, alignSelf: 'flex-start' }}>📡 全局感官雷达</div>
            <SensoryRadar sensory={avgSensory} size={220} />
          </div>

          <div className="panel-box">
            <div style={{ fontWeight: 600, marginBottom: 12 }}>🖐️ 感官频率与平均拟真度</div>
            {sensoryStats.map(s => (
              <div key={s.key} className="bar-row">
                <span style={{ width: 92 }}>
                  {s.icon} {s.label}
                </span>
                <div className="bar-track">
                  <div className="bar-fill" style={{ width: `${s.pct}%` }} />
                </div>
                <span style={{ width: 82, textAlign: 'right', color: 'var(--text-muted)' }}>
                  {s.cnt}次 · 均{s.avgLv}
                </span>
              </div>
            ))}
          </div>

          <div className="panel-box">
            <div style={{ fontWeight: 600, marginBottom: 12 }}>🌙 轻睡眠观测 & 梦境关联</div>
            <div className="sec-card" style={{ marginBottom: 8 }}>
              <b>观测概览：</b> 已记录 <b>{sleepInsights.loggedDays}</b> 天睡眠状态，平均体感{' '}
              <b>{sleepInsights.avgSleepQuality ?? '—'} / 5</b>，历史最长连签 <b>{streak.longestStreak}</b> 天。
            </div>
            <div className="sec-card" style={{ marginBottom: 8 }}>
              <b>睡眠深浅与回忆率：</b>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                • 踏实深睡 (4–5星)：记梦回忆率{' '}
                <b>{sleepInsights.deepSleepRecallRate !== null ? `${sleepInsights.deepSleepRecallRate}%` : '待积累'}</b>
                <br />• 浅睡 / 熬夜时段：记梦回忆率{' '}
                <b>{sleepInsights.lightOrLateRecallRate !== null ? `${sleepInsights.lightOrLateRecallRate}%` : '待积累'}</b>
              </div>
            </div>
            <div className="sec-card">
              <b>高频状态标签：</b>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                {sleepInsights.topSleepTags.length > 0 ? (
                  sleepInsights.topSleepTags.map(t => (
                    <span key={t.tag} className="mini-tag">
                      {t.tag} · {t.count}次
                    </span>
                  ))
                ) : (
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    在日历右侧轻点每日状态即可自动累积统计
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* P2 新增：近 30 天睡眠 × 清醒度双轨图 + 月相与作息触发分析 */}
        <div className="insights-chart-grid">
          <div className="panel-box insights-wide-card">
            <div className="cal-header" style={{ marginBottom: 10 }}>
              <div>
                <strong>📈 近 30 天睡眠体感 × 梦境清醒度双轨节律</strong>
                <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                  青色柱高代表昨夜睡眠体感 (1~5)，蓝紫折线代表当日梦境自由意志清醒度，玫红圆点标注噩梦出现日
                </div>
              </div>
              <div style={{ display: 'flex', gap: 10, fontSize: 11.5, color: 'var(--text-muted)' }}>
                <span style={{ color: 'var(--accent-teal)' }}>▮ 睡眠体感</span>
                <span style={{ color: 'var(--accent-primary)' }}>● 清醒度曲线</span>
                <span style={{ color: 'var(--accent-rose)' }}>● 噩梦</span>
              </div>
            </div>

            <div className="insights-svg-wrap">
              <svg viewBox="0 0 656 146" width="100%" height="146">
                {[1, 2, 3, 4, 5].map(level => {
                  const y = 115 - ((level - 1) / 4) * 90;
                  return (
                    <g key={level}>
                      <line
                        x1="10"
                        y1={y}
                        x2="646"
                        y2={y}
                        stroke="rgba(140,160,210,0.12)"
                        strokeDasharray="3 3"
                      />
                    </g>
                  );
                })}

                {rhythm30.map((p, idx) => {
                  const x = 18 + idx * 21;
                  const barH = p.sleepQuality ? (p.sleepQuality / 5) * 90 : 0;
                  const barY = 115 - barH;
                  return (
                    <g key={p.dateIso}>
                      <title>
                        {`${p.dateIso}\n睡眠体感: ${p.sleepQuality ?? '未记'}/5\n平均清醒度: ${p.avgLucidity ?? '无梦'}/5\n梦境数: ${p.dreamCount}`}
                      </title>
                      {p.sleepQuality ? (
                        <rect
                          x={x - 5}
                          y={barY}
                          width="10"
                          height={barH}
                          rx="3"
                          fill="rgba(56, 226, 199, 0.36)"
                        />
                      ) : (
                        <rect
                          x={x - 5}
                          y={112}
                          width="10"
                          height="3"
                          rx="1.5"
                          fill="rgba(140,160,210,0.16)"
                        />
                      )}
                      {idx % 5 === 0 && (
                        <text
                          x={x}
                          y={136}
                          textAnchor="middle"
                          fontSize="9.5"
                          fill="currentColor"
                          opacity="0.55"
                        >
                          {p.label}
                        </text>
                      )}
                    </g>
                  );
                })}

                {lucPoints.length >= 2 && (
                  <polyline
                    fill="none"
                    stroke="var(--accent-primary)"
                    strokeWidth="2.2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={lucPoints.join(' ')}
                  />
                )}

                {rhythm30.map((p, idx) => {
                  if (p.avgLucidity === null) return null;
                  const x = 18 + idx * 21;
                  const y = 115 - ((p.avgLucidity - 1) / 4) * 90;
                  return (
                    <circle
                      key={`pt-${p.dateIso}`}
                      cx={x}
                      cy={y}
                      r={p.hasNightmare ? 4.4 : 3.4}
                      fill={p.hasNightmare ? 'var(--accent-rose)' : 'var(--accent-primary)'}
                      stroke="var(--bg-surface-solid)"
                      strokeWidth="1.2"
                    />
                  );
                })}
              </svg>
            </div>
          </div>

          <div className="panel-box">
            <div style={{ fontWeight: 600, marginBottom: 10 }}>🌕 农历月相 × 梦境活跃度与清醒度</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {lunarStats.map(b => (
                <div key={b.key} className="bar-row">
                  <span style={{ width: 122, whiteSpace: 'nowrap' }}>
                    {b.icon} {b.label}
                  </span>
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{
                        width: `${Math.round((b.dreamCount / maxLunarCount) * 100)}%`,
                        background:
                          b.key === 'full'
                            ? 'linear-gradient(90deg, var(--accent-amber), var(--accent-teal))'
                            : undefined
                      }}
                    />
                  </div>
                  <span style={{ width: 96, textAlign: 'right', color: 'var(--text-muted)', fontSize: 11.5 }}>
                    {b.dreamCount}梦 · 均{b.avgLucidity ?? '—'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="panel-box">
            <div style={{ fontWeight: 600, marginBottom: 10 }}>🏷️ 现实作息标签 × 记梦与噩梦触发率</div>
            {tagTriggers.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {tagTriggers.map(t => (
                  <div key={t.tag} className="sec-card" style={{ padding: '8px 10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <b style={{ fontSize: 12.5 }}>{t.tag}</b>
                      <span className="mini-tag">记录 {t.loggedCount} 次</span>
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4, display: 'flex', gap: 12 }}>
                      <span>🌙 做梦回忆率：<b style={{ color: 'var(--accent-teal)' }}>{t.recallRate}%</b></span>
                      <span>⚡ 噩梦率：<b style={{ color: t.nightmareRate > 0 ? 'var(--accent-rose)' : 'var(--text-muted)' }}>{t.nightmareRate}%</b></span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="muted" style={{ fontSize: 12 }}>
                在日历右侧轻点「熬夜」「运动放松」「微醺/咖啡」等作息标签后，这里将自动统计不同现实因素与梦境的关联。
              </div>
            )}
          </div>
        </div>

        {/* 🌀 清醒梦训练中心与 Dream Signs 梦兆雷达 */}
        <div className="panel-box" style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                🌀 清醒梦训练中心 · Dream Signs 梦兆雷达
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                自动从高频实体、强感官与情绪中提炼“梦兆锚点”；当现实中也出现这些线索时触发清醒自检
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <div className="segmented">
                <button
                  className={lucidWindowDays === 30 ? 'active' : ''}
                  onClick={() => setLucidWindowDays(30)}
                >
                  近 30 天
                </button>
                <button
                  className={lucidWindowDays === 90 ? 'active' : ''}
                  onClick={() => setLucidWindowDays(90)}
                >
                  近 90 天
                </button>
                <button
                  className={lucidWindowDays === null ? 'active' : ''}
                  onClick={() => setLucidWindowDays(null)}
                >
                  全量档案
                </button>
              </div>
              {onOpenLucidSettings && (
                <button className="btn btn-sm" onClick={onOpenLucidSettings}>
                  ⏰ 现实检验提醒设置
                </button>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
            <span className="mini-tag entity">
              统计范围：{lucidSummary.totalDreams} 场梦
            </span>
            <span className="mini-tag" style={{ color: 'var(--accent-teal)' }}>
              高清醒度占比：{lucidSummary.lucidRatePercent}% ({lucidSummary.lucidOrHighCount} 场)
            </span>
            <span className="mini-tag">
              平均清醒度：{lucidSummary.avgLucidity} / 5
            </span>
            <button
              className="btn btn-teal btn-sm"
              style={{ marginLeft: 'auto' }}
              onClick={() => {
                setCheckDoneAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
                onToast('✓ 完成一次清醒梦现实检验！试着捏住鼻子吸气或再看一遍文字');
              }}
            >
              {checkDoneAt ? `✓ 今日已完成自检 (${checkDoneAt})` : '✨ 立即做一次 10s 现实检验'}
            </button>
          </div>

          {lucidSummary.signs.length > 0 ? (
            <div className="lucid-sign-grid">
              {lucidSummary.signs.slice(0, 8).map(sign => {
                const pinned = pinnedSigns.includes(sign.label);
                return (
                  <div key={sign.id} className={`lucid-sign-card ${pinned ? 'pinned' : ''}`}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <strong style={{ fontSize: 13 }}>{sign.label}</strong>
                      <span className="mini-tag">{sign.count} 场 · 均{sign.avgLucidity}★</span>
                    </div>
                    <div className="muted" style={{ fontSize: 11.5, marginTop: 4, lineHeight: 1.5 }}>
                      {sign.realityCheckTip}
                    </div>
                    {onTogglePinSign && (
                      <div style={{ marginTop: 8, display: 'flex', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className={`btn btn-sm ${pinned ? 'btn-teal' : ''}`}
                          onClick={() => onTogglePinSign(sign.label)}
                        >
                          {pinned ? '📌 已设为检验锚点' : '📌 钉选为检验锚点'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="muted" style={{ fontSize: 12 }}>
              继续记录并关联人物/地点/意象后，系统会自动汇总高频梦兆。
            </div>
          )}

          {lucidSummary.trend.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <div className="muted" style={{ fontSize: 11.5, marginBottom: 6 }}>
                按周清醒度演化趋势（最近 {lucidSummary.trend.slice(-8).length} 周）
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', height: 64 }}>
                {lucidSummary.trend.slice(-8).map(pt => (
                  <div
                    key={pt.label}
                    style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}
                    title={`${pt.label}周：${pt.totalCount}场梦 · 清醒${pt.lucidCount}场 · 平均${pt.avgLucidity}/5`}
                  >
                    <div
                      style={{
                        width: '100%',
                        maxWidth: 36,
                        height: `${Math.max(10, Math.round((pt.avgLucidity / 5) * 44))}px`,
                        borderRadius: '6px 6px 2px 2px',
                        background:
                          pt.lucidCount > 0
                            ? 'linear-gradient(180deg, var(--accent-teal), var(--accent-primary))'
                            : 'rgba(148, 163, 184, 0.28)'
                      }}
                    />
                    <span className="muted" style={{ fontSize: 10 }}>
                      {pt.label}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <MonthlyReportModal
        open={reportOpen}
        dreams={dreams}
        entities={entities}
        realityLogs={realityLogs}
        celebratedMilestones={celebratedMilestones}
        onClose={() => setReportOpen(false)}
        onToast={onToast}
      />
    </>
  );
};
