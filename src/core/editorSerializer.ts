import type { JSONContent } from '@tiptap/core';
import { tokenizeRichText } from './dualLink';

export const DUAL_LINK_NODE_NAME = 'dualLink';

/**
 * 将纯文本梦境正文（含 [[实体]] 与 @人物）确定性解析为 TipTap ProseMirror JSON 文档树。
 */
export function textToTipTapDoc(rawText: string): JSONContent {
  const normalized = (rawText ?? '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  const content: JSONContent[] = lines.map(line => {
    if (!line) {
      return { type: 'paragraph' };
    }

    const segments = tokenizeRichText(line);
    const inlineNodes: JSONContent[] = [];

    for (const seg of segments) {
      if (seg.kind === 'text') {
        if (seg.text) {
          inlineNodes.push({ type: 'text', text: seg.text });
        }
      } else if (seg.kind === 'entity') {
        inlineNodes.push({
          type: DUAL_LINK_NODE_NAME,
          attrs: {
            kind: 'entity',
            label: seg.name
          }
        });
      } else if (seg.kind === 'person') {
        inlineNodes.push({
          type: DUAL_LINK_NODE_NAME,
          attrs: {
            kind: 'person',
            label: seg.name
          }
        });
      }
    }

    return inlineNodes.length > 0
      ? { type: 'paragraph', content: inlineNodes }
      : { type: 'paragraph' };
  });

  return {
    type: 'doc',
    content: content.length > 0 ? content : [{ type: 'paragraph' }]
  };
}

function serializeInlineNode(node: JSONContent): string {
  if (node.type === 'text') {
    return node.text ?? '';
  }
  if (node.type === DUAL_LINK_NODE_NAME) {
    const kind = node.attrs?.kind === 'person' ? 'person' : 'entity';
    const label = String(node.attrs?.label ?? '').trim();
    if (!label) return '';
    return kind === 'person' ? `@${label}` : `[[${label}]]`;
  }
  if (node.type === 'hardBreak') {
    return '\n';
  }
  if (Array.isArray(node.content)) {
    return node.content.map(serializeInlineNode).join('');
  }
  return '';
}

/**
 * 将 TipTap ProseMirror JSON 文档树无损序列化回纯文本（保留 [[实体]] 与 @人物 标记）。
 */
export function tipTapDocToText(doc: JSONContent | null | undefined): string {
  if (!doc || !Array.isArray(doc.content)) {
    return '';
  }
  return doc.content
    .map(block => {
      if (!Array.isArray(block.content)) return '';
      return block.content.map(serializeInlineNode).join('');
    })
    .join('\n');
}
