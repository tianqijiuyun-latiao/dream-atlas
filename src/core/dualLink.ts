import { EntityType } from '../types/domain';

export interface ParsedDualLink {
  name: string;
  normalizedName: string;
  entityType: EntityType;
}

export interface AutocompleteTrigger {
  triggerType: '[[' | '@';
  triggerIndex: number;
  query: string;
}

export type RichTextSegment =
  | { kind: 'text'; text: string }
  | { kind: 'entity'; text: string; name: string }
  | { kind: 'person'; text: string; name: string };

/**
 * 解析正文中的 [[实体]] 与 @人物 双链。
 * 对 @人物 使用前导边界约束，确保 test@domain.com 不会被误识别为人物实体。
 */
export function extractDualLinks(content: string): ParsedDualLink[] {
  const result = new Map<string, ParsedDualLink>();

  const bracketRe = /\[\[([^\]]+)\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = bracketRe.exec(content)) !== null) {
    const name = match[1].trim();
    if (!name) continue;
    const normalizedName = name.toLowerCase();
    if (!result.has(normalizedName)) {
      result.set(normalizedName, { name, normalizedName, entityType: 'location' });
    }
  }

  const personRe = /(?:^|[\s，。！？,.(（])@([^\s，。！？,.()（）\n]{1,24})/g;
  while ((match = personRe.exec(content)) !== null) {
    const name = match[1].trim();
    if (!name) continue;
    const normalizedName = name.toLowerCase();
    if (!result.has(normalizedName)) {
      result.set(normalizedName, { name, normalizedName, entityType: 'person' });
    }
  }

  return Array.from(result.values());
}

/**
 * 根据光标前文本检测是否触发 [[ 或 @ 悬浮联想菜单（邮箱前缀不触发）。
 */
export function detectAutocompleteTrigger(textBeforeCaret: string): AutocompleteTrigger | null {
  const bracketMatch = textBeforeCaret.match(/\[\[([^\]\n]{0,20})$/);
  if (bracketMatch) {
    return {
      triggerType: '[[',
      triggerIndex: textBeforeCaret.length - bracketMatch[0].length,
      query: bracketMatch[1]
    };
  }

  const atMatch = textBeforeCaret.match(/(?:^|[\s，。！？,.(（])(@([^\s，。！？,.()（）\n]{0,20}))$/);
  if (atMatch) {
    return {
      triggerType: '@',
      triggerIndex: textBeforeCaret.length - atMatch[1].length,
      query: atMatch[2]
    };
  }

  return null;
}

/**
 * 将文本切分为可供 React 安全渲染的双链高亮片段（无 dangerouslySetInnerHTML）。
 */
export function tokenizeRichText(text: string): RichTextSegment[] {
  const segments: RichTextSegment[] = [];
  const tokenRe = /(\[\[[^\]]+\]\]|(?:^|[\s，。！？,.(（])@[^\s，。！？,.()（）\n]{1,24})/g;
  let lastIdx = 0;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(text)) !== null) {
    const rawMatch = m[0];
    const matchStart = m.index;

    if (rawMatch.startsWith('[[')) {
      if (matchStart > lastIdx) {
        segments.push({ kind: 'text', text: text.slice(lastIdx, matchStart) });
      }
      const name = rawMatch.slice(2, -2).trim();
      segments.push({ kind: 'entity', text: rawMatch, name });
      lastIdx = matchStart + rawMatch.length;
    } else {
      const atOffset = rawMatch.indexOf('@');
      const prefix = rawMatch.slice(0, atOffset);
      const tokenStart = matchStart + atOffset;
      if (tokenStart > lastIdx) {
        segments.push({ kind: 'text', text: text.slice(lastIdx, tokenStart) });
      } else if (prefix && matchStart >= lastIdx) {
        segments.push({ kind: 'text', text: prefix });
      }
      const personToken = rawMatch.slice(atOffset);
      segments.push({ kind: 'person', text: personToken, name: personToken.slice(1) });
      lastIdx = matchStart + rawMatch.length;
    }
  }

  if (lastIdx < text.length) {
    segments.push({ kind: 'text', text: text.slice(lastIdx) });
  }
  return segments;
}
