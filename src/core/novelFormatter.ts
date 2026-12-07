import { tokenizeRichText } from './dualLink';

export const SCENE_DIVIDER = '✦　　✦　　✦';

const DIVIDER_LINE_RE = /^(?:-{3,}|\*{3,}|——-+|✦(?:\s*✦){2})$/;

function convertPlainSegment(segment: string, quoteState: { open: boolean }): string {
  let out = segment.replace(/\.\.\./g, '……');
  let result = '';
  for (let i = 0; i < out.length; i += 1) {
    const ch = out[i];
    if (ch === '"') {
      result += quoteState.open ? '”' : '“';
      quoteState.open = !quoteState.open;
    } else {
      result += ch;
    }
  }
  return result;
}

/**
 * 小说排版一键整理：
 * - 清理行首杂乱半角空格 / 全角空格 / Tab（统一交给编辑器首行缩进展示）
 * - 把单独一行的 --- / *** 转为星辰分节符 ✦　　✦　　✦
 * - 将英文省略号 ... 转为中文 ……，将普通英文双引号 "..." 转为成对中文引号 “...”
 * - 压缩 3 个以上连续空行，且 100% 保留 [[实体]] 与 @人物 双链标记
 */
export function formatNovelText(raw: string): string {
  const normalized = (raw ?? '').replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n');
  const formattedLines: string[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      formattedLines.push('');
      continue;
    }
    if (DIVIDER_LINE_RE.test(trimmed)) {
      formattedLines.push(SCENE_DIVIDER);
      continue;
    }

    const strippedLeading = rawLine.replace(/^[ \t\u3000]+/, '').replace(/[ \t]+$/, '');
    const tokens = tokenizeRichText(strippedLeading);
    const quoteState = { open: false };
    const rebuilt = tokens
      .map(tok => {
        if (tok.kind === 'entity') return `[[${tok.name}]]`;
        if (tok.kind === 'person') return `@${tok.name}`;
        return convertPlainSegment(tok.text, quoteState);
      })
      .join('');
    formattedLines.push(rebuilt);
  }

  return formattedLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '');
}

export function countNovelStats(raw: string): {
  chars: number;
  paragraphs: number;
  readMins: number;
} {
  const normalized = (raw ?? '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const contentLines: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (t && t !== SCENE_DIVIDER) {
      contentLines.push(t);
    }
  }
  const paragraphs = contentLines.length;
  const plainText = contentLines
    .join('')
    .replace(/\[\[|\]\]/g, '')
    .replace(/\s+/g, '');
  const chars = Array.from(plainText).length;
  const readMins = chars > 0 ? Math.max(1, Math.ceil(chars / 380)) : 0;
  return { chars, paragraphs, readMins };
}
