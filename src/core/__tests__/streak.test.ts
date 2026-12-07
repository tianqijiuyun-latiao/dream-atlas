import { describe, expect, it } from 'vitest';
import { computeSleepDreamInsights, computeStreakSummary, shiftIsoDate } from '../streak';
import { DreamRecordDto, RealityLogDto } from '../../types/domain';

const makeDream = (id: string, dreamDate: string): DreamRecordDto => ({
  id,
  title: id,
  rawContent: '梦境碎片',
  acts: [],
  dateType: 'exact',
  dreamDate,
  fuzzyEra: '',
  eraOrder: 1,
  eraLabel: dreamDate,
  dreamType: 'vivid',
  lucidityScore: 3,
  sensoryIntensities: { tactile: 4 },
  emotionTags: [],
  realityAnchor: '',
  status: 'organized',
  sourceLabel: '桌面端记录',
  audioPath: null,
  seriesId: null,
  isPublic: false,
  publicPostId: null,
  confirmedEntityIds: [],
  aiSuggestions: [],
  aiChat: [],
  novelChapters: [],
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z'
});

const makeLog = (
  logDate: string,
  dreamRecallState: RealityLogDto['dreamRecallState'],
  sleepQuality: RealityLogDto['sleepQuality'] = 4,
  physioTags: string[] = []
): RealityLogDto => ({
  logDate,
  dreamRecallState,
  sleepQuality,
  stressLevel: null,
  physioTags,
  notes: ''
});

describe('streak & light sleep insights', () => {
  it('computes 8-day streak across month boundary mixing dreams and no-dream check-ins', () => {
    const today = '2026-12-05';
    const dreams = [makeDream('d1', '2026-11-28'), makeDream('d2', '2026-12-02')];
    const logs: RealityLogDto[] = [
      makeLog('2026-11-29', 'none', 5),
      makeLog('2026-11-30', 'vague', 3, ['熬夜']),
      makeLog('2026-12-01', 'none', 4),
      makeLog('2026-12-03', 'dreamed', 4),
      makeLog('2026-12-04', 'none', 5),
      makeLog('2026-12-05', 'none', 4)
    ];

    const res = computeStreakSummary(dreams, logs, [3, 7], today);
    expect(res.todayChecked).toBe(true);
    expect(res.currentStreak).toBe(8);
    expect(res.longestStreak).toBe(8);
    expect(res.currentBadge?.iconKind).toBe('saturn');
    expect(res.pendingCelebration?.days).toBe(8);
    expect(res.streakRunLengthByDate.get('2026-12-05')).toBe(8);

    // Once celebrated, 8-day milestone should not re-trigger
    const resAfter = computeStreakSummary(dreams, logs, [3, 7, 8], today);
    expect(resAfter.pendingCelebration).toBeNull();
  });

  it('preserves pending yesterday streak when today is not yet checked', () => {
    const today = '2026-12-05';
    const logs = [0, 1, 2].map(offset =>
      makeLog(shiftIsoDate('2026-12-04', -offset), 'none', 4)
    );
    const res = computeStreakSummary([], logs, [], today);
    expect(res.todayChecked).toBe(false);
    expect(res.currentStreak).toBe(3);
  });

  it('triggers pendingCelebration at 7, 8, 14, and 30 days across past calendar ranges', () => {
    const today = '2026-12-05';
    const celebrated: number[] = [3];
    const makeRangeLogs = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        makeLog(shiftIsoDate('2026-10-01', i), 'none', 4)
      );

    for (const targetDays of [7, 8, 14, 30]) {
      const res = computeStreakSummary([], makeRangeLogs(targetDays), celebrated, today);
      expect(res.longestStreak).toBe(targetDays);
      expect(res.unlockedMilestones.map(m => m.days)).toContain(targetDays);
      expect(res.pendingCelebration?.days).toBe(targetDays);
      celebrated.push(targetDays);
    }
  });

  it('excludes future dates (> todayIso) from activeDates, streak, and milestones', () => {
    const today = '2026-12-05';
    const futureDreams = [makeDream('d_future', '2026-12-08')];
    const futureLogs = Array.from({ length: 10 }, (_, i) =>
      makeLog(shiftIsoDate('2026-12-06', i), 'none', 4)
    );
    const res = computeStreakSummary(futureDreams, futureLogs, [], today);
    expect(res.activeDates.size).toBe(0);
    expect(res.currentStreak).toBe(0);
    expect(res.longestStreak).toBe(0);
    expect(res.pendingCelebration).toBeNull();
  });

  it('summarizes light sleep and dream recall correlation cleanly', () => {
    const logs = [
      makeLog('2026-12-01', 'dreamed', 5, ['放松']),
      makeLog('2026-12-02', 'none', 4, ['放松']),
      makeLog('2026-12-03', 'vague', 2, ['熬夜'])
    ];
    const stats = computeSleepDreamInsights([], logs);
    expect(stats.loggedDays).toBe(3);
    expect(stats.avgSleepQuality).toBe(3.7);
    expect(stats.deepSleepRecallRate).toBe(50);
    expect(stats.lightOrLateRecallRate).toBe(100);
    expect(stats.topSleepTags[0]).toEqual({ tag: '放松', count: 2 });
  });
});
