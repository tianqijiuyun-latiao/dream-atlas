import { Solar } from 'lunar-typescript';
import { getLocalIsoDate, shiftIsoDate, STREAK_MILESTONES } from './streak';
import {
  DreamRecordDto,
  EntityDto,
  RealityLogDto,
  SENSORY_LIST,
  getDreamDisplayTitle
} from '../types/domain';

export interface DailyRhythmPoint {
  dateIso: string;
  label: string;
  sleepQuality: number | null;
  avgLucidity: number | null;
  dreamCount: number;
  hasNightmare: boolean;
}

export type LunarBucketKey = 'new' | 'waxing' | 'full' | 'waning';

export interface LunarPhaseStat {
  key: LunarBucketKey;
  icon: string;
  label: string;
  dreamCount: number;
  lucidCount: number;
  avgLucidity: number | null;
}

export interface TagTriggerStat {
  tag: string;
  loggedCount: number;
  recallRate: number;
  nightmareRate: number;
}

export interface MonthlyReportData {
  month: string; // YYYY-MM
  monthLabel: string;
  dreamCount: number;
  lucidCount: number;
  checkedDays: number;
  maxStreakInMonth: number;
  avgSleep: string;
  avgLucidity: string;
  topEntities: Array<{ name: string; count: number }>;
  topSensoryLabel: string;
  highlightTitle: string;
  highlightQuote: string;
  badgeTitles: string[];
}

export function classifyLunarPhase(isoDate: string): LunarBucketKey {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return 'new';
  const lunar = Solar.fromYmd(y, m, d).getLunar();
  const yueXiang = lunar.getYueXiang();
  const lunarDay = lunar.getDay();

  if (yueXiang.includes('望') || (lunarDay >= 14 && lunarDay <= 17)) {
    return 'full';
  }
  if (yueXiang.includes('朔') || lunarDay <= 3 || lunarDay >= 28) {
    return 'new';
  }
  if (yueXiang.includes('上弦') || (lunarDay >= 4 && lunarDay <= 13)) {
    return 'waxing';
  }
  return 'waning';
}

export function computeDailyRhythmSeries(
  dreams: DreamRecordDto[],
  realityLogs: RealityLogDto[],
  days = 30,
  todayIso = getLocalIsoDate()
): DailyRhythmPoint[] {
  const logByDate = new Map(realityLogs.map(r => [r.logDate, r]));
  const dreamsByDate = new Map<string, DreamRecordDto[]>();
  for (const d of dreams) {
    if (d.dateType === 'exact' && d.dreamDate) {
      const list = dreamsByDate.get(d.dreamDate) ?? [];
      list.push(d);
      dreamsByDate.set(d.dreamDate, list);
    }
  }

  const out: DailyRhythmPoint[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const dateIso = shiftIsoDate(todayIso, -offset);
    const log = logByDate.get(dateIso);
    const dayDreams = dreamsByDate.get(dateIso) ?? [];
    const avgLucidity =
      dayDreams.length > 0
        ? Number(
            (
              dayDreams.reduce((acc, item) => acc + item.lucidityScore, 0) / dayDreams.length
            ).toFixed(1)
          )
        : null;
    out.push({
      dateIso,
      label: dateIso.slice(5),
      sleepQuality: log?.sleepQuality ?? null,
      avgLucidity,
      dreamCount: dayDreams.length,
      hasNightmare: dayDreams.some(d => d.dreamType === 'nightmare')
    });
  }
  return out;
}

export function computeLunarPhaseCorrelation(dreams: DreamRecordDto[]): LunarPhaseStat[] {
  const defs: Array<{ key: LunarBucketKey; icon: string; label: string }> = [
    { key: 'new', icon: '🌑', label: '朔月 / 新月前后' },
    { key: 'waxing', icon: '🌓', label: '上弦盈凸月' },
    { key: 'full', icon: '🌕', label: '望月 / 满月前后' },
    { key: 'waning', icon: '🌗', label: '下弦残月' }
  ];

  const grouped = new Map<LunarBucketKey, DreamRecordDto[]>();
  for (const def of defs) grouped.set(def.key, []);

  for (const d of dreams) {
    if (d.dateType !== 'exact' || !d.dreamDate) continue;
    const bucket = classifyLunarPhase(d.dreamDate);
    grouped.get(bucket)!.push(d);
  }

  return defs.map(def => {
    const list = grouped.get(def.key) ?? [];
    const avgLucidity =
      list.length > 0
        ? Number((list.reduce((acc, x) => acc + x.lucidityScore, 0) / list.length).toFixed(1))
        : null;
    return {
      key: def.key,
      icon: def.icon,
      label: def.label,
      dreamCount: list.length,
      lucidCount: list.filter(x => x.dreamType === 'lucid' || x.lucidityScore >= 4).length,
      avgLucidity
    };
  });
}

export function computeTagTriggerStats(
  dreams: DreamRecordDto[],
  realityLogs: RealityLogDto[]
): TagTriggerStat[] {
  const dreamsByDate = new Map<string, DreamRecordDto[]>();
  for (const d of dreams) {
    if (d.dateType === 'exact' && d.dreamDate) {
      const list = dreamsByDate.get(d.dreamDate) ?? [];
      list.push(d);
      dreamsByDate.set(d.dreamDate, list);
    }
  }

  const bucket = new Map<string, { total: number; recall: number; nightmare: number }>();
  for (const log of realityLogs) {
    const dayDreams = dreamsByDate.get(log.logDate) ?? [];
    const hasRecall = log.dreamRecallState !== 'none' || dayDreams.length > 0;
    const hasNightmare = dayDreams.some(d => d.dreamType === 'nightmare');

    for (const tag of log.physioTags) {
      const cur = bucket.get(tag) ?? { total: 0, recall: 0, nightmare: 0 };
      cur.total += 1;
      if (hasRecall) cur.recall += 1;
      if (hasNightmare) cur.nightmare += 1;
      bucket.set(tag, cur);
    }
  }

  return Array.from(bucket.entries())
    .map(([tag, st]) => ({
      tag,
      loggedCount: st.total,
      recallRate: Math.round((st.recall / st.total) * 100),
      nightmareRate: Math.round((st.nightmare / st.total) * 100)
    }))
    .sort((a, b) => b.loggedCount - a.loggedCount)
    .slice(0, 6);
}

export function listAvailableReportMonths(
  dreams: DreamRecordDto[],
  realityLogs: RealityLogDto[],
  todayIso = getLocalIsoDate()
): string[] {
  const set = new Set<string>([todayIso.slice(0, 7)]);
  for (const d of dreams) {
    if (d.dateType === 'exact' && d.dreamDate && d.dreamDate.length >= 7) {
      set.add(d.dreamDate.slice(0, 7));
    }
  }
  for (const r of realityLogs) {
    if (r.logDate && r.logDate.length >= 7) {
      set.add(r.logDate.slice(0, 7));
    }
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export function buildMonthlyReportSummary(
  dreams: DreamRecordDto[],
  entities: EntityDto[],
  realityLogs: RealityLogDto[],
  celebratedMilestones: number[],
  month: string
): MonthlyReportData {
  const monthDreams = dreams.filter(
    d => d.dateType === 'exact' && d.dreamDate && d.dreamDate.startsWith(month)
  );
  const monthLogs = realityLogs.filter(r => r.logDate.startsWith(month));

  const activeSet = new Set<string>();
  monthDreams.forEach(d => d.dreamDate && activeSet.add(d.dreamDate));
  monthLogs.forEach(r => activeSet.add(r.logDate));
  const sortedDates = Array.from(activeSet).sort();

  let maxStreakInMonth = 0;
  let run = 0;
  let prev = '';
  for (const dt of sortedDates) {
    if (prev && shiftIsoDate(prev, 1) === dt) run += 1;
    else run = 1;
    if (run > maxStreakInMonth) maxStreakInMonth = run;
    prev = dt;
  }

  const scoredSleeps = monthLogs.filter(r => r.sleepQuality != null);
  const avgSleep =
    scoredSleeps.length > 0
      ? (
          scoredSleeps.reduce((acc, r) => acc + (r.sleepQuality ?? 0), 0) / scoredSleeps.length
        ).toFixed(1)
      : '—';

  const avgLucidity =
    monthDreams.length > 0
      ? (
          monthDreams.reduce((acc, d) => acc + d.lucidityScore, 0) / monthDreams.length
        ).toFixed(1)
      : '—';

  const entityMap = new Map(entities.map(e => [e.id, e]));
  const entCount = new Map<string, number>();
  const sensoryCount = new Map<string, number>();
  for (const d of monthDreams) {
    for (const eid of d.confirmedEntityIds) {
      entCount.set(eid, (entCount.get(eid) ?? 0) + 1);
    }
    for (const s of SENSORY_LIST) {
      const val = d.sensoryIntensities[s.key] ?? 0;
      if (val > 0) sensoryCount.set(s.label, (sensoryCount.get(s.label) ?? 0) + val);
    }
  }

  const topEntities = Array.from(entCount.entries())
    .map(([id, count]) => ({ name: entityMap.get(id)?.name ?? id, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);

  const topSensory = Array.from(sensoryCount.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];

  const featured =
    [...monthDreams].sort((a, b) => b.lucidityScore - a.lucidityScore)[0] ?? monthDreams[0];

  const [y, m] = month.split('-');
  const badgeTitles = STREAK_MILESTONES.filter(
    ms => celebratedMilestones.includes(ms.days) || maxStreakInMonth >= ms.days
  ).map(ms => `${ms.days}天·${ms.title}`);

  return {
    month,
    monthLabel: `${y} 年 ${Number(m)} 月`,
    dreamCount: monthDreams.length,
    lucidCount: monthDreams.filter(d => d.dreamType === 'lucid' || d.lucidityScore >= 4).length,
    checkedDays: activeSet.size,
    maxStreakInMonth,
    avgSleep,
    avgLucidity,
    topEntities,
    topSensoryLabel: topSensory ?? '暂未采集',
    highlightTitle: featured ? getDreamDisplayTitle(featured).text : '静候本月第一场梦',
    highlightQuote: featured
      ? featured.rawContent.replace(/\s+/g, ' ').slice(0, 78)
      : '本月暂无精确日期梦境，保持每日晨间观测，星轨会自动点亮这片星域。',
    badgeTitles
  };
}
