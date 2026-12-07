import { DesensitizeRuleDto, DiffSegment } from '../types/domain';

export interface DesensitizeResult {
  plain: string;
  segments: DiffSegment[];
  matchCount: number;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 单趟非重叠脱敏替换（严格按 priority ASC -> findText 长度 DESC 排序）。
 * 采用区间扫描，彻底杜绝替换结果被后续规则二次误替换的问题。
 */
export function desensitizeWithDiff(text: string, rules: DesensitizeRuleDto[]): DesensitizeResult {
  if (!text) {
    return { plain: '', segments: [], matchCount: 0 };
  }

  const activeRules = rules
    .filter(r => r.enabled && r.findText.length > 0)
    .slice()
    .sort((a, b) => a.priority - b.priority || b.findText.length - a.findText.length);

  if (activeRules.length === 0) {
    return { plain: text, segments: [{ text, replaced: false }], matchCount: 0 };
  }

  interface MatchSpan {
    start: number;
    end: number;
    rule: DesensitizeRuleDto;
  }

  const allCandidates: MatchSpan[] = [];

  for (const rule of activeRules) {
    let re: RegExp;
    try {
      const pattern = rule.isRegex ? rule.findText : escapeRegExp(rule.findText);
      re = new RegExp(pattern, 'g');
    } catch {
      continue;
    }

    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      allCandidates.push({ start: m.index, end: m.index + m[0].length, rule });
    }
  }

  // 按起始位置升序，同起点按规则优先级及更长匹配优先
  allCandidates.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.rule.priority !== b.rule.priority) return a.rule.priority - b.rule.priority;
    return (b.end - b.start) - (a.end - a.start);
  });

  const accepted: MatchSpan[] = [];
  let cursor = 0;
  for (const span of allCandidates) {
    if (span.start >= cursor) {
      accepted.push(span);
      cursor = span.end;
    }
  }

  if (accepted.length === 0) {
    return { plain: text, segments: [{ text, replaced: false }], matchCount: 0 };
  }

  const segments: DiffSegment[] = [];
  let pos = 0;
  for (const span of accepted) {
    if (span.start > pos) {
      segments.push({ text: text.slice(pos, span.start), replaced: false });
    }
    segments.push({
      text: span.rule.replaceText,
      replaced: true,
      ruleId: span.rule.id,
      originalText: text.slice(span.start, span.end)
    });
    pos = span.end;
  }
  if (pos < text.length) {
    segments.push({ text: text.slice(pos), replaced: false });
  }

  const plain = segments.map(s => s.text).join('');
  return { plain, segments, matchCount: accepted.length };
}
