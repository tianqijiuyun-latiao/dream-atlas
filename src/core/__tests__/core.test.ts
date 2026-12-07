import { describe, expect, it } from 'vitest';
import { getDreamAura } from '../aura';
import { desensitizeWithDiff } from '../desensitize';
import { detectAutocompleteTrigger, extractDualLinks, tokenizeRichText } from '../dualLink';
import { normalizeSensoryMap, splitBatchPaste } from '../importParser';
import { computeResonances, computeSimilarDreams } from '../similarity';
import { DesensitizeRuleDto, DreamRecordDto, EntityDto, SquarePostDto } from '../../types/domain';

describe('dualLink & autocomplete', () => {
  it('extracts [[entities]] and @persons while ignoring email addresses', () => {
    const content = '在 [[玻璃车站]] 遇到了 @黑衣列车员，但邮件 test@domain.com 和 foo@bar.cn 不能被识别。';
    const links = extractDualLinks(content);

    expect(links).toHaveLength(2);
    expect(links).toEqual([
      { name: '玻璃车站', normalizedName: '玻璃车站', entityType: 'location' },
      { name: '黑衣列车员', normalizedName: '黑衣列车员', entityType: 'person' }
    ]);
  });

  it('detects [[ and @ autocomplete triggers safely', () => {
    expect(detectAutocompleteTrigger('走向 [[玻璃')).toEqual({
      triggerType: '[[',
      triggerIndex: 3,
      query: '玻璃'
    });
    expect(detectAutocompleteTrigger('遇见了 @黑衣')).toEqual({
      triggerType: '@',
      triggerIndex: 4,
      query: '黑衣'
    });
    expect(detectAutocompleteTrigger('邮箱 test@domain')).toBeNull();
  });

  it('tokenizes rich text into entity/person/text segments', () => {
    const segs = tokenizeRichText('穿过 [[无尽楼梯]] 看见 @外婆 微笑');
    expect(segs.some(s => s.kind === 'entity' && s.name === '无尽楼梯')).toBe(true);
    expect(segs.some(s => s.kind === 'person' && s.name === '外婆')).toBe(true);
  });
});

describe('desensitizeWithDiff', () => {
  const rules: DesensitizeRuleDto[] = [
    { id: 'r1', findText: '林小夏', replaceText: '[L君]', isRegex: false, priority: 10, enabled: true },
    { id: 'r2', findText: '[L君]', replaceText: '[不应该二次替换]', isRegex: false, priority: 20, enabled: true },
    { id: 'r3', findText: 'a.b', replaceText: '[已转义]', isRegex: false, priority: 30, enabled: true },
    { id: 'r4', findText: '禁用词', replaceText: '[X]', isRegex: false, priority: 5, enabled: false }
  ];

  it('performs single-pass replacement without cascading corruption and escapes literals', () => {
    const res = desensitizeWithDiff('经过 林小夏 工位，看见 a.b 和 axb 以及 禁用词', rules);
    expect(res.plain).toBe('经过 [L君] 工位，看见 [已转义] 和 axb 以及 禁用词');
    expect(res.matchCount).toBe(2);
    expect(res.segments.filter(s => s.replaced)).toHaveLength(2);
  });
});

describe('importParser & normalization', () => {
  it('splits multi-dream mobile paste by --- separator', () => {
    const raw = '第一条碎片\n---\n\n   \n----\n第二条碎片\n';
    expect(splitBatchPaste(raw)).toEqual(['第一条碎片', '第二条碎片']);
  });

  it('normalizes legacy sensory array and current sensory map', () => {
    expect(normalizeSensoryMap(['tactile', 'auditory', 'invalid'])).toEqual({
      tactile: 3,
      auditory: 3
    });
    expect(normalizeSensoryMap({ tactile: 5, gustatory: 4 })).toEqual({
      tactile: 5,
      gustatory: 4
    });
  });
});

describe('similarity, resonance & aura', () => {
  const entities: EntityDto[] = [
    { id: 'e1', entityType: 'location', name: '玻璃车站', normalizedName: '玻璃车站', aliases: [], isRealWorld: false, description: '' },
    { id: 'e2', entityType: 'person', name: '黑衣列车员', normalizedName: '黑衣列车员', aliases: [], isRealWorld: false, description: '' }
  ];

  const makeDream = (partial: Partial<DreamRecordDto>): DreamRecordDto => ({
    id: 'd_test',
    title: '测试梦',
    rawContent: '玻璃车站 海水',
    acts: [],
    dateType: 'exact',
    dreamDate: '2026-12-03',
    fuzzyEra: '',
    eraOrder: 1,
    eraLabel: '2026-12-03',
    dreamType: 'vivid',
    lucidityScore: 4,
    sensoryIntensities: { tactile: 5, gustatory: 4 },
    emotionTags: [],
    realityAnchor: '',
    status: 'organized',
    sourceLabel: '桌面端记录',
    audioPath: null,
    seriesId: null,
    isPublic: false,
    publicPostId: null,
    confirmedEntityIds: ['e1', 'e2'],
    aiSuggestions: [],
    aiChat: [],
    novelChapters: [],
    createdAt: '2026-12-03T00:00:00Z',
    updatedAt: '2026-12-03T00:00:00Z',
    ...partial
  });

  it('computes local similar dreams and dream square resonances', () => {
    const d1 = makeDream({ id: 'd1' });
    const d2 = makeDream({ id: 'd2', confirmedEntityIds: ['e1', 'e2'], sensoryIntensities: { tactile: 4 } });
    const sim = computeSimilarDreams(d1, [d1, d2], entities);
    expect(sim).toHaveLength(1);
    expect(sim[0].score).toBe(75);
    expect(sim[0].sharedNames).toEqual(['玻璃车站', '黑衣列车员']);

    const posts: SquarePostDto[] = [
      {
        id: 'p1',
        author: '潜航员',
        timeLabel: '刚刚',
        title: '玻璃车站的海水',
        excerpt: '',
        tags: [],
        sensoryKeys: ['tactile', 'gustatory'],
        motifs: ['玻璃车站', '海水'],
        lucidity: 4,
        likes: 1,
        comments: []
      }
    ];
    const res = computeResonances([d1], posts);
    expect(res[0].score).toBe(90);
    expect(res[0].sharedMotifs).toEqual(['玻璃车站', '海水']);
  });

  it('resolves Mood Aura tiers by priority', () => {
    expect(getDreamAura({ dreamType: 'lucid', dateType: 'fuzzy' }).label).toBe('极光清醒场');
    expect(getDreamAura({ dreamType: 'nightmare', dateType: 'fuzzy' }).label).toBe('绯红暗雾场');
    expect(getDreamAura({ dreamType: 'vivid', dateType: 'fuzzy' }).label).toBe('琥珀记忆场');
    expect(getDreamAura({ dreamType: 'recurring', dateType: 'exact' }).label).toBe('星轨连续场');
    expect(getDreamAura({ dreamType: 'vivid', dateType: 'exact' }).label).toBe('深海拟真场');
  });
});
