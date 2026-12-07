import { describe, expect, it } from 'vitest';
import { textToTipTapDoc, tipTapDocToText } from '../editorSerializer';

describe('editorSerializer (TipTap ProseMirror round-trip)', () => {
  it('round-trips multiline dreams with [[entity]], @person, and email untouched', () => {
    const raw =
      '推开老屋铁门，下面是一座 [[玻璃车站]]。\n\n走向 @黑衣列车员，邮箱 test@domain.com 保持原样。';
    const doc = textToTipTapDoc(raw);
    expect(doc.type).toBe('doc');
    expect(doc.content?.length).toBe(3);

    const restored = tipTapDocToText(doc);
    expect(restored).toBe(raw);
  });

  it('handles empty text and consecutive empty paragraphs cleanly', () => {
    expect(tipTapDocToText(textToTipTapDoc(''))).toBe('');
    const multiBlank = '第一段\n\n第二段';
    expect(tipTapDocToText(textToTipTapDoc(multiBlank))).toBe(multiBlank);
  });
});
