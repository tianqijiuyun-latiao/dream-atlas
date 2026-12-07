import { describe, expect, it } from 'vitest';
import {
  buildMonthlyReportSummary,
  computeDailyRhythmSeries,
  computeLunarPhaseCorrelation
} from '../insightsAnalytics';
import { DreamRecordDto, EntityDto, RealityLogDto } from '../../types/domain';

const makeDream = (
  id: string,
  dreamDate: string,
  lucidityScore: 1 | 2 | 3 | 4 | 5 = 4
): DreamRecordDto => ({
  id,
  title: `梦_${id}`,
  rawContent: `片段内容 ${id}`,
  acts: [],
  dateType: 'exact',
  dreamDate,
  fuzzyEra: '',
  eraOrder: 1,
  eraLabel: dreamDate,
  dreamType: lucidityScore >= 4 ? 'lucid' : 'vivid',
  lucidityScore,
  sensoryIntensities: { tactile: 4, auditory: 5 },
  emotionTags: [],
  realityAnchor: '',
  status: 'organized',
  sourceLabel: '桌面端记录',
  audioPath: null,
  seriesId: null,
  isPublic: false,
  publicPostId: null,
  confirmedEntityIds: ['e1'],
  aiSuggestions: [],
  aiChat: [],
  novelChapters: [],
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z'
});

describe('insightsAnalytics', () => {
  it('computes 30-day rhythm alignment and lunar phase buckets cleanly', () => {
    const dreams = [
      makeDream('d1', '2026-12-01', 5),
      makeDream('d2', '2026-12-04', 3)
    ];
    const logs: RealityLogDto[] = [
      {
        logDate: '2026-12-01',
        dreamRecallState: 'dreamed',
        sleepQuality: 5,
        stressLevel: null,
        physioTags: ['放松'],
        notes: ''
      }
    ];
    const rhythm = computeDailyRhythmSeries(dreams, logs, 7, '2026-12-05');
    expect(rhythm).toHaveLength(7);
    const dec1 = rhythm.find(p => p.dateIso === '2026-12-01');
    expect(dec1?.sleepQuality).toBe(5);
    expect(dec1?.avgLucidity).toBe(5);

    const lunar = computeLunarPhaseCorrelation(dreams);
    const totalLunarDreams = lunar.reduce((acc, b) => acc + b.dreamCount, 0);
    expect(totalLunarDreams).toBe(2);
  });

  it('builds monthly observatory report summary with top entities and streak', () => {
    const entities: EntityDto[] = [
      {
        id: 'e1',
        entityType: 'location',
        name: '玻璃车站',
        normalizedName: '玻璃车站',
        aliases: [],
        isRealWorld: false,
        description: ''
      }
    ];
    const dreams = [makeDream('d1', '2026-12-01', 5), makeDream('d2', '2026-12-02', 4)];
    const logs: RealityLogDto[] = [
      {
        logDate: '2026-12-03',
        dreamRecallState: 'none',
        sleepQuality: 4,
        stressLevel: null,
        physioTags: [],
        notes: ''
      }
    ];
    const report = buildMonthlyReportSummary(dreams, entities, logs, [3], '2026-12');
    expect(report.dreamCount).toBe(2);
    expect(report.checkedDays).toBe(3);
    expect(report.maxStreakInMonth).toBe(3);
    expect(report.topEntities[0].name).toBe('玻璃车站');
    expect(report.topSensoryLabel).toBe('听觉');
  });
});
