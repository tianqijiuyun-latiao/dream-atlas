import { DreamRecordDto, RealityLogDto } from '../types/domain';

export type StreakIconKind =
  | 'crescent'
  | 'constellation'
  | 'saturn'
  | 'pulsar'
  | 'fullmoon';

export interface StreakMilestone {
  days: number;
  title: string;
  iconKind: StreakIconKind;
  subtitle: string;
}

export const STREAK_MILESTONES: StreakMilestone[] = [
  {
    days: 3,
    title: '微光初现',
    iconKind: 'crescent',
    subtitle: '连续 3 天晨间观测，梦境回忆通道已经唤醒'
  },
  {
    days: 7,
    title: '一周星轨',
    iconKind: 'constellation',
    subtitle: '连续 7 天观测，你的星夜记录连成第一段星座轨迹'
  },
  {
    days: 8,
    title: '深潜共鸣',
    iconKind: 'saturn',
    subtitle: '连续 8 天以上达成！专属「发光星环」观测标识已点亮'
  },
  {
    days: 14,
    title: '双星共振',
    iconKind: 'pulsar',
    subtitle: '连续 14 天不间断记录，清醒梦与跨梦线索感知力显著增强'
  },
  {
    days: 30,
    title: '满月观测者',
    iconKind: 'fullmoon',
    subtitle: '完整 30 天月度观测闭环达成，潜意识档案馆已稳固成形'
  }
];

export interface StreakSummary {
  currentStreak: number;
  longestStreak: number;
  todayIso: string;
  todayChecked: boolean;
  activeDates: Set<string>;
  streakDates: Set<string>;
  streakRunLengthByDate: Map<string, number>;
  currentBadge: StreakMilestone | null;
  unlockedMilestones: StreakMilestone[];
  nextMilestone: StreakMilestone | null;
  pendingCelebration: StreakMilestone | null;
}

export interface SleepDreamInsights {
  loggedDays: number;
  avgSleepQuality: number | null;
  deepSleepRecallRate: number | null;
  lightOrLateRecallRate: number | null;
  topSleepTags: Array<{ tag: string; count: number }>;
}

export function getLocalIsoDate(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function computeStreakSummary(
  dreams: DreamRecordDto[],
  realityLogs: RealityLogDto[],
  celebratedMilestones: number[],
  todayIso = getLocalIsoDate()
): StreakSummary {
  const activeDates = new Set<string>();
  for (const d of dreams) {
    if (d.dateType === 'exact' && d.dreamDate && d.dreamDate <= todayIso) {
      activeDates.add(d.dreamDate);
    }
  }
  for (const r of realityLogs) {
    if (r.logDate && r.logDate <= todayIso) {
      activeDates.add(r.logDate);
    }
  }

  const sortedDates = Array.from(activeDates).sort();
  const streakRunLengthByDate = new Map<string, number>();
  let longestStreak = 0;
  let run = 0;
  let prevDate = '';

  for (const iso of sortedDates) {
    if (prevDate && shiftIsoDate(prevDate, 1) === iso) {
      run += 1;
    } else {
      run = 1;
    }
    streakRunLengthByDate.set(iso, run);
    if (run > longestStreak) longestStreak = run;
    prevDate = iso;
  }

  const todayChecked = activeDates.has(todayIso);
  const yesterdayIso = shiftIsoDate(todayIso, -1);
  const anchor = todayChecked ? todayIso : activeDates.has(yesterdayIso) ? yesterdayIso : null;

  const streakDates = new Set<string>();
  let currentStreak = 0;
  if (anchor) {
    let cursor = anchor;
    while (activeDates.has(cursor)) {
      streakDates.add(cursor);
      currentStreak += 1;
      cursor = shiftIsoDate(cursor, -1);
    }
  }

  const unlockedMilestones = STREAK_MILESTONES.filter(
    m => longestStreak >= m.days || currentStreak >= m.days
  );

  let currentBadge: StreakMilestone | null = null;
  for (const m of STREAK_MILESTONES) {
    if (currentStreak >= m.days) {
      currentBadge = m;
    }
  }

  const nextMilestone = STREAK_MILESTONES.find(m => m.days > currentStreak) ?? null;

  const celebratedSet = new Set(celebratedMilestones);
  const effectiveStreak = Math.max(currentStreak, longestStreak);
  const uncelebrated = STREAK_MILESTONES.filter(
    m => effectiveStreak >= m.days && !celebratedSet.has(m.days)
  );
  const pendingCelebration =
    uncelebrated.length > 0 ? uncelebrated[uncelebrated.length - 1] : null;

  return {
    currentStreak,
    longestStreak,
    todayIso,
    todayChecked,
    activeDates,
    streakDates,
    streakRunLengthByDate,
    currentBadge,
    unlockedMilestones,
    nextMilestone,
    pendingCelebration
  };
}

export function computeSleepDreamInsights(
  dreams: DreamRecordDto[],
  realityLogs: RealityLogDto[]
): SleepDreamInsights {
  const dreamDates = new Set(
    dreams.filter(d => d.dateType === 'exact' && d.dreamDate).map(d => d.dreamDate!)
  );

  const scoredLogs = realityLogs.filter(r => r.sleepQuality != null);
  const loggedDays = realityLogs.length;
  const avgSleepQuality =
    scoredLogs.length > 0
      ? Number(
          (
            scoredLogs.reduce((acc, r) => acc + (r.sleepQuality ?? 0), 0) /
            scoredLogs.length
          ).toFixed(1)
        )
      : null;

  const hasRecall = (r: RealityLogDto) =>
    r.dreamRecallState !== 'none' || dreamDates.has(r.logDate);

  const deepLogs = realityLogs.filter(r => (r.sleepQuality ?? 0) >= 4);
  const deepSleepRecallRate =
    deepLogs.length > 0
      ? Math.round((deepLogs.filter(hasRecall).length / deepLogs.length) * 100)
      : null;

  const lightOrLateLogs = realityLogs.filter(
    r => (r.sleepQuality != null && r.sleepQuality <= 2) || r.physioTags.includes('熬夜')
  );
  const lightOrLateRecallRate =
    lightOrLateLogs.length > 0
      ? Math.round(
          (lightOrLateLogs.filter(hasRecall).length / lightOrLateLogs.length) * 100
        )
      : null;

  const tagCounts = new Map<string, number>();
  for (const r of realityLogs) {
    for (const tag of r.physioTags) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }
  const topSleepTags = Array.from(tagCounts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);

  return {
    loggedDays,
    avgSleepQuality,
    deepSleepRecallRate,
    lightOrLateRecallRate,
    topSleepTags
  };
}
