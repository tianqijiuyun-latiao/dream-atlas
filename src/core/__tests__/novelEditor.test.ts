import { describe, expect, it } from 'vitest';
import { DreamRecordDto } from '../../types/domain';
import { findDuplicateDream, suggestUniqueDreamTitle } from '../dreamTitle';
import { SCENE_DIVIDER, countNovelStats, formatNovelText } from '../novelFormatter';

function makeDream(id: string, title: string): DreamRecordDto {
  return {
    id,
    title,
    rawContent: '',
    dateType: 'exact',
    dreamDate: '2026-12-05',
    fuzzyEra: '',
    eraOrder: 0,
    eraLabel: '',
    dreamType: 'vivid',
    lucidityScore: 3,
    sensoryIntensities: {},
    emotionTags: [],
    confirmedEntityIds: [],
    aiSuggestions: [],
    realityAnchor: '',
    status: 'organized',
    sourceLabel: '测试',
    audioPath: null,
    seriesId: null,
    isPublic: false,
    publicPostId: null,
    acts: [],
    novelChapters: [],
    aiChat: [],
    createdAt: '',
    updatedAt: ''
  };
}

describe('novelFormatter', () => {
  it('formats paragraphs, quotes, ellipsis, and scene dividers while preserving dual links', () => {
    const raw =
      '  我推开门看见 [[玻璃车站]] 。\n\n\n\n---\n\t@林小夏 说："别回头看..."\n';
    const expected = `我推开门看见 [[玻璃车站]] 。\n\n${SCENE_DIVIDER}\n@林小夏 说：“别回头看……”`;
    expect(formatNovelText(raw)).toBe(expected);
  });

  it('counts words, paragraphs, and reading time excluding dividers and link brackets', () => {
    const text = `夜幕降临 [[玻璃车站]]\n${SCENE_DIVIDER}\n列车驶来`;
    const stats = countNovelStats(text);
    expect(stats.paragraphs).toBe(2);
    expect(stats.chars).toBe(12);
    expect(stats.readMins).toBe(1);
    expect(countNovelStats('')).toEqual({ chars: 0, paragraphs: 0, readMins: 0 });
  });
});

describe('dreamTitle duplicate guards', () => {
  it('ignores blank titles, detects case-insensitive trimmed duplicates, and suggests numbered names', () => {
    const list = [
      makeDream('d1', '海底玻璃站台'),
      makeDream('d2', '海底玻璃站台 (2)'),
      makeDream('d3', ''),
      makeDream('d4', '   ')
    ];

    expect(findDuplicateDream('', list)).toBeNull();
    expect(findDuplicateDream('   ', list)).toBeNull();
    expect(findDuplicateDream('  海底玻璃站台 ', list)?.id).toBe('d1');
    expect(findDuplicateDream('海底玻璃站台', list, 'd1')).toBeNull();
    expect(suggestUniqueDreamTitle('海底玻璃站台', list)).toBe('海底玻璃站台 (3)');
  });
});
