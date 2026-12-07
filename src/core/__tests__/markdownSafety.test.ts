import { describe, expect, it } from 'vitest';
import { parseMarkdownBlocks } from '../../components/MarkdownView';

describe('MarkdownView streaming safety', () => {
  const partialSnapshots = [
    '',
    '#',
    '# ',
    '## ',
    '### ',
    '#### ',
    '##### ',
    '###### ',
    '  ### 标题缩进',
    '####### 超过六级井号',
    '-',
    '- ',
    '* ',
    '• ',
    '1.',
    '1. ',
    '>',
    '> ',
    '```',
    '```json\n{"a": 1',
    '### 总体梦意\n\n### ',
    '1. 第一条\n2. \n### \n- ',
    '***',
    '---',
    '___'
  ];

  it('never hangs or loops infinitely on incomplete streaming chunks', () => {
    const start = performance.now();
    for (const sample of partialSnapshots) {
      const blocks = parseMarkdownBlocks(sample);
      expect(Array.isArray(blocks)).toBe(true);
    }
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(100);
  });

  it('parses standard headings, lists, quotes, fences, and paragraphs accurately', () => {
    const md = [
      '### 梦境解析',
      '',
      '> 民俗视角参考',
      '',
      '第一行',
      '第二行',
      '',
      '- 条目 A',
      '- 条目 B',
      '',
      '1. 步骤一',
      '2. 步骤二',
      '',
      '```ts',
      'const x = 1;',
      '```'
    ].join('\n');

    const blocks = parseMarkdownBlocks(md);
    expect(blocks).toEqual([
      { kind: 'heading', level: 3, text: '梦境解析' },
      { kind: 'quote', lines: ['民俗视角参考'] },
      { kind: 'paragraph', lines: ['第一行', '第二行'] },
      { kind: 'ul', items: ['条目 A', '条目 B'] },
      { kind: 'ol', items: ['步骤一', '步骤二'] },
      { kind: 'code', lang: 'ts', code: 'const x = 1;' }
    ]);
  });

  it('safely handles character-by-character SSE streaming simulation', () => {
    const full = '# 总体梦意\n\n### 1. 无尽商场与交叉扶梯\n\n- 保护边界\n- 主动起飞\n\n```text\nhello\n```';
    for (let len = 0; len <= full.length; len++) {
      const prefix = full.slice(0, len);
      const blocks = parseMarkdownBlocks(prefix);
      expect(Array.isArray(blocks)).toBe(true);
    }
  });
});
