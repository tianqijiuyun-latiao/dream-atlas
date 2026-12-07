import { describe, expect, it } from 'vitest';
import { analyzeLucidTraining } from '../lucidAnalytics';
import { DreamRecordDto, EntityDto } from '../../types/domain';

function makeDream(overrides: Partial<DreamRecordDto> & { id: string }): DreamRecordDto {
  return {
    title: `梦_${overrides.id}`,
    rawContent: `梦境记录 ${overrides.id}`,
    acts: [],
    dateType: 'exact',
    dreamDate: '2026-12-05',
    fuzzyEra: '',
    eraOrder: 1,
    eraLabel: '2026-12-05',
    dreamType: 'vivid',
    lucidityScore: 3,
    sensoryIntensities: {},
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
    createdAt: '2026-12-05T08:00:00Z',
    updatedAt: '2026-12-05T08:00:00Z',
    ...overrides
  };
}

const SAMPLE_ENTITIES: EntityDto[] = [
  {
    id: 'loc-1',
    entityType: 'location',
    name: '玻璃车站',
    normalizedName: '玻璃车站',
    aliases: [],
    isRealWorld: false,
    description: ''
  },
  {
    id: 'per-1',
    entityType: 'person',
    name: '老同学',
    normalizedName: '老同学',
    aliases: [],
    isRealWorld: true,
    description: ''
  },
  {
    id: 'sym-1',
    entityType: 'symbol',
    name: '怀表',
    normalizedName: '怀表',
    aliases: [],
    isRealWorld: false,
    description: ''
  }
];

describe('lucidAnalytics', () => {
  it('returns empty summary stats when no dreams match', () => {
    const res = analyzeLucidTraining([], SAMPLE_ENTITIES, 30, '2026-12-07');
    expect(res).toEqual({
      totalDreams: 0,
      lucidOrHighCount: 0,
      lucidRatePercent: 0,
      avgLucidity: 0,
      signs: [],
      trend: []
    });
  });

  it('filters by windowDays and falls back to createdAt when dreamDate is null', () => {
    const dreams: DreamRecordDto[] = [
      makeDream({
        id: 'd-old',
        dreamDate: '2026-11-20',
        lucidityScore: 5,
        dreamType: 'lucid'
      }),
      makeDream({
        id: 'd-recent-null-date',
        dateType: 'fuzzy',
        dreamDate: null,
        createdAt: '2026-12-03T07:30:00Z',
        lucidityScore: 4,
        confirmedEntityIds: ['loc-1']
      }),
      makeDream({
        id: 'd-today',
        dreamDate: '2026-12-07',
        lucidityScore: 2,
        confirmedEntityIds: ['loc-1']
      })
    ];

    const windowed = analyzeLucidTraining(dreams, SAMPLE_ENTITIES, 7, '2026-12-07');
    expect(windowed.totalDreams).toBe(2);
    expect(windowed.lucidOrHighCount).toBe(1);
    expect(windowed.lucidRatePercent).toBe(50);
    expect(windowed.avgLucidity).toBe(3);

    const allTime = analyzeLucidTraining(dreams, SAMPLE_ENTITIES, null, '2026-12-07');
    expect(allTime.totalDreams).toBe(3);
    expect(allTime.lucidOrHighCount).toBe(2);
    expect(allTime.lucidRatePercent).toBe(67);
  });

  it('extracts recurring entities, high-intensity sensory cues (>=4), and emotion tags sorted by score', () => {
    const dreams: DreamRecordDto[] = [
      makeDream({
        id: 'd1',
        dreamDate: '2026-12-01',
        dreamType: 'lucid',
        lucidityScore: 5,
        confirmedEntityIds: ['loc-1', 'loc-1', 'per-1', 'missing-entity'],
        sensoryIntensities: { weightless: 5, tactile: 3 },
        emotionTags: [' 惊奇 ', '惊奇', '焦虑']
      }),
      makeDream({
        id: 'd2',
        dreamDate: '2026-12-02',
        lucidityScore: 4,
        confirmedEntityIds: ['loc-1', 'sym-1'],
        sensoryIntensities: { weightless: 4, auditory: 4 },
        emotionTags: ['惊奇']
      }),
      makeDream({
        id: 'd3',
        dreamDate: '2026-12-04',
        lucidityScore: 3,
        confirmedEntityIds: ['loc-1', 'sym-1'],
        sensoryIntensities: { tactile: 4 },
        emotionTags: ['平静']
      }),
      makeDream({
        id: 'd4',
        dreamDate: '2026-12-06',
        lucidityScore: 2,
        confirmedEntityIds: ['per-1'],
        sensoryIntensities: { pain: 2 },
        emotionTags: []
      })
    ];

    const stats = analyzeLucidTraining(dreams, SAMPLE_ENTITIES, 30, '2026-12-07');
    expect(stats.totalDreams).toBe(4);
    expect(stats.lucidOrHighCount).toBe(2);
    expect(stats.avgLucidity).toBe(3.5);

    for (let i = 1; i < stats.signs.length; i += 1) {
      expect(stats.signs[i - 1].score).toBeGreaterThanOrEqual(stats.signs[i].score);
    }

    const station = stats.signs.find(s => s.label === '玻璃车站');
    expect(station).toBeDefined();
    expect(station?.category).toBe('location');
    expect(station?.count).toBe(3);
    expect(station?.dreamIds).toEqual(['d1', 'd2', 'd3']);
    expect(station?.avgLucidity).toBe(4);
    expect(station?.realityCheckTip).toContain('门牌文字');

    const weightless = stats.signs.find(s => s.id === 'sensory:weightless');
    expect(weightless?.category).toBe('sensory');
    expect(weightless?.label).toBe('失重/飞行');
    expect(weightless?.count).toBe(2);
    expect(weightless?.realityCheckTip).toContain('捏鼻');

    const watch = stats.signs.find(s => s.label === '怀表');
    expect(watch?.category).toBe('symbol');
    expect(watch?.count).toBe(2);
    expect(watch?.realityCheckTip).toContain('数字或文字');

    const classmate = stats.signs.find(s => s.label === '老同学');
    expect(classmate?.category).toBe('person');
    expect(classmate?.count).toBe(2);
    expect(classmate?.realityCheckTip).toContain('手指');

    const awe = stats.signs.find(s => s.label === '惊奇');
    expect(awe?.category).toBe('emotion');
    expect(awe?.count).toBe(2);
    expect(awe?.realityCheckTip).toContain('惊奇');

    // Low-intensity sensory cues (<=3) should not form sensory signs
    expect(stats.signs.some(s => s.id === 'sensory:pain')).toBe(false);
    // Single-occurrence signs are excluded when recurring signs exist for >= 4 dreams
    expect(stats.signs.some(s => s.label === '平静')).toBe(false);
  });

  it('keeps top single-occurrence entries when few dreams exist and weights recurring ones higher', () => {
    const dreams: DreamRecordDto[] = [
      makeDream({
        id: 'd1',
        dreamDate: '2026-12-05',
        lucidityScore: 4,
        confirmedEntityIds: ['loc-1'],
        sensoryIntensities: { tactile: 5 }
      }),
      makeDream({
        id: 'd2',
        dreamDate: '2026-12-06',
        lucidityScore: 3,
        confirmedEntityIds: ['loc-1'],
        emotionTags: ['兴奋']
      })
    ];

    const stats = analyzeLucidTraining(dreams, SAMPLE_ENTITIES, 30, '2026-12-07');
    expect(stats.signs.length).toBeGreaterThanOrEqual(2);
    expect(stats.signs[0].label).toBe('玻璃车站');
    expect(stats.signs[0].count).toBe(2);
    const singletons = stats.signs.filter(s => s.count === 1);
    expect(singletons.length).toBeGreaterThan(0);
    expect(stats.signs[0].score).toBeGreaterThan(singletons[0].score);
  });

  it('aggregates weekly lucidity trend points chronologically with MM/DD labels', () => {
    const dreams: DreamRecordDto[] = [
      makeDream({
        id: 'w2-a',
        dreamDate: '2026-12-03', // Week starting Mon 2026-11-30
        lucidityScore: 4
      }),
      makeDream({
        id: 'w1-a',
        dreamDate: '2026-11-25', // Week starting Mon 2026-11-23
        lucidityScore: 2
      }),
      makeDream({
        id: 'w2-b',
        dreamDate: '2026-12-06', // Week starting Mon 2026-11-30
        dreamType: 'lucid',
        lucidityScore: 3
      })
    ];

    const stats = analyzeLucidTraining(dreams, [], null, '2026-12-07');
    expect(stats.trend).toEqual([
      {
        label: '11/23',
        totalCount: 1,
        lucidCount: 0,
        avgLucidity: 2
      },
      {
        label: '11/30',
        totalCount: 2,
        lucidCount: 2,
        avgLucidity: 3.5
      }
    ]);
  });
});
